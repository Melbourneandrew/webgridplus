import { NextResponse } from "next/server";
import { getCurrentUser } from "@/services/auth/session";
import { MAX_PROFILE_PICTURE_BYTES, pictureContentType, saveProfilePicture } from "@/infrastructure/storage/profile-picture";
import { upsertProfilePicture } from "@/infrastructure/db/repositories/user-repository";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }

  if (file.size > MAX_PROFILE_PICTURE_BYTES) {
    return NextResponse.json({ error: "Picture exceeds 5 MiB" }, { status: 413 });
  }
  const bytes = await file.arrayBuffer();
  const contentType = pictureContentType(new Uint8Array(bytes));
  if (!contentType) return NextResponse.json({ error: "Use a PNG, JPEG, GIF, or WebP image" }, { status: 415 });
  const saved = await saveProfilePicture(file.name, bytes, contentType);
  await upsertProfilePicture(user.id, saved);

  return NextResponse.json({ pictureUrl: saved });
}
