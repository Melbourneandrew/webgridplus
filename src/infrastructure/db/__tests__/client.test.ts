// @vitest-environment node
import { Effect, Layer } from "effect";
import { describe, expect, it, vi } from "vitest";
import { DatabaseFailure, GameDatabase, queryDatabase } from "../client";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("unit tests must not access a live binding");
  },
}));

describe("database operations", () => {
  it("propagates a typed adapter failure without exposing D1 query values", async () => {
    const unavailable = Layer.succeed(GameDatabase, {
      execute: (operation) => Effect.fail(new DatabaseFailure({ operation })),
    });
    const error = await Effect.runPromise(
      queryDatabase("read rank", async () => {
        throw new Error("query should never run");
      }).pipe(Effect.provide(unavailable), Effect.flip),
    );
    expect(error._tag).toBe("DatabaseFailure");
    expect(error.operation).toBe("read rank");
  });
});
