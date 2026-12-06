import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { refreshSession } from "../refresh-session";
import { hashAuthToken } from "../tokens";

const user = { id: "player", displayName: "Example", email: "example@example.invalid" };
const rotatedAt = new Date(1700000000000);
const refreshExpiresAt = new Date(1800000000000);
const session = { user, accessTokenHash: hashAuthToken("access"), rotatedAt, refreshExpiresAt };
function dependencies() {
  return {
    deriveToken: (purpose: "successor" | "access-jti") => purpose,
    issueAccessToken: vi.fn(async () => "access"),
    retrySince: () => rotatedAt,
    findRefreshSession: vi.fn(
      async (_hash: string, _since?: Date): Promise<typeof session | null> => session,
    ),
    rotateSession: vi.fn(async () => true),
  };
}
describe("session refresh", () => {
  it("writes a successor using the predecessor hash and keeps the original expiry", async () => {
    const deps = dependencies();
    const result = await Effect.runPromise(refreshSession("before", deps));
    expect(result?.tokens.refreshExpiresAt).toEqual(refreshExpiresAt);
    expect(deps.rotateSession).toHaveBeenCalledWith(
      hashAuthToken("before"),
      expect.objectContaining({ refreshTokenHash: hashAuthToken("successor") }),
    );
  });
  it("replays a concurrent winner using its original signing time", async () => {
    const deps = dependencies();
    deps.findRefreshSession.mockResolvedValueOnce(null);
    const result = await Effect.runPromise(refreshSession("before", deps));
    expect(result?.tokens.refreshToken).toBe("successor");
    expect(deps.issueAccessToken).toHaveBeenCalledWith(
      user,
      rotatedAt.getTime() / 1000,
      "access-jti",
    );
    expect(deps.rotateSession).not.toHaveBeenCalled();
  });
  it("does not replay a successor with an unverified access hash", async () => {
    const deps = dependencies();
    deps.findRefreshSession
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...session, accessTokenHash: "mismatch" });
    expect(await Effect.runPromise(refreshSession("before", deps))).toBeNull();
  });
  it("returns a typed storage error without exposing adapter error details", async () => {
    const deps = dependencies();
    deps.findRefreshSession.mockRejectedValue(new Error("private detail"));
    const error = await Effect.runPromise(Effect.flip(refreshSession("before", deps)));
    expect(error._tag).toBe("RefreshFailure");
    expect(error.operation).toBe("lookup");
    expect(JSON.stringify(error)).not.toContain("private detail");
  });
});
