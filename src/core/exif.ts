/* Original photo-metadata reader for the cleaner tool.
 *
 * Parses the common containers without a third-party library:
 *  - JPEG APP1 EXIF/TIFF, XMP, APP13 IPTC, APP2 ICC and COM segments
 *  - PNG eXIf, iTXt/tEXt text chunks and iCCP profiles
 *  - WebP EXIF, XMP and ICC chunks
 *
 * Only the fields a person can recognise are surfaced (camera, dates, GPS,
 * software, rights, serial numbers). The cleaner itself re-encodes the decoded
 * photo through a canvas, which drops every embedded segment regardless of
 * whether this reader understands it.
 */

export type MetadataKind =
  | "location"
  | "camera"
  | "date"
  | "software"
  | "rights"
  | "technical";

export interface MetadataTag {
  label: string;
  value: string;
  kind: MetadataKind;
  /** GPS is highlighted by the UI. */
  sensitive?: boolean;
}

export interface GpsPoint {
  latitude: number;
  longitude: number;
}

export type PhotoFormat = "jpeg" | "png" | "webp" | "other";

export interface PhotoMetadata {
  format: PhotoFormat;
  /** False when the container is recognised but its metadata layout is not. */
  readable: boolean;
  tags: MetadataTag[];
  gps: GpsPoint | null;
  /** Human-readable list of embedded blocks (EXIF, XMP, IPTC, ICC, …). */
  blocks: string[];
}

const KIND_ORDER: MetadataKind[] = [
  "location",
  "camera",
  "date",
  "software",
  "rights",
  "technical",
];

const decoder = new TextDecoder("utf-8", { fatal: false });

const TYPE_SIZE: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

interface Entry {
  tag: number;
  type: number;
  count: number;
  /** Offset of the 12-byte entry, relative to the TIFF header. */
  position: number;
  /** Data offset, relative to the TIFF header. */
  valueOffset: number;
}

interface TiffResult {
  tags: MetadataTag[];
  gps: GpsPoint | null;
  blocks: string[];
}

function text(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return decoder.decode(bytes.subarray(0, end < 0 ? bytes.length : end));
}

