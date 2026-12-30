import { eq } from "drizzle-orm";
import sharp from "sharp";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_PHOTO_BYTES } from "@/lib/photo";
import { listMembers } from "@/server/data/household";
import { getPhoto, removePhoto, savePhoto } from "@/server/data/photos";
import type { Viewer } from "@/server/data/viewer";
import { profilePhotos, users } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";

// Every picture here is drawn by the test. Never add a real one.
const plain = (color: string, width = 600, height = 400) =>
  sharp({ create: { width, height, channels: 3, background: color } });

let db: Database;
let alex: Viewer;
let sam: Viewer;
let stranger: Viewer;

beforeAll(async () => {
  db = await createTestDb();
});
beforeEach(async () => {
  [alex, sam] = await addHousehold(db, "Alex", "Sam");
  [stranger] = await addHousehold(db, "Stranger");
});

const versionOf = async (viewer: Viewer) =>
  (await listMembers(db, viewer)).find((member) => member.isViewer)?.photo ?? null;

/** Saves a photo, and answers what is now shown for that person. */
async function saved(viewer: Viewer, file: Uint8Array) {
  expect(await savePhoto(db, viewer, file)).toEqual({ ok: true });
  const photo = await getPhoto(db, viewer, (await versionOf(viewer))!);
  if (!photo.ok) throw new Error(photo.reason);
  return Buffer.from(photo.webp);
}

describe("what is kept", () => {
  it.each(["jpeg", "png", "webp"] as const)("makes a small square from a %s", async (type) => {
    const small = await saved(alex, await plain("red").toFormat(type).toBuffer());
    expect(await sharp(small).metadata()).toMatchObject({ format: "webp", width: 256, height: 256 });
  });

  it("leaves the location and all other metadata behind", async () => {
    const file = await plain("red")
      .withExif({ IFD0: { Make: "SecretPhone" }, IFD3: { GPSLatitude: "51/1 30/1 0/1", GPSLatitudeRef: "N" } })
      .jpeg()
      .toBuffer();
    expect(file.includes("SecretPhone")).toBe(true);
    const small = await saved(alex, file);
    const { exif, xmp, iptc, icc } = await sharp(small).metadata();
    expect([exif, xmp, iptc, icc]).toEqual([undefined, undefined, undefined, undefined]);
    expect(small.includes("SecretPhone")).toBe(false);
  });

  it("turns a photo the right way up before forgetting how it was held", async () => {
    // Red on the left, blue on the right, and a note to turn it a quarter to the right.
    const file = await plain("red", 400, 400)
      .composite([{ input: await plain("blue", 200, 400).png().toBuffer(), left: 200, top: 0 }])
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const { data, info } = await sharp(await saved(alex, file)).raw().toBuffer({ resolveWithObject: true });
    const redAt = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    expect(redAt(128, 20)).toBeGreaterThan(200); // Red is now at the top,
    expect(redAt(128, 236)).toBeLessThan(60); // and blue at the bottom.
  });

  it("stays under the database's limit, even for pure noise", async () => {
    const noise = sharp({
      create: { width: 800, height: 800, channels: 3, background: "gray", noise: { type: "gaussian", mean: 128, sigma: 90 } },
    });
    expect((await saved(alex, await noise.jpeg().toBuffer())).byteLength).toBeLessThan(100_000);
  });
});

