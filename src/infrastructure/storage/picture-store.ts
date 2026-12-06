import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Context, Data, Effect, Layer } from "effect";

export class PictureStorageFailure extends Data.TaggedError("PictureStorageFailure")<{
  readonly operation: "get" | "put";
}> {}

export class PictureStore extends Context.Service<
  PictureStore,
  {
    readonly get: (name: string) => Effect.Effect<R2ObjectBody | null, PictureStorageFailure>;
    readonly put: (
      name: string,
      data: ArrayBuffer,
      contentType: string,
    ) => Effect.Effect<void, PictureStorageFailure>;
  }
>()("@webgridplus/PictureStore") {}

export const pictureStoreLayer = Layer.sync(PictureStore, () => {
  const bucket = getCloudflareContext().env.PROFILE_PICTURES;
  return {
    get: Effect.fn("PictureStore.get")((name: string) =>
      Effect.tryPromise({
        try: () => bucket.get(name),
        catch: () => new PictureStorageFailure({ operation: "get" }),
      }),
    ),
    put: Effect.fn("PictureStore.put")((name: string, data: ArrayBuffer, contentType: string) =>
      Effect.tryPromise({
        try: () => bucket.put(name, data, { httpMetadata: { contentType } }),
        catch: () => new PictureStorageFailure({ operation: "put" }),
      }).pipe(Effect.asVoid),
    ),
  };
});

export function runWithPictureStore<A, E>(program: Effect.Effect<A, E, PictureStore>) {
  return Effect.runPromise(program.pipe(Effect.provide(pictureStoreLayer)));
}
