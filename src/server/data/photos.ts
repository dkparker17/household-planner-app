import "server-only";
import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { z } from "zod";
import { MAX_PHOTO_BYTES } from "../../lib/photo";
import { householdMembers, profilePhotos } from "../db/schema";
import type { Database } from "../db/types";
import type { Viewer } from "./viewer";

const SIZE = 256; // The largest it is shown, on a sharp screen.
const MAX_PIXELS = 25_000_000; // A small file can unpack into an enormous picture.

/** Decided by the first bytes, because a name or declared type can say anything. */
function isPhoto(file: Uint8Array): boolean {
  const text = (from: number, to: number) => String.fromCharCode(...file.subarray(from, to));
  return (
    (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) || // JPEG
    text(0, 8) === "\x89PNG\r\n\x1a\n" ||
    (text(0, 4) === "RIFF" && text(8, 12) === "WEBP")
  );
}

/** Draws a new small picture. Only the pixels are copied, so location and other metadata stay behind. */
async function makeSmall(file: Uint8Array): Promise<Uint8Array | null> {
  if (!isPhoto(file)) return null; // Before anything tries to read it.
  try {
    return await sharp(file, { limitInputPixels: MAX_PIXELS })
      .autoOrient() // Phones store the rotation as metadata, which is about to be lost.
      .resize(SIZE, SIZE, { fit: "cover" })
      .flatten({ background: "white" })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    return null; // Damaged, or too many pixels.
  }
}

export async function savePhoto(db: Database, viewer: Viewer, file: Uint8Array) {
  if (file.byteLength > MAX_PHOTO_BYTES) return { ok: false as const, reason: "photo_too_big" as const };
  const webp = await makeSmall(file);
  if (!webp) return { ok: false as const, reason: "not_a_photo" as const };
  const photo = { version: crypto.randomUUID(), webp };
  await db
    .insert(profilePhotos)
    .values({ userId: viewer.userId, ...photo })
    .onConflictDoUpdate({ target: profilePhotos.userId, set: photo });
  return { ok: true as const };
}

export async function removePhoto(db: Database, viewer: Viewer) {
  await db.delete(profilePhotos).where(eq(profilePhotos.userId, viewer.userId));
  return { ok: true as const };
}

/** A photo of someone in the viewer's household. Anyone else's looks the same as one that doesn't exist. */
export async function getPhoto(db: Database, viewer: Viewer, version: string) {
  const notFound = { ok: false as const, reason: "not_found" as const };
  if (!z.uuid().safeParse(version).success) return notFound;
  const [photo] = await db
    .select({ webp: profilePhotos.webp })
    .from(profilePhotos)
    .innerJoin(householdMembers, eq(householdMembers.userId, profilePhotos.userId))
    .where(and(eq(profilePhotos.version, version), eq(householdMembers.householdId, viewer.householdId)));
  return photo ? { ok: true as const, webp: photo.webp } : notFound;
}
