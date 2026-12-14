import { describe, expect, it } from "vitest";
import { parsePhotoMetadata } from "../src/core/exif";

const encoder = new TextEncoder();

interface Spec {
  tag: number;
  type: number;
  values: number[] | string | Uint8Array;
}

function encodeData(spec: Spec): Uint8Array {
  if (typeof spec.values === "string") {
    const raw = encoder.encode(spec.values);
    const out = new Uint8Array(raw.length + 1);
    out.set(raw);
    return out;
  }
  if (spec.values instanceof Uint8Array) return spec.values;
  const values = spec.values;
  if (spec.type === 5) {
    const out = new Uint8Array((values.length / 2) * 8);
    const view = new DataView(out.buffer);
    values.forEach((value, index) => {
      view.setUint32(index * 4, value, true);
    });
    return out;
  }
  const unit = spec.type === 3 ? 2 : 4;
  const out = new Uint8Array(values.length * unit);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => {
    if (unit === 2) view.setUint16(index * 2, value, true);
    else view.setUint32(index * 4, value, true);
  });
  return out;
}

function countOf(spec: Spec): number {
  if (typeof spec.values === "string") return encoder.encode(spec.values).length + 1;
  if (spec.values instanceof Uint8Array) return spec.values.length;
  return spec.type === 5 ? spec.values.length / 2 : spec.values.length;
}

function tableSize(count: number): number {
  return 2 + count * 12 + 4;
}

function dataSize(specs: Spec[]): number {
  return specs.reduce((sum, spec) => {
    const length = encodeData(spec).length;
    return sum + (length > 4 ? length + (length % 2) : 0);
  }, 0);
}

function writeIfd(
  view: DataView,
  start: number,
  specs: Spec[],
  dataStart: number,
): number {
  view.setUint16(start, specs.length, true);
  let cursor = dataStart;
  specs.forEach((spec, index) => {
    const entry = start + 2 + index * 12;
    const data = encodeData(spec);
    view.setUint16(entry, spec.tag, true);
    view.setUint16(entry + 2, spec.type, true);
    view.setUint32(entry + 4, countOf(spec), true);
    if (data.length <= 4) {
      for (let i = 0; i < 4; i += 1) {
        view.setUint8(entry + 8 + i, data[i] ?? 0);
      }
    } else {
      view.setUint32(entry + 8, cursor, true);
      new Uint8Array(view.buffer, cursor, data.length).set(data);
      cursor += data.length + (data.length % 2);
    }
  });
  view.setUint32(start + 2 + specs.length * 12, 0, true);
  return cursor;
}

function buildTiff(ifd0Base: Spec[], exif: Spec[], gps: Spec[]): Uint8Array {
  const ifd0DataStart = 8 + tableSize(ifd0Base.length + 2);
  const exifStart = ifd0DataStart + dataSize(ifd0Base);
  const exifDataStart = exifStart + tableSize(exif.length);
  const gpsStart = exifDataStart + dataSize(exif);
  const gpsDataStart = gpsStart + tableSize(gps.length);
  const total = gpsDataStart + dataSize(gps);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0x4949, true);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);

  const ifd0 = [
    ...ifd0Base,
    { tag: 0x8769, type: 4, values: [exifStart] },
    { tag: 0x8825, type: 4, values: [gpsStart] },
  ];
  writeIfd(view, 8, ifd0, ifd0DataStart);
  writeIfd(view, exifStart, exif, exifDataStart);
  writeIfd(view, gpsStart, gps, gpsDataStart);
  return bytes;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  out[0] = 0xff;
  out[1] = marker;
  new DataView(out.buffer).setUint16(2, payload.length + 2);
  out.set(payload, 4);
  return out;
}

function iptcDataset(dataset: number, value: string): Uint8Array {
  const text = encoder.encode(value);
  const out = new Uint8Array(5 + text.length);
  out[0] = 0x1c;
  out[1] = 2;
  out[2] = dataset;
  out[3] = text.length >> 8;
  out[4] = text.length & 0xff;
  out.set(text, 5);
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(encoder.encode(type), 4);
  out.set(data, 8);
  return out;
}

