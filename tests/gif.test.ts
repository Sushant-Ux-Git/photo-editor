import { describe, expect, it } from "vitest";
import { encodeGif, type RgbaFrame } from "../src/core/gif";

interface ParsedFrame {
  indices: number[];
  delay: number;
}

interface ParsedGif {
  width: number;
  height: number;
  palette: Uint8Array;
  frames: ParsedFrame[];
  loop: number | null;
}

function makeFrame(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function parseGif(bytes: Uint8Array): ParsedGif {
  let offset = 0;
  const readByte = (): number => {
    if (offset >= bytes.length) throw new Error("Unexpected end of GIF");
    return bytes[offset++];
  };
  const readU16 = (): number => {
    const low = readByte();
    const high = readByte();
    return low | (high << 8);
  };
  const readString = (length: number): string => {
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(readByte());
    return text;
  };
  const readSubBlocks = (): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const size = readByte();
      if (size === 0) break;
      const chunk = bytes.slice(offset, offset + size);
      offset += size;
      chunks.push(chunk);
      total += size;
    }
    const output = new Uint8Array(total);
    let position = 0;
    for (const chunk of chunks) {
      output.set(chunk, position);
      position += chunk.length;
    }
    return output;
  };

  expect(readString(6)).toBe("GIF89a");
  const width = readU16();
  const height = readU16();
  const packed = readByte();
  readByte(); // background index
  readByte(); // aspect ratio
  const tableSize = 2 ** ((packed & 7) + 1);
  const palette = bytes.slice(offset, offset + tableSize * 3);
  offset += tableSize * 3;

  let loop: number | null = null;
  let delay = 0;
  const frames: ParsedFrame[] = [];

  while (offset < bytes.length) {
    const marker = readByte();
    if (marker === 0x3b) break;

    if (marker === 0x21) {
      const label = readByte();
      if (label === 0xf9) {
        const blockSize = readByte();
        expect(blockSize).toBe(4);
        readByte(); // packed: disposal and transparency flags
        delay = readU16();
        readByte(); // transparent index
        expect(readByte()).toBe(0);
      } else if (label === 0xff) {
        const blockSize = readByte();
        const app = readString(blockSize);
        const data = readSubBlocks();
        if (app === "NETSCAPE2.0" && data.length >= 3) loop = data[1] | (data[2] << 8);
      } else {
        const blockSize = readByte();
        offset += blockSize;
        readSubBlocks();
      }
      continue;
    }
    if (marker === 0x2c) {
      readU16(); // left
      readU16(); // top
      const frameWidth = readU16();
      const frameHeight = readU16();
      const framePacked = readByte();
      expect(frameWidth).toBe(width);
      expect(frameHeight).toBe(height);
      expect(framePacked & 0x80).toBe(0);
      const minCodeSize = readByte();
      const compressed = readSubBlocks();
      frames.push({ indices: decodeLzw(compressed, minCodeSize), delay });
      delay = 0;
      continue;
    }

    throw new Error(`Unexpected GIF marker 0x${marker.toString(16)}`);
  }

  return { width, height, palette, frames, loop };
}

function decodeLzw(data: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let dictionary: number[][] = [];
  let next = end + 1;
  let codeSize = minCodeSize + 1;
  let bit = 0;
  let previous: number[] | null = null;
  const output: number[] = [];

  const reset = (): void => {
    dictionary = [];
    for (let i = 0; i < clear; i += 1) dictionary[i] = [i];
    dictionary[clear] = [];
    dictionary[end] = [];
    next = end + 1;
    codeSize = minCodeSize + 1;
  };
  const readCode = (): number => {
    let code = 0;
    for (let i = 0; i < codeSize; i += 1) {
      if (bit >= data.length * 8) throw new Error("LZW stream ended early");
      const byte = data[bit >> 3];
      code |= ((byte >> (bit & 7)) & 1) << i;
      bit += 1;
    }
    return code;
  };

  reset();
  for (;;) {
    const code = readCode();
    if (code === clear) {
      reset();
      previous = null;
      continue;
    }
    if (code === end) break;

    let entry: number[];
    if (code < next) {
      entry = dictionary[code];
      if (!entry) throw new Error("LZW code has no dictionary entry");
    } else if (code === next && previous) {
      entry = [...previous, previous[0]];
    } else {
      throw new Error("Invalid LZW code");
    }

    output.push(...entry);
    if (previous) {
      dictionary[next] = [...previous, entry[0]];
      next += 1;
      if (next === 1 << codeSize && codeSize < 12) codeSize += 1;
    }
    previous = entry;
  }
  return output;
}

function paletteColor(palette: Uint8Array, index: number): [number, number, number] {
  return [palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2]];
}

describe("GIF encoder", () => {
  it("writes two frames with a palette, delay and loop extension", () => {
    const frameA = makeFrame(4, 4, (x, y) => (x < 2 === y < 2 ? [255, 0, 0] : [0, 0, 0]));
    const frameB = makeFrame(4, 4, (x, y) => (x < 2 === y < 2 ? [0, 255, 0] : [255, 255, 255]));
    const bytes = encodeGif([frameA, frameB], { delayCs: 8, loop: 0, dither: false });
    const parsed = parseGif(bytes);

    expect(parsed.width).toBe(4);
    expect(parsed.height).toBe(4);
    expect(parsed.frames).toHaveLength(2);
    expect(parsed.frames[0].indices).toHaveLength(16);
    expect(parsed.frames[1].indices).toHaveLength(16);
    expect(parsed.frames[0].delay).toBe(8);
    expect(parsed.frames[1].delay).toBe(8);
    expect(parsed.loop).toBe(0);

    const expectedA = frameA.data;
    const expectedB = frameB.data;
    for (let i = 0; i < 16; i += 1) {
      const colorA = paletteColor(parsed.palette, parsed.frames[0].indices[i]);
      const colorB = paletteColor(parsed.palette, parsed.frames[1].indices[i]);
      expect(colorA).toEqual([expectedA[i * 4], expectedA[i * 4 + 1], expectedA[i * 4 + 2]]);
      expect(colorB).toEqual([expectedB[i * 4], expectedB[i * 4 + 1], expectedB[i * 4 + 2]]);
    }
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });

  it("quantises a gradient with dithering", () => {
    const frame = makeFrame(32, 16, (x) => [Math.round((x / 31) * 255), 96, 160]);
    const bytes = encodeGif([frame], { dither: true });
    const parsed = parseGif(bytes);
    expect(parsed.frames).toHaveLength(1);
    expect(parsed.frames[0].indices).toHaveLength(32 * 16);
    expect(Math.min(...parsed.frames[0].indices)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...parsed.frames[0].indices)).toBeLessThan(256);
  });

  it("supports one frame and a finite loop", () => {
    const bytes = encodeGif([makeFrame(2, 2, () => [12, 34, 56])], {
      delayCs: 25,
      loop: 3,
    });
    const parsed = parseGif(bytes);
    expect(parsed.frames).toHaveLength(1);
    expect(parsed.loop).toBe(3);
  });

  it("rejects mismatched or malformed frames", () => {
    const a = makeFrame(2, 2, () => [0, 0, 0]);
    const b = makeFrame(3, 2, () => [0, 0, 0]);
    expect(() => encodeGif([a, b])).toThrow(/same size/);
    expect(() => encodeGif([])).toThrow(/at least one/);
    const broken: RgbaFrame = { width: 2, height: 2, data: new Uint8ClampedArray(4) };
    expect(() => encodeGif([broken])).toThrow(/does not match/);
  });
});