function sanitize(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function formatDate(value: string): string {
  const cleaned = sanitize(value);
  return cleaned.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3");
}

function formatNumber(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "";
  return Number(value.toFixed(digits)).toString();
}

function formatExposure(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value >= 1) return `${formatNumber(value, 2)} s`;
  return `1/${Math.round(1 / value)} s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTiff(buffer: ArrayBufferLike, offset: number, length: number): TiffResult {
  const empty: TiffResult = { tags: [], gps: null, blocks: [] };
  const view = new DataView(buffer);
  const end = Math.min(buffer.byteLength, offset + length);
  if (length < 8 || offset < 0 || offset + 8 > end) return empty;

  const order = view.getUint16(offset);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return empty;
  if (view.getUint16(offset + 2, little) !== 42) return empty;

  const readU16 = (rel: number): number | null => {
    const abs = offset + rel;
    if (rel < 0 || abs + 2 > end) return null;
    return view.getUint16(abs, little);
  };
  const readU32 = (rel: number): number | null => {
    const abs = offset + rel;
    if (rel < 0 || abs + 4 > end) return null;
    return view.getUint32(abs, little);
  };
  const readS32 = (rel: number): number | null => {
    const abs = offset + rel;
    if (rel < 0 || abs + 4 > end) return null;
    return view.getInt32(abs, little);
  };
  const bytesAt = (rel: number, count: number): Uint8Array | null => {
    const abs = offset + rel;
    if (rel < 0 || count < 0 || abs + count > end) return null;
    return new Uint8Array(buffer, abs, count);
  };

  const ifd0 = readU32(4);
  if (ifd0 === null) return empty;

  function readIfd(start: number): Entry[] {
    const count = readU16(start);
    if (count === null || count > 512) return [];
    const entries: Entry[] = [];
    for (let index = 0; index < count; index += 1) {
      const position = start + 2 + index * 12;
      const tag = readU16(position);
      const type = readU16(position + 2);
      const itemCount = readU32(position + 4);
      if (tag === null || type === null || itemCount === null) break;
      const unit = TYPE_SIZE[type] ?? 1;
      const total = unit * itemCount;
      if (total > end - offset || itemCount > 100_000) break;
      const valueOffset = total <= 4 ? position + 8 : readU32(position + 8);
      if (valueOffset === null) break;
      entries.push({ tag, type, count: itemCount, position, valueOffset });
    }
    return entries;
  }

  function valueBytes(entry: Entry): Uint8Array | null {
    const total = (TYPE_SIZE[entry.type] ?? 1) * entry.count;
    const start = total <= 4 ? entry.position + 8 : entry.valueOffset;
    return bytesAt(start, total);
  }

  function asciiValue(entry: Entry | undefined): string {
    if (!entry || entry.type !== 2) return "";
    const bytes = valueBytes(entry);
    return bytes ? sanitize(text(bytes)) : "";
  }

  function numbers(entry: Entry | undefined): number[] {
    if (!entry) return [];
    const out: number[] = [];
    const total = (TYPE_SIZE[entry.type] ?? 1) * entry.count;
    const start = total <= 4 ? entry.position + 8 : entry.valueOffset;
    for (let index = 0; index < entry.count; index += 1) {
      if (entry.type === 1 || entry.type === 7) {
        const rel = start + index;
        const abs = offset + rel;
        if (abs >= end) break;
        out.push(view.getUint8(abs));
      } else if (entry.type === 3) {
        const value = readU16(start + index * 2);
        if (value === null) break;
        out.push(value);
      } else if (entry.type === 4) {
        const value = readU32(start + index * 4);
        if (value === null) break;
        out.push(value);
      } else if (entry.type === 9) {
        const value = readS32(start + index * 4);
        if (value === null) break;
        out.push(value);
      } else if (entry.type === 5 || entry.type === 10) {
        const numerator =
          entry.type === 5 ? readU32(start + index * 8) : readS32(start + index * 8);
        const denominator =
          entry.type === 5 ? readU32(start + index * 8 + 4) : readS32(start + index * 8 + 4);
        if (numerator === null || denominator === null || denominator === 0) break;
        out.push(numerator / denominator);
      } else {
        break;
      }
    }
    return out;
  }

  function firstNumber(entry: Entry | undefined): number | null {
    const values = numbers(entry);
    return values.length ? values[0] : null;
  }

  function byTag(entries: Entry[]): Map<number, Entry> {
    return new Map(entries.map((entry) => [entry.tag, entry]));
  }

  const ifd0Entries = readIfd(ifd0);
  const ifd0Tags = byTag(ifd0Entries);
  const exifPointer = firstNumber(ifd0Tags.get(0x8769));
  const exifTags = byTag(exifPointer === null ? [] : readIfd(exifPointer));
  const gpsPointer = firstNumber(ifd0Tags.get(0x8825));
  const gpsTags = byTag(gpsPointer === null ? [] : readIfd(gpsPointer));

  const cameraTags: MetadataTag[] = [];
  const dateTags: MetadataTag[] = [];
  const locationTags: MetadataTag[] = [];
  const softwareTags: MetadataTag[] = [];
  const rightsTags: MetadataTag[] = [];
  const technicalTags: MetadataTag[] = [];
  const blocks: string[] = [];
  const seen = new Set<string>();

  const add = (
    list: MetadataTag[],
    label: string,
    value: string,
    kind: MetadataKind,
    sensitive = false,
  ): void => {
    const clean = sanitize(value);
    if (!clean) return;
    const key = `${label}\u0000${clean}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ label, value: clean, kind, sensitive });
  };

  const make = asciiValue(ifd0Tags.get(0x010f));
  const model = asciiValue(ifd0Tags.get(0x0110));
  if (make || model) {
    const camera =
      make && model && !model.toLowerCase().startsWith(make.toLowerCase())
        ? `${make} ${model}`
        : model || make;
    add(cameraTags, "Camera", camera, "camera");
  }

  const lensMake = asciiValue(exifTags.get(0xa433));
  const lensModel = asciiValue(exifTags.get(0xa434));
  if (lensMake || lensModel) {
    const lens =
      lensMake && lensModel && !lensModel.toLowerCase().startsWith(lensMake.toLowerCase())
        ? `${lensMake} ${lensModel}`
        : lensModel || lensMake;
    add(cameraTags, "Lens", lens, "camera");
  }

  const taken = asciiValue(exifTags.get(0x9003)) || asciiValue(exifTags.get(0x9004));
  if (taken) add(dateTags, "Taken", formatDate(taken), "date");
  const modified = asciiValue(ifd0Tags.get(0x0132));
  if (modified && modified !== taken) add(dateTags, "Modified", formatDate(modified), "date");

  const orientation = firstNumber(ifd0Tags.get(0x0112));
  const orientationNames: Record<number, string> = {
    1: "Normal",
    2: "Mirrored",
    3: "Rotated 180°",
    4: "Mirrored vertically",
    5: "Mirrored and rotated 90°",
    6: "Rotated 90° clockwise",
    7: "Mirrored and rotated 90° counter-clockwise",
    8: "Rotated 90° counter-clockwise",
  };
  if (orientation && orientationNames[orientation]) {
    add(technicalTags, "Orientation", orientationNames[orientation], "technical");
  }

  const cameraSettings: string[] = [];
  const exposure = firstNumber(exifTags.get(0x829a));
  if (exposure !== null) cameraSettings.push(formatExposure(exposure));
  const fNumber = firstNumber(exifTags.get(0x829d));
  if (fNumber !== null) cameraSettings.push(`f/${formatNumber(fNumber)}`);
  const iso = firstNumber(exifTags.get(0x8827));
  if (iso !== null) cameraSettings.push(`ISO ${formatNumber(iso, 0)}`);
  const focal = firstNumber(exifTags.get(0x920a));
  if (focal !== null) cameraSettings.push(`${formatNumber(focal)} mm`);
  const flash = firstNumber(exifTags.get(0x9209));
  if (flash !== null) cameraSettings.push(flash & 1 ? "Flash fired" : "No flash");
  if (cameraSettings.length) {
    add(cameraTags, "Camera settings", cameraSettings.join(" · "), "camera");
  }

  const width = firstNumber(exifTags.get(0xa002)) ?? firstNumber(ifd0Tags.get(0x0100));
  const height = firstNumber(exifTags.get(0xa003)) ?? firstNumber(ifd0Tags.get(0x0101));
  if (width && height) add(technicalTags, "Pixel size", `${width} × ${height} px`, "technical");

  const software = asciiValue(ifd0Tags.get(0x0131));
  if (software) add(softwareTags, "Software", software, "software");

  const artist = asciiValue(ifd0Tags.get(0x013b));
  if (artist) add(rightsTags, "Artist", artist, "rights");
  const copyright = asciiValue(ifd0Tags.get(0x8298));
  if (copyright) add(rightsTags, "Copyright", copyright, "rights");

  const description = asciiValue(ifd0Tags.get(0x010e));
  if (description) add(technicalTags, "Description", description, "technical");

  const owner = asciiValue(exifTags.get(0xa430));
  if (owner) add(technicalTags, "Camera owner", owner, "technical");
  const serial = asciiValue(exifTags.get(0xa431));
  if (serial) add(technicalTags, "Camera serial", serial, "technical");
  const lensSerial = asciiValue(exifTags.get(0xa435));
  if (lensSerial) add(technicalTags, "Lens serial", lensSerial, "technical");

  const commentEntry = exifTags.get(0x9286) ?? ifd0Tags.get(0x9286);
  if (commentEntry) {
    const commentBytes = valueBytes(commentEntry);
    if (commentBytes) {
      let comment = commentBytes;
      const prefix = decoder.decode(comment.subarray(0, 8));
      if (prefix.startsWith("ASCII")) comment = comment.subarray(8);
      add(technicalTags, "Comment", text(comment), "technical");
    }
  }

  if (exifTags.has(0x927c)) blocks.push("Maker notes");

  function gpsDegrees(entry: Entry | undefined): number | null {
    const values = numbers(entry);
    if (values.length < 2) return null;
    const degrees = values[0] ?? 0;
    const minutes = values[1] ?? 0;
    const seconds = values[2] ?? 0;
    return degrees + minutes / 60 + seconds / 3600;
  }

  let latitude: number | null = null;
  let longitude: number | null = null;
  const lat = gpsDegrees(gpsTags.get(0x0002));
  const lon = gpsDegrees(gpsTags.get(0x0004));
  const latRef = asciiValue(gpsTags.get(0x0001)).toUpperCase();
  const lonRef = asciiValue(gpsTags.get(0x0003)).toUpperCase();
  if (lat !== null) latitude = latRef === "S" ? -lat : lat;
  if (lon !== null) longitude = lonRef === "W" ? -lon : lon;

  if (latitude !== null && longitude !== null) {
    const latHemisphere = latitude >= 0 ? "N" : "S";
    const lonHemisphere = longitude >= 0 ? "E" : "W";
    add(
      locationTags,
      "GPS location",
      `${Math.abs(latitude).toFixed(5)}° ${latHemisphere}, ${Math.abs(longitude).toFixed(5)}° ${lonHemisphere}`,
      "location",
      true,
    );
  }

  const altitude = firstNumber(gpsTags.get(0x0006));
  if (altitude !== null) {
    const below = firstNumber(gpsTags.get(0x0005)) === 1;
    add(
      locationTags,
      "Altitude",
      `${formatNumber(below ? -altitude : altitude)} m`,
      "location",
      true,
    );
  }

  const gpsDate = asciiValue(gpsTags.get(0x001d));
  const gpsTime = numbers(gpsTags.get(0x0007));
  if (gpsDate || gpsTime.length >= 3) {
    const time = gpsTime.length >= 3
      ? gpsTime
          .slice(0, 3)
          .map((part) => String(Math.round(part)).padStart(2, "0"))
          .join(":")
      : "";
    add(
      locationTags,
      "GPS time",
      [formatDate(gpsDate), time && `${time} UTC`].filter(Boolean).join(" "),
      "location",
      true,
    );
  }

  if (gpsTags.size) blocks.push("GPS");

  return {
    tags: [
      ...locationTags,
      ...cameraTags,
      ...dateTags,
      ...softwareTags,
      ...rightsTags,
      ...technicalTags,
    ],
    gps:
      latitude !== null && longitude !== null
        ? { latitude, longitude }
        : null,
    blocks,
  };
}

