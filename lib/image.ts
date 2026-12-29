// PNG chunks carry their own CRC. Copying retained chunks verbatim also
// preserves all animation frames. JPEG scan data is never re-encoded here.
type Segment = { start: number; end: number; name: string };
const text = (bytes: Uint8Array, start: number) =>
  String.fromCharCode(...bytes.subarray(start, start + 4));
function pngChunks(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks: Segment[] = [];
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const end = pos + v.getUint32(pos) + 12;
    if (end > bytes.length) break;
    const name = text(bytes, pos + 4);
    chunks.push({ start: pos, end, name });
    if (name === "IEND") return chunks;
    pos = end;
  }
  throw new Error("PNG 文件不完整");
}

export function animatedPng(bytes: Uint8Array) {
  return pngChunks(bytes).some((chunk) => chunk.name === "acTL");
}

export function stripMetadata(
  bytes: Uint8Array<ArrayBuffer>,
  mime: string,
): Uint8Array<ArrayBuffer>[] {
  if (mime === "image/png") {
    return [
      bytes.subarray(0, 8),
      ...pngChunks(bytes)
        .filter((c) => !["eXIf", "iTXt", "tEXt", "zTXt"].includes(c.name))
        .map((c) => bytes.subarray(c.start, c.end)),
    ];
  }
  if (mime === "image/jpeg") {
    const parts = [bytes.subarray(0, 2)];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 2;
    while (pos + 3 < bytes.length && bytes[pos] === 0xff) {
      if (bytes[pos + 1] === 0xff) {
        pos++;
        continue;
      }
      const type = bytes[pos + 1];
      if (type === 0xda) return [...parts, bytes.subarray(pos)];
      const size = view.getUint16(pos + 2);
      if (size < 2 || pos + 2 + size > bytes.length) break;
      const end = pos + 2 + size;
      // APP1 (Exif/XMP), APP13 (Photoshop/IPTC), COM. Retain ICC profiles.
      if (![0xe1, 0xed, 0xfe].includes(type))
        parts.push(bytes.subarray(pos, end));
      pos = end;
    }
    throw new Error("JPEG 文件不完整");
  }
  throw new Error("清除拍摄信息仅支持 JPEG 和 PNG，请分批上传");
}

export function suggestTags(names: string[]) {
  const words = names.flatMap((name) =>
    name
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .split(/[-_.\s，,]+/),
  );
  return Array.from(
    new Set(
      words.filter(
        (w) =>
          w.length > 1 &&
          w.length <= 20 &&
          !/^(?:img|dsc|pxl|mmexport|[a-f0-9]{6,}|\d+)$/i.test(w),
      ),
    ),
  ).slice(0, 6);
}
