import { and, avg, count, desc, eq, sql } from "drizzle-orm";
import { runQuery } from "../client";
import { gameTypes, playedGames, profileStats, profiles } from "../schema";

const toNumber = (value: unknown) => Number(value as string | number | null);

export async function getGameTypeIdByName(typeName: string) {
  const row = await runQuery("getGameTypeIdByName", (db) =>
    db.select({ id: gameTypes.id }).from(gameTypes).where(eq(gameTypes.typeName, typeName)).get(),
  );
  return row?.id ?? null;
}

export async function getRankForPlayedGame(playedGameId: number, gameTypeId: number) {
  const row = await runQuery("getRankForPlayedGame", (db) =>
    db
      .select({
        rank: sql<number>`1 + (
        SELECT COUNT(*)
        FROM played_games pg2
        WHERE pg2.game_type_id = ${gameTypeId}
          AND pg2.bps > (SELECT bps FROM played_games pg3 WHERE pg3.id = ${playedGameId})
      )`,
      })
      .from(playedGames)
      .where(eq(playedGames.id, playedGameId))
      .get(),
  );

  const raw = row?.rank;
  return raw == null ? null : toNumber(raw);
}

export async function addPlayedGame(userId: string, gameTypeId: number, bps: number) {
  const now = new Date();
  const [rows] = await runQuery("addPlayedGame", (db) =>
    db.batch([
      db.insert(playedGames).values({ userId, gameTypeId, bps, playedAt: now }).returning({
        id: playedGames.id,
        userId: playedGames.userId,
        gameTypeId: playedGames.gameTypeId,
      }),
      // Derive stats in the same atomic D1 batch as the new game so two submissions
      // cannot overwrite the aggregate with a result from an older snapshot.
      db
        .insert(profileStats)
        .values({
          profileId: userId,
          gameTypeId,
          rank: sql`(SELECT place FROM (
        SELECT user_id, ROW_NUMBER() OVER (ORDER BY MAX(bps) DESC, user_id) AS place
        FROM played_games WHERE game_type_id = ${gameTypeId} GROUP BY user_id
      ) WHERE user_id = ${userId})`,
          highestScore: sql`(SELECT MAX(bps) FROM played_games WHERE user_id = ${userId} AND game_type_id = ${gameTypeId})`,
          averageScore: sql`(SELECT AVG(bps) FROM played_games WHERE user_id = ${userId} AND game_type_id = ${gameTypeId})`,
          totalGamesPlayed: sql`(SELECT COUNT(*) FROM played_games WHERE user_id = ${userId} AND game_type_id = ${gameTypeId})`,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [profileStats.profileId, profileStats.gameTypeId],
          set: {
            rank: sql`excluded.rank`,
            highestScore: sql`excluded.highest_score`,
            averageScore: sql`excluded.average_score`,
            totalGamesPlayed: sql`excluded.total_games_played`,
            updatedAt: now,
          },
        }),
    ]),
  );
  return rows[0] ?? null;
}

export async function getLeaderboardRows(gameTypeId: number, limit = 100) {
  const rows = await runQuery("getLeaderboardRows", (db) =>
    db
      .select({
        id: playedGames.id,
        userId: playedGames.userId,
        bps: playedGames.bps,
        playedAt: playedGames.playedAt,
        displayName: profiles.displayName,
        profilePicture: profiles.profilePicture,
      })
      .from(playedGames)
      .innerJoin(profiles, eq(playedGames.userId, profiles.id))
      .where(eq(playedGames.gameTypeId, gameTypeId))
      .orderBy(desc(playedGames.bps), desc(playedGames.playedAt))
      .limit(limit)
      .all(),
  );

  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

export async function getProfileStatsRow(userId: string, gameTypeId: number) {
  const aggregateRow = await runQuery("getProfileStatsRow", (db) =>
    db
      .select({
        highestScore: sql<number>`MAX(${playedGames.bps})`,
        averageScore: avg(playedGames.bps),
        totalGamesPlayed: count(playedGames.id),
      })
      .from(playedGames)
      .where(and(eq(playedGames.userId, userId), eq(playedGames.gameTypeId, gameTypeId)))
      .get(),
  );

  if (!aggregateRow?.totalGamesPlayed) {
    return null;
  }

  const rankRows = await runQuery("getProfileStatsRow", (db) =>
    db
      .select({
        userId: playedGames.userId,
        bestScore: sql<number>`MAX(${playedGames.bps})`,
      })
      .from(playedGames)
      .where(eq(playedGames.gameTypeId, gameTypeId))
      .groupBy(playedGames.userId)
      .all(),
  );

  const targetScore = toNumber(aggregateRow.highestScore);
  const sorted = rankRows.toSorted((a, b) => toNumber(b.bestScore) - toNumber(a.bestScore));
  const rank =
    sorted.findIndex((row) => row.userId === userId && toNumber(row.bestScore) === targetScore) + 1;

  return {
    rank: rank > 0 ? rank : null,
    highestScore: toNumber(aggregateRow.highestScore),
    averageScore: toNumber(aggregateRow.averageScore),
    totalGamesPlayed: toNumber(aggregateRow.totalGamesPlayed),
  };
}

export async function getProfileStatsFromMaterialized(userId: string, gameTypeId: number) {
  const row = await runQuery("getProfileStatsFromMaterialized", (db) =>
    db
      .select()
      .from(profileStats)
      .where(and(eq(profileStats.profileId, userId), eq(profileStats.gameTypeId, gameTypeId)))
      .get(),
  );

  if (!row) return null;

  return {
    ...row,
    rank: row.rank == null ? null : toNumber(row.rank),
    highestScore: row.highestScore == null ? null : toNumber(row.highestScore),
    averageScore: row.averageScore == null ? null : toNumber(row.averageScore),
    totalGamesPlayed: toNumber(row.totalGamesPlayed),
  };
}
