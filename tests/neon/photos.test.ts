import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { listMembers } from "@/server/data/household";
import { getPhoto, savePhoto } from "@/server/data/photos";
import type { Viewer } from "@/server/data/viewer";
import { profilePhotos } from "@/server/db/schema";
import type { Database } from "@/server/db/types";
import { addHousehold } from "../helpers/household";
import { createNeonTestDb } from "../helpers/neon";

let a: Database;
let b: Database;
let drop: () => Promise<void>;
let alex: Viewer;

beforeAll(async () => {
  const neon = await createNeonTestDb(2);
  [a, b] = neon.instances;
  drop = neon.drop;
  [alex] = await addHousehold(a, "Alex", "Sam");
});
afterAll(() => drop?.());

it("keeps one whole photo when two are saved at the same moment", async () => {
  const draw = (background: string) =>
    sharp({ create: { width: 300, height: 300, channels: 3, background } }).jpeg().toBuffer();
  const [red, blue] = await Promise.all([draw("red"), draw("blue")]);
  expect(await Promise.all([savePhoto(a, alex, red), savePhoto(b, alex, blue)])).toEqual([{ ok: true }, { ok: true }]);

  expect(await a.$count(profilePhotos)).toBe(1);
  const [{ photo }] = await listMembers(b, alex);
  const found = await getPhoto(b, alex, photo!);
  if (!found.ok) throw new Error(found.reason);
  expect(await sharp(found.webp).metadata()).toMatchObject({ format: "webp", width: 256 });
});
