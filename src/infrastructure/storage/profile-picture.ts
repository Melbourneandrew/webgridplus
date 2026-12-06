import { Effect } from "effect";
import { PictureStore, runWithPictureStore } from "./picture-store";
import { randomUUID } from "node:crypto";
import { posix } from "node:path";

export const MAX_PROFILE_PICTURE_BYTES = 5 * 1024 * 1024;

export function sanitizeProfilePictureFileName(fileName: string): string {
  const baseName = posix.basename(fileName).normalize("NFKC");
  const sanitized = baseName.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+/, "");
  return sanitized.slice(0, 200) || "upload";
}

// Serve only inert raster images on the application's own origin.
export function pictureContentType(bytes: Uint8Array): string | null {
  const startsWith = (...magic: number[]) => magic.every((value, i) => value === bytes[i]);
  if (startsWith(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
  if (startsWith(255, 216, 255)) return "image/jpeg";
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function saveProfilePicture(fileName: string, data: ArrayBuffer, contentType: string) {
  const name = randomUUID() + "-" + sanitizeProfilePictureFileName(fileName);
  return runWithPictureStore(
    Effect.gen(function* () {
      const store = yield* PictureStore;
      yield* store.put(name, data, contentType);
      return "/profile-pictures/" + name;
    }),
  );
}
