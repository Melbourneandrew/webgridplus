import { createHmac, randomBytes, randomUUID } from "crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  createSession,
  createUser,
  destroySessionByTokenHash,
  findRefreshSession,
  getUserByEmail,
  rotateSession,
  verifyPassword,
} from "@/infrastructure/db/repositories/user-repository";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { normalizeEmail } from "./identity";
export {
  ACCESS_COOKIE_NAME,
  ACCESS_TTL_SECONDS,
  hashAuthToken,
  REFRESH_COOKIE_NAME,
  REFRESH_TTL_SECONDS,
} from "./tokens";
import {
  ACCESS_COOKIE_NAME,
  ACCESS_TTL_SECONDS,
  hashAuthToken,
  REFRESH_COOKIE_NAME,
  REFRESH_TTL_SECONDS,
} from "./tokens";

export type AuthenticatedUser = {
  id: string;
  displayName: string;
  email: string;
};

type TokenPair = {
  accessToken: string;
  accessExpiresAt: Date;
  refreshToken: string;
  refreshExpiresAt: Date;
};

type RefreshResult = {
  user: AuthenticatedUser;
  tokens: TokenPair;
} | null;

const REFRESH_RETRY_MS = 10_000;

function retrySince() {
  return new Date(Date.now() - REFRESH_RETRY_MS);
}

// Domain-separated HMACs let different Workers reproduce the winning token
// pair without storing bearer tokens in D1 or in cross-request process memory.
function deriveToken(purpose: "successor" | "access-jti", token: string) {
  return createHmac("sha256", jwtSecret())
    .update(`webgridplus/refresh/v1/${purpose}/${token}`)
    .digest("base64url");
}

function newToken() {
  return randomBytes(32).toString("base64url");
}

function expiresIn(seconds: number) {
  return new Date(Date.now() + seconds * 1000);
}

const JWT_ISSUER = "webgridplus";
const JWT_AUDIENCE = "webgridplus";
function jwtSecret() {
  const secret = getCloudflareContext().env.SESSION_SECRET;
  if (typeof secret !== "string" || secret.length < 32) throw new Error("SESSION_SECRET is missing or too short");
  return new TextEncoder().encode(secret);
}

async function issueAccessToken(user: AuthenticatedUser, issuedAt = Math.floor(Date.now() / 1000), jti: string = randomUUID()) {
  return new SignJWT({ email: user.email, displayName: user.displayName })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setJti(jti)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ACCESS_TTL_SECONDS)
    .sign(jwtSecret());
}

async function issueTokenPair(user: AuthenticatedUser): Promise<TokenPair> {
  return {
    accessToken: await issueAccessToken(user),
    accessExpiresAt: expiresIn(ACCESS_TTL_SECONDS),
    refreshToken: newToken(),
    refreshExpiresAt: expiresIn(REFRESH_TTL_SECONDS),
  };
}

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  priority: "high" as const,
};

export function setAuthCookies(response: NextResponse, tokens: TokenPair) {
  response.cookies.set(ACCESS_COOKIE_NAME, tokens.accessToken, {
    ...cookieOptions,
    expires: tokens.accessExpiresAt,
  });
  response.cookies.set(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    ...cookieOptions,
    expires: tokens.refreshExpiresAt,
  });
}

export function deleteAuthCookies(response: NextResponse) {
  response.cookies.set(ACCESS_COOKIE_NAME, "", { ...cookieOptions, maxAge: 0 });
  response.cookies.set(REFRESH_COOKIE_NAME, "", { ...cookieOptions, maxAge: 0 });
}

async function createAuthSession(user: AuthenticatedUser) {
  const tokens = await issueTokenPair(user);
  await createSession({
    id: randomUUID(),
    userId: user.id,
    accessTokenHash: hashAuthToken(tokens.accessToken),
    accessExpiresAt: tokens.accessExpiresAt,
    refreshTokenHash: hashAuthToken(tokens.refreshToken),
    refreshExpiresAt: tokens.refreshExpiresAt,
  });
  return tokens;
}

export async function refreshAuthSession(refreshToken: string): Promise<RefreshResult> {
  const oldHash = hashAuthToken(refreshToken);
  const successor = deriveToken("successor", refreshToken);
  const successorHash = hashAuthToken(successor);

  async function tokensFor(user: AuthenticatedUser, rotatedAt: Date, refreshExpiresAt: Date): Promise<TokenPair> {
    const issuedAt = Math.floor(rotatedAt.getTime() / 1000);
    return {
      accessToken: await issueAccessToken(user, issuedAt, deriveToken("access-jti", successor)),
      accessExpiresAt: new Date((issuedAt + ACCESS_TTL_SECONDS) * 1000),
      refreshToken: successor,
      refreshExpiresAt,
    };
  }

  const current = await findRefreshSession(oldHash);
  if (current) {
    const rotatedAt = new Date();
    const tokens = await tokensFor(current.user, rotatedAt, current.refreshExpiresAt);
    if (await rotateSession(oldHash, {
      accessTokenHash: hashAuthToken(tokens.accessToken),
      accessExpiresAt: tokens.accessExpiresAt,
      refreshTokenHash: successorHash,
      rotatedAt,
    })) return { user: current.user, tokens };
  }

  // A concurrent request may already have rotated this predecessor. A retry
  // never writes, extends the grace period, or revives a revoked session.
  const winner = await findRefreshSession(successorHash, retrySince());
  if (!winner) return null;
  const tokens = await tokensFor(winner.user, winner.rotatedAt, winner.refreshExpiresAt);
  return hashAuthToken(tokens.accessToken) === winner.accessTokenHash ? { user: winner.user, tokens } : null;
}

export async function revokeAuthSession(accessToken?: string, refreshToken?: string) {
  if (refreshToken) await destroySessionByTokenHash(hashAuthToken(refreshToken), {
    hash: hashAuthToken(deriveToken("successor", refreshToken)),
    since: retrySince(),
  });
  else if (accessToken) await destroySessionByTokenHash(hashAuthToken(accessToken));
}

export async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  const accessToken = (await cookies()).get(ACCESS_COOKIE_NAME)?.value;
  if (!accessToken) return null;
  try {
    const { payload } = await jwtVerify(accessToken, jwtSecret(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (
      !payload.sub ||
      typeof payload.email !== "string" ||
      typeof payload.displayName !== "string"
    ) return null;
    return { id: payload.sub, email: payload.email, displayName: payload.displayName };
  } catch {
    return null;
  }
}

function toAuthenticatedUser(user: { id: string; displayName: string; email: string }) {
  return { id: user.id, displayName: user.displayName, email: user.email };
}

export async function signup(input: { displayName: string; email: string; password: string }) {
  const email = normalizeEmail(input.email);
  if (await getUserByEmail(email)) return { ok: false as const, error: "Email already exists" };
  const created = await createUser({ ...input, email });
  if (!created) return { ok: false as const, error: "Unable to create user" };
  const user = toAuthenticatedUser(created);
  return { ok: true as const, user, tokens: await createAuthSession(user) };
}

export async function login(input: { email: string; password: string }) {
  const user = await verifyPassword(normalizeEmail(input.email), input.password);
  if (!user) return { ok: false as const, error: "Invalid email/password" };
  const authenticatedUser = toAuthenticatedUser(user);
  return { ok: true as const, user: authenticatedUser, tokens: await createAuthSession(authenticatedUser) };
}
