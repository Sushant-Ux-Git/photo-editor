/* A small, dependency-free GIF89a encoder.
 *
 * The compare export needs an animated GIF fallback when MediaRecorder is not
 * available. Frames are quantised to a fixed 256-colour palette (a 6×6×6 RGB
 * cube plus 40 grays) with a 4×4 ordered dither, then compressed with the
 * standard GIF LZW variant. No third-party encoder is bundled.
 */

export interface RgbaFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface GifOptions {
  /** Delay per frame in hundredths of a second. */
  delayCs?: number;
  /** 0 loops forever. */
  loop?: number;
  /** Ordered dithering improves gradients at the cost of a little noise. */
  dither?: boolean;
}

const CUBE_LEVELS = [0, 51, 102, 153, 204, 255];
const GRAY_COUNT = 40;
const GRAY_START = 216;
const PALETTE = buildPalette();

// Bayer 4×4 threshold matrix, mapped to roughly ±14 levels.
const DITHER = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

function buildPalette(): Uint8Array {
  const palette = new Uint8Array(256 * 3);
  let offset = 0;
  for (const r of CUBE_LEVELS) {
    for (const g of CUBE_LEVELS) {
      for (const b of CUBE_LEVELS) {
        palette[offset++] = r;
        palette[offset++] = g;
        palette[offset++] = b;
      }
    }
  }
  for (let i = 0; i < GRAY_COUNT; i += 1) {
    const value = Math.round(((i + 0.5) * 255) / GRAY_COUNT);
    palette[offset++] = value;
    palette[offset++] = value;
    palette[offset++] = value;
  }
  return palette;
}

function quantizeFrame(frame: RgbaFrame, dither: boolean): Uint8Array {
  const { width, height, data } = frame;
  const indices = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const source = pixel * 4;
      let r = data[source];
      let g = data[source + 1];
      let b = data[source + 2];

      if (dither) {
        const offset = (DITHER[(y & 3) * 4 + (x & 3)] / 15 - 0.5) * 28;
        r = clampByte(r + offset);
        g = clampByte(g + offset);
        b = clampByte(b + offset);
      }

      const ri = Math.round(r / 51);
      const gi = Math.round(g / 51);
      const bi = Math.round(b / 51);
      const cubeIndex = ri * 36 + gi * 6 + bi;
      const cubeR = ri * 51;
      const cubeG = gi * 51;
      const cubeB = bi * 51;
      const cubeDistance =
        (r - cubeR) ** 2 + (g - cubeG) ** 2 + (b - cubeB) ** 2;

      const grayValue = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const grayIndex = clamp(
        Math.round((grayValue / 255) * GRAY_COUNT - 0.5),
        0,
        GRAY_COUNT - 1,
      );
      const gray = Math.round(((grayIndex + 0.5) * 255) / GRAY_COUNT);
      const grayDistance = (r - gray) ** 2 + (g - gray) ** 2 + (b - gray) ** 2;

      indices[pixel] = grayDistance < cubeDistance ? GRAY_START + grayIndex : cubeIndex;
    }
  }
  return indices;
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

class ByteWriter {
  private data = new Uint8Array(1024);
  private length = 0;

  push(byte: number): void {
    if (this.length === this.data.length) {
      const next = new Uint8Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length] = byte & 0xff;
    this.length += 1;
  }

  pushBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i += 1) this.push(bytes[i]);
  }

  pushU16(value: number): void {
    this.push(value & 0xff);
    this.push((value >> 8) & 0xff);
  }

  pushString(text: string): void {
    for (let i = 0; i < text.length; i += 1) this.push(text.charCodeAt(i));
  }

  toUint8Array(): Uint8Array {
    return this.data.slice(0, this.length);
  }
}

class BitWriter {
  private buffer = 0;
  private bits = 0;

  constructor(private readonly out: ByteWriter) {}