function webpChunk(type: string, data: Uint8Array): Uint8Array {
  const padded = data.length + (data.length % 2);
  const out = new Uint8Array(8 + padded);
  const view = new DataView(out.buffer);
  out.set(encoder.encode(type), 0);
  view.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

const exifTiff = buildTiff(
  [
    { tag: 0x010f, type: 2, values: "ACME" },
    { tag: 0x0110, type: 2, values: "Phone X" },
    { tag: 0x0112, type: 3, values: [6] },
    { tag: 0x0131, type: 2, values: "PhotoApp 1.0" },
    { tag: 0x0132, type: 2, values: "2026:12:05 10:20:30" },
    { tag: 0x013b, type: 2, values: "A. Person" },
    { tag: 0x8298, type: 2, values: "Copyright 2026" },
  ],
  [
    { tag: 0x829a, type: 5, values: [1, 125] },
    { tag: 0x829d, type: 5, values: [18, 10] },
    { tag: 0x8827, type: 3, values: [64] },
    { tag: 0x9003, type: 2, values: "2026:12:05 10:15:00" },
    { tag: 0x920a, type: 5, values: [42, 10] },
    { tag: 0x9209, type: 3, values: [0] },
    { tag: 0x927c, type: 7, values: new Uint8Array([1, 2, 3, 4, 5, 6]) },
    { tag: 0x9286, type: 7, values: encoder.encode("ASCII\u0000\u0000\u0000hello metadata") },
    { tag: 0xa002, type: 4, values: [4032] },
    { tag: 0xa003, type: 4, values: [3024] },
    { tag: 0xa431, type: 2, values: "SN123456" },
  ],
  [
    { tag: 0x0001, type: 2, values: "N" },
    { tag: 0x0002, type: 5, values: [27, 1, 43, 1, 1234, 100] },
    { tag: 0x0003, type: 2, values: "E" },
    { tag: 0x0004, type: 5, values: [85, 1, 19, 1, 2664, 100] },
    { tag: 0x0005, type: 1, values: [0] },
    { tag: 0x0006, type: 5, values: [1400, 1] },
    { tag: 0x0007, type: 5, values: [3, 1, 4, 1, 5, 1] },
    { tag: 0x001d, type: 2, values: "2026:12:05" },
  ],
);

const xmp =
  '<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"><xmp:CreatorTool>XMP Editor</xmp:CreatorTool><photoshop:DateCreated>2026-12-04T18:00:00</photoshop:DateCreated><dc:creator><rdf:Seq><rdf:li>X. Author</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>';

function makeJpeg(): Uint8Array {
  const exifPayload = concat([encoder.encode("Exif\u0000\u0000"), exifTiff]);
  const xmpPayload = concat([encoder.encode("http://ns.adobe.com/xap/1.0/\u0000"), encoder.encode(xmp)]);
  const iptc = concat([
    encoder.encode("Photoshop 3.0\u0000"),
    iptcDataset(80, "IPTC Person"),
    iptcDataset(116, "IPTC Copyright"),
    iptcDataset(120, "IPTC caption"),
  ]);
  const icc = concat([encoder.encode("ICC_PROFILE\u0000"), new Uint8Array([1, 1, 0, 0, 0, 0])]);
  return concat([
    new Uint8Array([0xff, 0xd8]),
    segment(0xe1, exifPayload),
    segment(0xe1, xmpPayload),
    segment(0xed, iptc),
    segment(0xe2, icc),
    segment(0xfe, encoder.encode("A comment")),
    new Uint8Array([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]),
  ]);
}

function makePng(): Uint8Array {
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 640);
  new DataView(ihdr.buffer).setUint32(4, 480);
  const itxt = concat([
    encoder.encode("XML:com.adobe.xmp\u0000"),
    new Uint8Array([0, 0]),
    encoder.encode("\u0000\u0000"),
    encoder.encode(xmp),
  ]);
  const iccp = concat([encoder.encode("sRGB\u0000"), new Uint8Array([0, 1, 2, 3])]);
  return concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("eXIf", exifTiff),
    pngChunk("iTXt", itxt),
    pngChunk("tEXt", encoder.encode("Author\u0000PNG Person")),
    pngChunk("iCCP", iccp),
    pngChunk("IEND", new Uint8Array()),
  ]);
}

