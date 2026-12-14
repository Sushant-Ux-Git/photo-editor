// Generates the original PWA icons as PNGs without any image dependency.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const OUT = join(process.cwd(), "public");
mkdirSync(OUT, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // no filter
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function rounded(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || y < y0 || x > x1 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function circle(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function triangle(x, y, ax, ay, bx, by, cx, cy) {
  const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
  const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
  const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function colorAt(x, y, size, scale) {
  // Glyph is centred and optionally shrunk into the maskable safe zone.
  const s = size;
  const offset = (s * (1 - scale)) / 2;
  const gx = (x - offset) / scale;
  const gy = (y - offset) / scale;

  const t = clamp01((x + y) / (2 * s));
  let r = mix(0x1b, 0x0d, t);
  let g = mix(0x2a, 0x10, t);
  let b = mix(0x48, 0x18, t);
  let a = 0;

  if (rounded(x, y, 0, 0, s, s, s * 0.22)) a = 255;

  const frame = rounded(gx, gy, s * 0.17, s * 0.17, s * 0.83, s * 0.83, s * 0.09);
  if (frame) {
    const ft = clamp01((gx - s * 0.17) / (s * 0.66));
    r = mix(0x2f, 0x8b, ft);
    g = mix(0x6c, 0x3a, ft);
    b = mix(0xff, 0xd8, ft);
  }

  const innerX0 = s * 0.205;
  const innerY0 = s * 0.205;
  const innerX1 = s * 0.795;
  const innerY1 = s * 0.795;
  const inner = rounded(gx, gy, innerX0, innerY0, innerX1, innerY1, s * 0.065);
  if (inner) {
    const sky = clamp01((gy - innerY0) / (innerY1 - innerY0));
    r = mix(0x9d, 0x1d, sky);
    g = mix(0xcf, 0x4e, sky);
    b = mix(0xff, 0xd8, sky);

    if (circle(gx, gy, s * 0.62, s * 0.38, s * 0.075)) {
      r = 0xff;
      g = 0xdf;
      b = 0x8a;
    }

    if (
      triangle(gx, gy, s * 0.23, s * 0.75, s * 0.42, s * 0.45, s * 0.61, s * 0.75) ||
      triangle(gx, gy, s * 0.48, s * 0.75, s * 0.64, s * 0.53, s * 0.78, s * 0.75)
    ) {
      r = 0xf8;
      g = 0xfa;
      b = 0xff;
    }
  }

  return [r, g, b, a];
}

function draw(size, scale) {
  const SS = 2;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const [cr, cg, cb, ca] = colorAt(
            x + (sx + 0.5) / SS,
            y + (sy + 0.5) / SS,
            size,
            scale,
          );
          const alpha = ca / 255;
          r += cr * alpha;
          g += cg * alpha;
          b += cb * alpha;
          a += ca;
        }
      }
      const samples = SS * SS;
      const alphaAverage = a / samples;
      const weight = alphaAverage / 255 || 1;
      const index = (y * size + x) * 4;
      rgba[index] = Math.round(r / samples / weight);
      rgba[index + 1] = Math.round(g / samples / weight);
      rgba[index + 2] = Math.round(b / samples / weight);
      rgba[index + 3] = Math.round(alphaAverage);
    }
  }
  return encodePng(size, size, rgba);
}

for (const [name, size, scale] of [
  ["icon-192.png", 192, 1],
  ["icon-512.png", 512, 1],
  ["icon-maskable-512.png", 512, 0.78],
]) {
  writeFileSync(join(OUT, name), draw(size, scale));
  console.log(`wrote public/${name}`);
}
