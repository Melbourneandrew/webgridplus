import { Data, Effect } from "effect";
import type { AuthenticatedUser, TokenPair } from "./session-types";
import type {
  findRefreshSession,
  rotateSession,
} from "../../infrastructure/db/repositories/user-repository";
import { ACCESS_TTL_SECONDS, hashAuthToken } from "./tokens";
interface RefreshDependencies {
  readonly deriveToken: (purpose: "successor" | "access-jti", token: string) => string;
  readonly issueAccessToken: (
    user: AuthenticatedUser,
    issuedAt: number,
    jti: string,
  ) => Promise<string>;
  readonly retrySince: () => Date;
  readonly findRefreshSession: typeof findRefreshSession;
  readonly rotateSession: typeof rotateSession;
}
export class RefreshFailure extends Data.TaggedError("RefreshFailure")<{
  readonly operation: "lookup" | "rotate" | "sign";
}> {}
const attempt = <A>(operation: RefreshFailure["operation"], run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: () => new RefreshFailure({ operation }) });
export const refreshSession = Effect.fn("Session.refresh")(function* (
  refreshToken: string,
  deps: RefreshDependencies,
) {
  const { deriveToken, issueAccessToken, retrySince, findRefreshSession, rotateSession } = deps;
  const oldHash = hashAuthToken(refreshToken);
  const successor = deriveToken("successor", refreshToken);
  const successorHash = hashAuthToken(successor);

  async function tokensFor(
    user: AuthenticatedUser,
    rotatedAt: Date,
    refreshExpiresAt: Date,
  ): Promise<TokenPair> {
    const issuedAt = Math.floor(rotatedAt.getTime() / 1000);
    return {
      accessToken: await issueAccessToken(user, issuedAt, deriveToken("access-jti", successor)),
      accessExpiresAt: new Date((issuedAt + ACCESS_TTL_SECONDS) * 1000),
      refreshToken: successor,
      refreshExpiresAt,
    };
  }

  const current = yield* attempt("lookup", () => findRefreshSession(oldHash));
  if (current) {
    const rotatedAt = new Date();
    const tokens = yield* attempt("sign", () =>
      tokensFor(current.user, rotatedAt, current.refreshExpiresAt),
    );
    if (
      yield* attempt("rotate", () =>
        rotateSession(oldHash, {
          accessTokenHash: hashAuthToken(tokens.accessToken),
          accessExpiresAt: tokens.accessExpiresAt,
          refreshTokenHash: successorHash,
          rotatedAt,
        }),
      )
    )
      return { user: current.user, tokens };
  }

  // A concurrent request may already have rotated this predecessor. A retry
  // never writes, extends the grace period, or revives a revoked session.
  const winner = yield* attempt("lookup", () => findRefreshSession(successorHash, retrySince()));
  if (!winner) return null;
  const tokens = yield* attempt("sign", () =>
    tokensFor(winner.user, winner.rotatedAt, winner.refreshExpiresAt),
  );
  return hashAuthToken(tokens.accessToken) === winner.accessTokenHash
    ? { user: winner.user, tokens }
    : null;
});
