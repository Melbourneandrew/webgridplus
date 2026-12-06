import { randomUUID } from "crypto";
import { and, eq, gt, or } from "drizzle-orm";
import { hashPassword, verifyPasswordHash } from "@/services/auth/passwords";
import { runQuery } from "../client";
import { profiles, sessions, users } from "../schema";

export async function getUserByEmail(email: string) {
  return await runQuery("getUserByEmail", (db) =>
    db.select().from(users).where(eq(users.email, email)).get(),
  );
}

export async function getUserById(id: string) {
  return await runQuery("getUserById", (db) =>
    db.select().from(users).where(eq(users.id, id)).get(),
  );
}

export async function createUser(params: { displayName: string; email: string; password: string }) {
  const hashed = await hashPassword(params.password);
  const id = randomUUID();

  try {
    await runQuery("createUser", (db) =>
      db.batch([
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
      ]),
    );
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
  await runQuery("createSession", (db) =>
    db
      .insert(sessions)
      .values({
        ...params,
        createdAt: new Date(),
        rotatedAt: new Date(),
      })
      .run(),
  );
}

export async function getAccessSessionUser(accessTokenHash: string) {
  const session = await runQuery("getAccessSessionUser", (db) =>
    db.select().from(sessions).where(eq(sessions.accessTokenHash, accessTokenHash)).get(),
  );
  if (!session || session.accessExpiresAt <= new Date() || session.refreshExpiresAt <= new Date()) {
    return null;
  }
  return getUserById(session.userId);
}

export async function findRefreshSession(refreshTokenHash: string, since?: Date) {
  const row = await runQuery("findRefreshSession", (db) =>
    db
      .select({
        user: { id: users.id, displayName: users.displayName, email: users.email },
        accessTokenHash: sessions.accessTokenHash,
        refreshExpiresAt: sessions.refreshExpiresAt,
        rotatedAt: sessions.rotatedAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.refreshTokenHash, refreshTokenHash),
          gt(sessions.refreshExpiresAt, new Date()),
          since && gt(sessions.rotatedAt, since),
        ),
      )
      .get(),
  );
  return row ?? null;
}

export async function rotateSession(
  refreshTokenHash: string,
  tokens: {
    accessTokenHash: string;
    accessExpiresAt: Date;
    refreshTokenHash: string;
    rotatedAt: Date;
  },
) {
  const row = await runQuery("rotateSession", (db) =>
    db
      .update(sessions)
      .set(tokens)
      .where(
        and(
          eq(sessions.refreshTokenHash, refreshTokenHash),
          gt(sessions.refreshExpiresAt, new Date()),
        ),
      )
      .returning({ id: sessions.id })
      .get(),
  );
  return Boolean(row);
}

export async function destroySessionByTokenHash(
  tokenHash: string,
  retry?: { hash: string; since: Date },
) {
  await runQuery("destroySessionByTokenHash", (db) =>
    db
      .delete(sessions)
      .where(
        or(
          eq(sessions.accessTokenHash, tokenHash),
          eq(sessions.refreshTokenHash, tokenHash),
          retry &&
            and(eq(sessions.refreshTokenHash, retry.hash), gt(sessions.rotatedAt, retry.since)),
        ),
      )
      .run(),
  );
}

export async function getProfile(userId: string) {
  return runQuery("getProfile", (db) =>
    db.select().from(profiles).where(eq(profiles.id, userId)).get(),
  );
}

export async function upsertProfilePicture(userId: string, profilePicture: string) {
  await runQuery("upsertProfilePicture", (db) =>
    db.update(profiles).set({ profilePicture }).where(eq(profiles.id, userId)).run(),
  );
}
