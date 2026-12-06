// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  pictureContentType,
  sanitizeProfilePictureFileName,
  saveProfilePicture,
} from "../profile-picture";

const { put } = vi.hoisted(() => ({ put: vi.fn(async () => undefined) }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({ env: { PROFILE_PICTURES: { put } } }),
}));

describe("profile picture storage", () => {
  it("removes path traversal from client-provided names", () => {
    expect(sanitizeProfilePictureFileName("../../avatar.png")).toBe("avatar.png");
    expect(sanitizeProfilePictureFileName("..\\..\\avatar.png")).toBe("..-..-avatar.png");
  });

  it("normalizes unsafe filename characters", () => {
    expect(sanitizeProfilePictureFileName("my profile (final).png")).toBe("my-profile--final-.png");
    expect(sanitizeProfilePictureFileName("///")).toBe("upload");
  });

  it("writes the supplied data to R2 under the name in the returned URL", async () => {
    const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;
    const url = await saveProfilePicture("../../avatar.png", data, "image/png");
    expect(url).toMatch(/^\/profile-pictures\/[0-9a-f-]+-avatar\.png$/);
    expect(put).toHaveBeenCalledWith(url.split("/").pop(), data, {
      httpMetadata: { contentType: "image/png" },
    });
  });

  it("redacts errors from object storage", async () => {
    put.mockRejectedValueOnce(new Error("private-storage-detail"));
    await expect(
      saveProfilePicture("avatar.png", new ArrayBuffer(1), "image/png"),
    ).rejects.toMatchObject({ _tag: "PictureStorageFailure", operation: "put" });
  });

  it("recognizes raster image signatures and rejects active content", () => {
    expect(pictureContentType(Uint8Array.of(255, 216, 255, 224))).toBe("image/jpeg");
    expect(pictureContentType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(pictureContentType(new TextEncoder().encode("<script>"))).toBeNull();
  });
});
