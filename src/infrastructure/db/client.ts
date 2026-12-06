import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";
import { Context, Data, Effect, Layer } from "effect";
import * as schema from "./schema";

const connect = (binding: D1Database) => drizzle(binding, { schema });
type Connection = ReturnType<typeof connect>;

export class DatabaseFailure extends Data.TaggedError("DatabaseFailure")<{
  readonly operation: string;
}> {}

export class GameDatabase extends Context.Service<
  GameDatabase,
  {
    readonly execute: <A>(
      operation: string,
      query: (db: Connection) => PromiseLike<A>,
    ) => Effect.Effect<A, DatabaseFailure>;
  }
>()("@webgridplus/GameDatabase") {}

// Resolve bindings inside each request. A module-level connection can belong to a different isolate request.
export const databaseLayer = Layer.sync(GameDatabase, () => {
  const db = connect(getCloudflareContext().env.DB);
  return {
    execute: <A>(operation: string, query: (db: Connection) => PromiseLike<A>) =>
      Effect.tryPromise({
        try: () => Promise.resolve(query(db)),
        catch: () => new DatabaseFailure({ operation }),
      }),
  };
});

export const queryDatabase = Effect.fn("GameDatabase.query")(function* <A>(
  operation: string,
  query: (db: Connection) => PromiseLike<A>,
) {
  const database = yield* GameDatabase;
  return yield* database.execute(operation, query);
});

// Existing Next.js repositories expose Promise-returning methods.
export function runQuery<A>(
  operation: string,
  query: (db: Connection) => PromiseLike<A>,
): Promise<A> {
  return Effect.runPromise(queryDatabase(operation, query).pipe(Effect.provide(databaseLayer)));
}
