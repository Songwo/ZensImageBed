import { test } from "node:test";
import assert from "node:assert/strict";
import { animatedPng, stripMetadata, suggestTags } from "../lib/image.ts";

test("JPEG removes APP1 and comments but keeps the compressed scan", () => {
  const data = Buffer.from(
    "ffd8ffe1000645786966fffe000647505321ffda0005010203ffd9",
    "hex",
  );
  const clean = Buffer.concat(stripMetadata(data, "image/jpeg"));
  assert.equal(clean.toString("hex"), "ffd8ffda0005010203ffd9");
  assert.throws(() => stripMetadata(data, "image/avif"));
  assert.deepEqual(suggestTags(["IMG-123-旅行.png", "旅行_Paris.jpg"]), [
    "旅行",
    "paris",
  ]);
});

test("PNG stripping preserves animation chunks and discards textual and camera metadata", () => {
  const chunk = (name, value) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(value.length);
    return Buffer.concat([
      size,
      Buffer.from(name),
      Buffer.from(value),
      Buffer.alloc(4),
    ]);
  };
  const header = Buffer.from("89504e470d0a1a0a", "hex"),
    ac = chunk("acTL", "animate"),
    end = chunk("IEND", "");
  const picture = Buffer.concat([
    header,
    ac,
    chunk("eXIf", "GPS"),
    chunk("iTXt", "note"),
    end,
  ]);
  assert.equal(animatedPng(picture), true);
  assert.deepEqual(
    Buffer.concat(stripMetadata(picture, "image/png")),
    Buffer.concat([header, ac, end]),
  );
  assert.throws(() => animatedPng(picture.subarray(0, 25)));
});