describe("what is refused", () => {
  const text = (words: string) => new TextEncoder().encode(words);

  it("refuses files that aren't photos, whatever they claim to be", async () => {
    const files = [
      new Uint8Array(),
      text("hello"),
      text('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>'),
      text("<html><script>alert(1)</script></html>"),
      await plain("red").gif().toBuffer(),
      await plain("red").tiff().toBuffer(),
      new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), // Only starts like a JPEG.
    ];
    for (const file of files) {
      expect(await savePhoto(db, alex, file)).toEqual({ ok: false, reason: "not_a_photo" });
    }
    expect(await versionOf(alex)).toBeNull();
  });

  it("refuses a file that is too big", async () => {
    const answer = await savePhoto(db, alex, new Uint8Array(MAX_PHOTO_BYTES + 1));
    expect(answer).toEqual({ ok: false, reason: "photo_too_big" });
  });

  it("refuses a small file that unpacks into an enormous picture", async () => {
    const bomb = await plain("red", 6000, 6000).png().toBuffer();
    expect(bomb.byteLength).toBeLessThan(MAX_PHOTO_BYTES);
    expect(await savePhoto(db, alex, bomb)).toEqual({ ok: false, reason: "not_a_photo" });
  });

  it("keeps the photo you had when a new one is refused", async () => {
    await saved(alex, await plain("red").jpeg().toBuffer());
    const before = await versionOf(alex);
    await savePhoto(db, alex, text("hello"));
    expect(await versionOf(alex)).toBe(before);
  });

  it("is also limited by the database", async () => {
    const write = db
      .insert(profilePhotos)
      .values({ userId: alex.userId, version: crypto.randomUUID(), webp: new Uint8Array(100_001) });
    await expect(write).rejects.toMatchObject({ cause: { constraint: "profile_photos_size" } });
  });
});

describe("whose it is", () => {
  it("shows both members each other's photo, and only the person who added it changes", async () => {
    await savePhoto(db, alex, await plain("red").jpeg().toBuffer());
    const members = await listMembers(db, sam);
    const photo = members.find((member) => member.id === alex.userId)!.photo!;
    expect(members.find((member) => member.id === sam.userId)!.photo).toBeNull();
    expect(await getPhoto(db, sam, photo)).toMatchObject({ ok: true });

    await removePhoto(db, sam);
    expect(await versionOf(alex)).toBe(photo);
  });

  it("looks missing to anyone outside the household", async () => {
    await savePhoto(db, alex, await plain("red").jpeg().toBuffer());
    const photo = (await versionOf(alex))!;
    expect(await getPhoto(db, stranger, photo)).toEqual({ ok: false, reason: "not_found" });
    expect(await getPhoto(db, stranger, crypto.randomUUID())).toEqual({ ok: false, reason: "not_found" });
  });

  it.each(["", "1", "../photos", "' or true --"])("finds nothing at %j", async (wrong) => {
    expect(await getPhoto(db, alex, wrong)).toEqual({ ok: false, reason: "not_found" });
  });

  it("gets a new address when replaced, and the old one stops working", async () => {
    await savePhoto(db, alex, await plain("red").jpeg().toBuffer());
    const old = (await versionOf(alex))!;
    await savePhoto(db, alex, await plain("blue").jpeg().toBuffer());
    expect(await versionOf(alex)).not.toBe(old);
    expect(await getPhoto(db, sam, old)).toEqual({ ok: false, reason: "not_found" });
    expect(await db.select().from(profilePhotos).where(eq(profilePhotos.userId, alex.userId))).toHaveLength(1);
  });

  it("is gone from the database once removed, and removing twice is fine", async () => {
    await savePhoto(db, alex, await plain("red").jpeg().toBuffer());
    expect(await removePhoto(db, alex)).toEqual({ ok: true });
    expect(await removePhoto(db, alex)).toEqual({ ok: true });
    expect(await versionOf(alex)).toBeNull();
    expect(await db.select().from(profilePhotos).where(eq(profilePhotos.userId, alex.userId))).toHaveLength(0);
  });

  it("goes when the account goes", async () => {
    const [loner] = await db.insert(users).values({ name: "Loner", email: "loner@example.com" }).returning();
    await savePhoto(db, { ...alex, userId: loner.id } as Viewer, await plain("red").jpeg().toBuffer());
    await db.delete(users).where(eq(users.id, loner.id));
    expect(await db.select().from(profilePhotos).where(eq(profilePhotos.userId, loner.id))).toHaveLength(0);
  });
});