function makeWebp(): Uint8Array {
  const body = concat([
    encoder.encode("WEBP"),
    webpChunk("EXIF", exifTiff),
    webpChunk("XMP ", encoder.encode(xmp)),
  ]);
  const out = new Uint8Array(8 + body.length);
  out.set(encoder.encode("RIFF"), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

describe("photo metadata", () => {
  it("reads JPEG EXIF, GPS, XMP, IPTC, ICC and comments", () => {
    const metadata = parsePhotoMetadata(makeJpeg());
    expect(metadata.format).toBe("jpeg");
    expect(metadata.readable).toBe(true);
    expect(metadata.gps?.latitude).toBeCloseTo(27.7201, 3);
    expect(metadata.gps?.longitude).toBeCloseTo(85.3241, 3);
    expect(metadata.tags.find((tag) => tag.label === "Camera")?.value).toBe("ACME Phone X");
    expect(metadata.tags.find((tag) => tag.label === "Camera settings")?.value).toBe(
      "1/125 s · f/1.8 · ISO 64 · 4.2 mm · No flash",
    );
    expect(metadata.tags.find((tag) => tag.label === "Taken")?.value).toContain("10:15:00");
    expect(metadata.tags.find((tag) => tag.label === "GPS location")?.sensitive).toBe(true);
    expect(metadata.tags.find((tag) => tag.label === "Camera serial")?.value).toBe("SN123456");
    expect(metadata.tags.find((tag) => tag.label === "Comment")?.value).toBe("hello metadata");
    expect(metadata.tags.some((tag) => tag.label === "Artist" && tag.value === "X. Author")).toBe(
      true,
    );
    expect(metadata.blocks).toEqual(
      expect.arrayContaining([
        "EXIF",
        "GPS",
        "XMP",
        "IPTC",
        "ICC colour profile",
        "Comment",
        "Maker notes",
      ]),
    );
  });

  it("reads PNG eXIf, iTXt XMP, tEXt and iCCP chunks", () => {
    const metadata = parsePhotoMetadata(makePng());
    expect(metadata.format).toBe("png");
    expect(metadata.gps?.latitude).toBeCloseTo(27.7201, 3);
    expect(metadata.tags.find((tag) => tag.label === "Camera")?.value).toBe("ACME Phone X");
    expect(metadata.tags.find((tag) => tag.label === "Artist" && tag.value === "PNG Person")).toBeTruthy();
    expect(metadata.blocks).toEqual(expect.arrayContaining(["eXIf", "XMP", "ICC colour profile"]));
  });

  it("reads WebP EXIF and XMP chunks", () => {
    const metadata = parsePhotoMetadata(makeWebp());
    expect(metadata.format).toBe("webp");
    expect(metadata.gps?.longitude).toBeCloseTo(85.3241, 3);
    expect(metadata.tags.find((tag) => tag.label === "Software")?.value).toBe("PhotoApp 1.0");
    expect(metadata.blocks).toEqual(expect.arrayContaining(["EXIF", "XMP"]));
  });

  it("reports a clean JPEG without inventing tags", () => {
    const clean = concat([
      new Uint8Array([0xff, 0xd8]),
      segment(0xe0, encoder.encode("JFIF\u0000\u0001\u0001\u0000\u0000\u0001\u0000\u0001\u0000\u0000")),
      new Uint8Array([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]),
    ]);
    const metadata = parsePhotoMetadata(clean);
    expect(metadata.format).toBe("jpeg");
    expect(metadata.tags).toEqual([]);
    expect(metadata.gps).toBeNull();
    expect(metadata.blocks).toEqual([]);
  });

  it("does not throw on truncated or corrupt EXIF data", () => {
    const full = makeJpeg();
    expect(() => parsePhotoMetadata(full.subarray(0, 28))).not.toThrow();
    const corrupt = new Uint8Array(full);
    // APP1 payload starts after SOI, the marker/length and "Exif\0\0"; point
    // the first IFD far outside the buffer.
    new DataView(corrupt.buffer).setUint32(16, 0xfffffff0, true);
    const metadata = parsePhotoMetadata(corrupt);
    expect(metadata.format).toBe("jpeg");
    expect(metadata.tags.some((tag) => tag.label === "Camera")).toBe(false);
    expect(metadata.gps).toBeNull();
  });

  it("marks unknown containers as unreadable but does not throw", () => {
    const metadata = parsePhotoMetadata(encoder.encode("not an image"));
    expect(metadata.format).toBe("other");
    expect(metadata.readable).toBe(false);
    expect(metadata.tags).toEqual([]);
  });
});