/* --------------------------------------------------------------------- XMP */

function decodeXml(value: string): string {
  return sanitize(
    value
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
        String.fromCodePoint(parseInt(hex, 16)),
      )
      .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec))),
  );
}

function xmpTag(xml: string, pattern: RegExp): string {
  const match = xml.match(pattern);
  return match ? decodeXml(match[1]) : "";
}

function parseXmp(xml: string): MetadataTag[] {
  const tags: MetadataTag[] = [];
  const push = (label: string, value: string, kind: MetadataKind): void => {
    const clean = sanitize(value);
    if (clean) tags.push({ label, value: clean, kind });
  };
  push(
    "Software",
    xmpTag(xml, /<xmp:CreatorTool[^>]*>([\s\S]*?)<\/xmp:CreatorTool>/i),
    "software",
  );
  push(
    "Artist",
    xmpTag(xml, /<dc:creator[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    "rights",
  );
  push(
    "Copyright",
    xmpTag(xml, /<dc:rights[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    "rights",
  );
  push(
    "Created",
    xmpTag(xml, /<photoshop:DateCreated[^>]*>([\s\S]*?)<\/photoshop:DateCreated>/i),
    "date",
  );
  push(
    "Description",
    xmpTag(xml, /<dc:description[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i),
    "technical",
  );
  return tags;
}

/* -------------------------------------------------------------------- IPTC */

function parseIptc(bytes: Uint8Array): MetadataTag[] {
  const tags: MetadataTag[] = [];
  const push = (label: string, value: string, kind: MetadataKind): void => {
    const clean = sanitize(value);
    if (clean) tags.push({ label, value: clean, kind });
  };
  let offset = 0;
  while (offset + 5 <= bytes.length) {
    if (bytes[offset] !== 0x1c) {
      offset += 1;
      continue;
    }
    const record = bytes[offset + 1];
    const dataset = bytes[offset + 2];
    const length = (bytes[offset + 3] << 8) | bytes[offset + 4];
    if (offset + 5 + length > bytes.length) break;
    const value = decoder.decode(bytes.subarray(offset + 5, offset + 5 + length));
    if (record === 1 && dataset === 90) push("City", value, "location");
    else if (record === 1 && dataset === 101) push("Country", value, "location");
    else if (record === 2 && dataset === 5) push("Title", value, "technical");
    else if (record === 2 && dataset === 25) push("Keywords", value, "technical");
    else if (record === 2 && dataset === 80) push("Artist", value, "rights");
    else if (record === 2 && dataset === 116) push("Copyright", value, "rights");
    else if (record === 2 && dataset === 120) push("Description", value, "technical");
    offset += 5 + length;
  }
  return tags;
}

/* -------------------------------------------------------------------- JPEG */

interface ContainerResult {
  tiff: TiffResult;
  tags: MetadataTag[];
  blocks: string[];
  readable: boolean;
}

function emptyContainer(): ContainerResult {
  return {
    tiff: { tags: [], gps: null, blocks: [] },
    tags: [],
    blocks: [],
    readable: true,
  };
}

function parseJpeg(view: DataView): ContainerResult {
  const result = emptyContainer();
  const length = view.byteLength;
  let offset = 2;
  let foundExif = false;
  let xmp = "";
  let iptc: MetadataTag[] = [];
  let icc = false;
  let comment = "";

  while (offset + 4 <= length) {
    if (view.getUint8(offset) !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = view.getUint8(offset + 1);
    while (marker === 0xff) {
      offset += 1;
      if (offset + 1 >= length) return result;
      marker = view.getUint8(offset + 1);
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (marker === 0xda) break;
    if (offset + 4 > length) break;
    const size = view.getUint16(offset + 2);
    if (size < 2 || offset + 2 + size > length) break;
    const start = offset + 4;
    const end = offset + 2 + size;
    const payload = new Uint8Array(view.buffer, view.byteOffset + start, end - start);

    if (marker === 0xe1) {
      const head = decoder.decode(payload.subarray(0, 32));
      if (head.startsWith("Exif\u0000\u0000")) {
        result.tiff = parseTiff(view.buffer, view.byteOffset + start + 6, end - start - 6);
        foundExif = true;
      } else if (head.startsWith("http://ns.adobe.com/xap/1.0/")) {
        const prefix = "http://ns.adobe.com/xap/1.0/\u0000";
        const full = decoder.decode(payload);
        xmp = full.startsWith(prefix) ? full.slice(prefix.length) : full.slice(full.indexOf("\u0000") + 1);
      }
    } else if (marker === 0xed) {
      const head = decoder.decode(payload.subarray(0, 24));
      if (head.startsWith("Photoshop 3.0")) {
        iptc = parseIptc(payload);
        if (iptc.length) result.blocks.push("IPTC");
      }
    } else if (marker === 0xe2) {
      const head = decoder.decode(payload.subarray(0, 16));
      if (head.startsWith("ICC_PROFILE")) icc = true;
    } else if (marker === 0xfe) {
      comment = text(payload);
    }

    offset = end;
  }

  const tags: MetadataTag[] = [...result.tiff.tags];
  const seen = new Set(tags.map((tag) => `${tag.label}\u0000${tag.value}`));
  const push = (tag: MetadataTag): void => {
    const key = `${tag.label}\u0000${tag.value}`;
    if (seen.has(key)) return;
    seen.add(key);
    tags.push(tag);
  };
  for (const tag of parseXmp(xmp)) push(tag);
  for (const tag of iptc) push(tag);
  if (comment) push({ label: "Comment", value: comment, kind: "technical" });

  result.blocks = [...result.tiff.blocks, ...result.blocks];
  if (foundExif) result.blocks.push("EXIF");
  if (xmp) result.blocks.push("XMP");
  if (icc) result.blocks.push("ICC colour profile");
  if (comment) result.blocks.push("Comment");
  result.tags = tags;
  return result;
}

/* --------------------------------------------------------------------- PNG */

function parsePng(view: DataView): ContainerResult {
  const result = emptyContainer();
  const length = view.byteLength;
  let offset = 8;
  let xmp = "";
  let icc = false;
  const textTags: MetadataTag[] = [];
  const seenText = new Set<string>();

  const addText = (key: string, value: string): void => {
    const clean = sanitize(value);
    if (!clean) return;
    const normalized = key.toLowerCase();
    let label = "";
    let kind: MetadataKind = "technical";
    if (["author", "artist"].includes(normalized)) {
      label = "Artist";
      kind = "rights";
    } else if (normalized === "copyright") {
      label = "Copyright";
      kind = "rights";
    } else if (["description", "image description"].includes(normalized)) {
      label = "Description";
    } else if (normalized === "comment") {
      label = "Comment";
    } else if (normalized === "software") {
      label = "Software";
      kind = "software";
    } else if (["creation time", "date"].includes(normalized)) {
      label = "Created";
      kind = "date";
    } else if (normalized === "title") {
      label = "Title";
    } else {
      return;
    }
    const keyText = `${label}\u0000${clean}`;
    if (seenText.has(keyText)) return;
    seenText.add(keyText);
    textTags.push({ label, value: clean, kind });
  };

  while (offset + 12 <= length) {
    const size = view.getUint32(offset);
    const type = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
    if (offset + 12 + size > length) break;
    const dataStart = offset + 8;
    const data = new Uint8Array(view.buffer, view.byteOffset + dataStart, size);

    if (type === "eXIf") {
      const prefix = decoder.decode(data.subarray(0, 6));
      const base = prefix.startsWith("Exif") ? 6 : 0;
      result.tiff = parseTiff(
        view.buffer,
        view.byteOffset + dataStart + base,
        size - base,
      );
    } else if (type === "iTXt") {
      const zero = data.indexOf(0);
      if (zero > 0) {
        const key = decoder.decode(data.subarray(0, zero));
        const compressed = data[zero + 1] === 1;
        let cursor = zero + 2;
        if (!compressed) {
          cursor += 1; // compression method
          const languageEnd = data.indexOf(0, cursor);
          cursor = languageEnd < 0 ? data.length : languageEnd + 1;
          const translatedEnd = data.indexOf(0, cursor);
          cursor = translatedEnd < 0 ? data.length : translatedEnd + 1;
          const value = decoder.decode(data.subarray(cursor));
          if (key === "XML:com.adobe.xmp") xmp = value;
          else addText(key, value);
        }
      }
    } else if (type === "tEXt") {
      const zero = data.indexOf(0);
      if (zero > 0) {
        addText(
          decoder.decode(data.subarray(0, zero)),
          decoder.decode(data.subarray(zero + 1)),
        );
      }
    } else if (type === "iCCP") {
      icc = true;
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + size;
  }

  const tags: MetadataTag[] = [...result.tiff.tags];
  const seen = new Set(tags.map((tag) => `${tag.label}\u0000${tag.value}`));
  for (const tag of parseXmp(xmp)) {
    const key = `${tag.label}\u0000${tag.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  for (const tag of textTags) {
    const key = `${tag.label}\u0000${tag.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  result.blocks = [...result.tiff.blocks];
  if (result.tiff.tags.length || result.tiff.gps) result.blocks.push("eXIf");
  if (xmp) result.blocks.push("XMP");
  if (icc) result.blocks.push("ICC colour profile");
  result.tags = tags;
  return result;
}

/* -------------------------------------------------------------------- WebP */

function parseWebp(view: DataView): ContainerResult {
  const result = emptyContainer();
  const length = view.byteLength;
  let offset = 12;
  let xmp = "";
  let icc = false;

  while (offset + 8 <= length) {
    const type = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + offset, 4));
    const size = view.getUint32(offset + 4, true);
    if (offset + 8 + size > length) break;
    const dataStart = offset + 8;
    if (type === "EXIF") {
      const data = new Uint8Array(view.buffer, view.byteOffset + dataStart, size);
      const prefix = decoder.decode(data.subarray(0, 6));
      const base = prefix.startsWith("Exif") ? 6 : 0;
      result.tiff = parseTiff(view.buffer, view.byteOffset + dataStart + base, size - base);
    } else if (type === "XMP ") {
      xmp = decoder.decode(new Uint8Array(view.buffer, view.byteOffset + dataStart, size));
    } else if (type === "ICCP") {
      icc = true;
    }
    offset += 8 + size + (size % 2);
  }

  const tags: MetadataTag[] = [...result.tiff.tags];
  const seen = new Set(tags.map((tag) => `${tag.label}\u0000${tag.value}`));
  for (const tag of parseXmp(xmp)) {
    const key = `${tag.label}\u0000${tag.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  result.blocks = [...result.tiff.blocks];
  if (result.tiff.tags.length || result.tiff.gps) result.blocks.push("EXIF");
  if (xmp) result.blocks.push("XMP");
  if (icc) result.blocks.push("ICC colour profile");
  result.tags = tags;
  return result;
}

/* ------------------------------------------------------------------ public */

function sniff(bytes: Uint8Array): PhotoFormat {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  return "other";
}

export function parsePhotoMetadata(data: ArrayBuffer | Uint8Array): PhotoMetadata {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const format = sniff(bytes);
  if (format === "other") {
    return {
      format,
      readable: false,
      tags: [],
      gps: null,
      blocks: [],
    };
  }

  const buffer =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const view = new DataView(buffer as ArrayBuffer);
  const result =
    format === "jpeg"
      ? parseJpeg(view)
      : format === "png"
        ? parsePng(view)
        : parseWebp(view);

  const tags = result.tags
    .filter((tag) => tag.value)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  return {
    format,
    readable: result.readable,
    tags,
    gps: result.tiff.gps,
    blocks: [...new Set(result.blocks)],
  };
}

/** Human-readable size used by the tool summary as well as tests. */
export function describeBytes(bytes: number): string {
  return formatBytes(bytes);
}