  write(code: number, size: number): void {
    this.buffer |= code << this.bits;
    this.bits += size;
    while (this.bits >= 8) {
      this.out.push(this.buffer & 0xff);
      this.buffer >>= 8;
      this.bits -= 8;
    }
  }

  flush(): void {
    if (this.bits === 0) return;
    this.out.push(this.buffer & 0xff);
    this.buffer = 0;
    this.bits = 0;
  }
}

/** Standard GIF LZW with a 9-bit clear code and 8-bit symbol size. */
function lzwEncode(indices: Uint8Array): Uint8Array {
  const out = new ByteWriter();
  const bits = new BitWriter(out);
  const dictionary = new Map<number, number>();
  let codeSize = 9;
  let nextCode = 258;

  const emit = (code: number): void => bits.write(code, codeSize);
  emit(256);

  if (indices.length === 0) {
    emit(257);
    bits.flush();
    return out.toUint8Array();
  }

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const symbol = indices[i];
    const key = (prefix << 8) | symbol;
    const existing = dictionary.get(key);
    if (existing !== undefined) {
      prefix = existing;
      continue;
    }

    emit(prefix);
    if (nextCode < 4096) {
      dictionary.set(key, nextCode);
      nextCode += 1;
      // The decoder adds an entry one code later than the encoder, so switch
      // widths after the entry that fills the current width has been consumed.
      if (nextCode === (1 << codeSize) + 1 && codeSize < 12) codeSize += 1;
    } else {
      emit(256);
      dictionary.clear();
      nextCode = 258;
      codeSize = 9;
    }
    prefix = symbol;
  }

  emit(prefix);
  emit(257);
  bits.flush();
  return out.toUint8Array();
}

/**
 * Encodes equal-sized RGBA frames into an animated GIF. Frames are stored as
 * full images; no transparency or inter-frame optimisation is used.
 */
export function encodeGif(frames: RgbaFrame[], options: GifOptions = {}): Uint8Array {
  if (frames.length === 0) throw new Error("encodeGif needs at least one frame");
  const width = frames[0].width;
  const height = frames[0].height;
  if (width <= 0 || height <= 0) throw new Error("GIF frames need a positive size");

  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height) {
      throw new Error("All GIF frames must have the same size");
    }
    if (frame.data.length !== width * height * 4) {
      throw new Error("GIF frame data does not match its size");
    }
  }

  const delay = clamp(Math.round(options.delayCs ?? 10), 2, 65535);
  const loop = clamp(Math.round(options.loop ?? 0), 0, 65535);
  const dither = options.dither ?? true;

  const out = new ByteWriter();
  out.pushString("GIF89a");
  out.pushU16(width);
  out.pushU16(height);
  // Global colour table, 8-bit colour resolution, 256 entries.
  out.push(0xf7);
  out.push(0);
  out.push(0);
  out.pushBytes(PALETTE);

  // Netscape application extension: loop forever (or the requested count).
  out.push(0x21);
  out.push(0xff);
  out.push(0x0b);
  out.pushString("NETSCAPE2.0");
  out.push(0x03);
  out.push(0x01);
  out.pushU16(loop);
  out.push(0);

  for (const frame of frames) {
    const indices = quantizeFrame(frame, dither);

    // Graphic control extension: disposal 1 (leave in place), delay, no transparency.
    out.push(0x21);
    out.push(0xf9);
    out.push(0x04);
    out.push(0x04);
    out.pushU16(delay);
    out.push(0);
    out.push(0);

    // Image descriptor: full frame, global colour table, no interlace.
    out.push(0x2c);
    out.pushU16(0);
    out.pushU16(0);
    out.pushU16(width);
    out.pushU16(height);
    out.push(0);

    out.push(8);
    const compressed = lzwEncode(indices);
    for (let offset = 0; offset < compressed.length; offset += 255) {
      const chunk = compressed.subarray(offset, offset + 255);
      out.push(chunk.length);
      out.pushBytes(chunk);
    }
    out.push(0);
  }

  out.push(0x3b);
  return out.toUint8Array();
}
