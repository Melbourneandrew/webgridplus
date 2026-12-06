import { randomUUID } from "crypto";
import { and, eq, gt, or } from "drizzle-orm";
import { hashPassword, verifyPasswordHash } from "@/services/auth/passwords";
import { getDb } from "../client";
import { profiles, sessions, users } from "../schema";

export async function getUserByEmail(email: string) {
  return await getDb().select().from(users).where(eq(users.email, email)).get();
}

export async function getUserById(id: string) {
  return await getDb().select().from(users).where(eq(users.id, id)).get();
}

export async function createUser(params: {
  displayName: string;
  email: string;
  password: string;
}) {
  const hashed = await hashPassword(params.password);
  const id = randomUUID();

  try {
    const db = getDb();
    await db.batch([
      db.insert(users).values({
        id,
        displayName: params.displayName,
        email: params.email,
        passwordHash: hashed,
        createdAt: new Date(),
      }),
      db.insert(profiles).values({
        id,
        displayName: params.displayName,
        createdAt: new Date(),
      }),
    ]);
  } catch (error) {
    if (await getUserByEmail(params.email)) {
      return null;
    }
    throw error;
  }

  return getUserById(id);
}

export async function verifyPassword(email: string, password: string) {
  const found = await getUserByEmail(email);
  if (!found) return null;
  const valid = await verifyPasswordHash(found.passwordHash, password);
  if (!valid) return null;
  return found;
}

export async function createSession(params: {
  id: string;
  userId: string;
  accessTokenHash: string;
  accessExpiresAt: Date;
  refreshTokenHash: string;
  refreshExpiresAt: Date;
}) {
  await getDb().insert(sessions)
    .values({
      ...params,
      createdAt: new Date(),
      rotatedAt: new Date(),
    })
    .run();
}

export async function getAccessSessionUser(accessTokenHash: string) {
  const session = await getDb().select().from(sessions).where(eq(sessions.accessTokenHash, accessTokenHash)).get();
  if (!session || session.accessExpiresAt <= new Date() || session.refreshExpiresAt <= new Date()) {
    return null;
  }
  return getUserById(session.userId);
}

export async function getRefreshSessionUser(refreshTokenHash: string) {
  const session = await getDb().select().from(sessions).where(eq(sessions.refreshTokenHash, refreshTokenHash)).get();
  if (!session || session.refreshExpiresAt <= new Date()) return null;
  return getUserById(session.userId);
}

export async function rotateSession(
  refreshTokenHash: string,
  tokens: { accessTokenHash: string; accessExpiresAt: Date; refreshTokenHash: string }
) {
  // The old hash and expiry are checked by the write itself. Across isolates,
  // only one caller can exchange a given refresh token.
  const now = new Date();
  const row = await getDb().update(sessions)
    .set({ ...tokens, rotatedAt: now })
    .where(and(eq(sessions.refreshTokenHash, refreshTokenHash), gt(sessions.refreshExpiresAt, now)))
    .returning({ userId: sessions.userId })
    .get();
  return row ? getUserById(row.userId) : null;
}

export async function destroySessionByTokenHash(tokenHash: string) {
  await getDb().delete(sessions)
    .where(or(eq(sessions.accessTokenHash, tokenHash), eq(sessions.refreshTokenHash, tokenHash)))
    .run();
}

export async function getProfile(userId: string) {
  return getDb().select().from(profiles).where(eq(profiles.id, userId)).get();
}

export async function upsertProfilePicture(userId: string, profilePicture: string) {
  await getDb()
    .update(profiles)
    .set({ profilePicture })
    .where(eq(profiles.id, userId))
    .run();
}
