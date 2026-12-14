/* In-editor document scanning primitives.
 *
 * The camera tool is deliberately dependency-free: this module only needs a
 * plain RGBA buffer so the maths can be unit-tested in Node.
 *
 *  - find the page quadrilateral in a camera frame (paper segmentation + edges)
 *  - refine its sides, then straighten the perspective with an inverse warp
 *  - flatten uneven lighting, stretch the tonal range and sharpen the text
 *  - upscale the cropped page so small camera frames stay readable on export
 *
 * Everything is original code. No OpenCV, no scanner package, no PDF library.
 */

export interface Point {
  x: number;
  y: number;
}

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type Quad = [Point, Point, Point, Point];

export interface Detection {
  corners: Quad;
  detected: boolean;
  confidence: number;
}

export interface ScanResult {
  image: RgbaImage;
  corners: Quad;
  detected: boolean;
  scale: number;
}

const WORK_MAX_SIDE = 320;
const MIN_AREA_RATIO = 0.14;
const FALLBACK_INSET = 0.025;

const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value;

const luma = (r: number, g: number, b: number): number =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;

const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);

export function insetQuad(width: number, height: number, inset = FALLBACK_INSET): Quad {
  const x = Math.round(width * inset);
  const y = Math.round(height * inset);
  return [
    { x, y },
    { x: Math.max(x, width - 1 - x), y },
    { x: Math.max(x, width - 1 - x), y: Math.max(y, height - 1 - y) },
    { x, y: Math.max(y, height - 1 - y) },
  ];
}

function polygonArea(quad: Quad): number {
  let sum = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function isConvex(quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-6) continue;
    const next = Math.sign(cross);
    if (sign === 0) sign = next;
    else if (next !== sign) return false;
  }
  return sign !== 0;
}

export function orderQuad(points: Point[]): Quad {
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const sorted = points
    .slice()
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  let best = Infinity;
  for (let i = 0; i < sorted.length; i += 1) {
    const sum = sorted[i].x + sorted[i].y;
    if (sum < best) {
      best = sum;
      start = i;
    }
  }
  return [
    sorted[start],
    sorted[(start + 1) % 4],
    sorted[(start + 2) % 4],
    sorted[(start + 3) % 4],
  ];
}

interface Analysis {
  width: number;
  height: number;
  gray: Float32Array;
  grad: Float32Array;
  scaleX: number;
  scaleY: number;
}

function boxBlur(source: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0) return new Float32Array(source);
  const temp = new Float32Array(source.length);
  const out = new Float32Array(source.length);
  const window = radius * 2 + 1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += source[row + clamp(x, 0, width - 1)];
    for (let x = 0; x < width; x += 1) {
      temp[row + x] = sum / window;
      sum -= source[row + clamp(x - radius, 0, width - 1)];
      sum += source[row + clamp(x + radius + 1, 0, width - 1)];
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) {
      sum += temp[clamp(y, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = sum / window;
      sum -= temp[clamp(y - radius, 0, height - 1) * width + x];
      sum += temp[clamp(y + radius + 1, 0, height - 1) * width + x];
    }
  }
  return out;
}

function percentile(values: Float32Array, fraction: number): number {
  const stride = Math.max(1, Math.floor(values.length / 30000));
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += stride) sample.push(values[i]);
  sample.sort((a, b) => a - b);
  if (sample.length === 0) return 0;
  const index = clamp(Math.floor((sample.length - 1) * fraction), 0, sample.length - 1);
  return sample[index];
}

function analyse(image: RgbaImage): Analysis {
  const scale = Math.min(1, WORK_MAX_SIDE / Math.max(image.width, image.height));
  const width = Math.max(8, Math.round(image.width * scale));
  const height = Math.max(8, Math.round(image.height * scale));
  const raw = new Float32Array(width * height);

  const stepX = Math.max(1, Math.floor(image.width / width / 2));
  const stepY = Math.max(1, Math.floor(image.height / height / 2));
  for (let y = 0; y < height; y += 1) {
    const sy0 = Math.floor((y * image.height) / height);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx0 = Math.floor((x * image.width) / width);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * image.width) / width));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += stepY) {
        const row = Math.min(image.height - 1, sy) * image.width;
        for (let sx = sx0; sx < sx1; sx += stepX) {
          const i = (row + Math.min(image.width - 1, sx)) * 4;
          sum += luma(image.data[i], image.data[i + 1], image.data[i + 2]);
          count += 1;
        }
      }
      raw[y * width + x] = count > 0 ? sum / count : 0;
    }
  }

  const gray = boxBlur(raw, width, height, 1);
  const grad = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const gx =
        -gray[i - width - 1] +
        gray[i - width + 1] -
        2 * gray[i - 1] +
        2 * gray[i + 1] -
        gray[i + width - 1] +
        gray[i + width + 1];
      const gy =
        -gray[i - width - 1] -
        2 * gray[i - width] -
        gray[i - width + 1] +
        gray[i + width - 1] +
        2 * gray[i + width] +
        gray[i + width + 1];
      grad[i] = Math.hypot(gx, gy);
    }
  }

  return {
    width,
    height,
    gray,
    grad,
    scaleX: image.width / width,
    scaleY: image.height / height,
  };
}

function borderMedian(gray: Float32Array, width: number, height: number): number {
  const values: number[] = [];
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < band || y < band || x >= width - band || y >= height - band) {
        values.push(gray[y * width + x]);
      }
    }
  }
  values.sort((a, b) => a - b);
  return values.length > 0 ? values[Math.floor(values.length / 2)] : 0;
}

function largestComponentQuad(
  mask: Uint8Array,
  width: number,
  height: number,
): Quad | null {
  const labels = new Int32Array(width * height);
  const stack = new Int32Array(width * height);
  const counts: number[] = [0];
  let nextLabel = 0;

  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start] !== 0) continue;
    nextLabel += 1;
    labels[start] = nextLabel;
    let top = 0;
    stack[top++] = start;
    let count = 0;

    while (top > 0) {
      const index = stack[--top];
      count += 1;
      const x = index % width;
      const y = (index - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const neighbour = ny * width + nx;
          if (!mask[neighbour] || labels[neighbour] !== 0) continue;
          labels[neighbour] = nextLabel;
          stack[top++] = neighbour;
        }
      }
    }
    counts.push(count);
  }

  let bestLabel = 0;
  let bestCount = 0;
  for (let label = 1; label < counts.length; label += 1) {
    if (counts[label] > bestCount) {
      bestCount = counts[label];
      bestLabel = label;
    }
  }
  if (bestLabel === 0 || bestCount < width * height * 0.04) return null;

  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let tl: Point | null = null;
  let br: Point | null = null;
  let tr: Point | null = null;
  let bl: Point | null = null;

  for (let index = 0; index < labels.length; index += 1) {
    if (labels[index] !== bestLabel) continue;
    const x = index % width;
    const y = (index - x) / width;
    const sum = x + y;
    const diff = x - y;
    if (sum < minSum) {
      minSum = sum;
      tl = { x, y };
    }
    if (sum > maxSum) {
      maxSum = sum;
      br = { x, y };
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      tr = { x, y };
    }
    if (diff < minDiff) {
      minDiff = diff;
      bl = { x, y };
    }
  }

  if (!tl || !tr || !br || !bl) return null;
  const quad = orderQuad([tl, tr, br, bl]);
  return isConvex(quad) ? quad : null;
}

function brightPageQuad(analysis: Analysis): Quad | null {
  const { width, height, gray } = analysis;
  const background = borderMedian(gray, width, height);
  const bright = percentile(gray, 0.95);
  const threshold = background + Math.max(13, (bright - background) * 0.38);
  const mask = new Uint8Array(width * height);
  let count = 0;
  for (let i = 0; i < gray.length; i += 1) {
    if (gray[i] >= threshold && gray[i] > 60) {
      mask[i] = 1;
      count += 1;
    }
  }
  if (count < width * height * MIN_AREA_RATIO) return null;
  return largestComponentQuad(mask, width, height);
}

function edgeExtremeQuad(analysis: Analysis): Quad | null {
  const { width, height, grad } = analysis;
  const threshold = Math.max(26, percentile(grad, 0.92));
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let tl: Point | null = null;
  let br: Point | null = null;
  let tr: Point | null = null;
  let bl: Point | null = null;
  let count = 0;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (grad[y * width + x] < threshold) continue;
      count += 1;
      const sum = x + y;
      const diff = x - y;
      if (sum < minSum) {
        minSum = sum;
        tl = { x, y };
      }
      if (sum > maxSum) {
        maxSum = sum;
        br = { x, y };
      }
      if (diff > maxDiff) {
        maxDiff = diff;
        tr = { x, y };
      }
      if (diff < minDiff) {
        minDiff = diff;
        bl = { x, y };
      }
    }
  }

  if (count < 24 || !tl || !tr || !br || !bl) return null;
  const quad = orderQuad([tl, tr, br, bl]);
  return isConvex(quad) ? quad : null;
}

function sampleGray(values: Float32Array, width: number, height: number, x: number, y: number): number {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const top = values[y0 * width + x0] * (1 - fx) + values[y0 * width + x1] * fx;
  const bottom = values[y1 * width + x0] * (1 - fx) + values[y1 * width + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

interface Line {
  point: Point;
  direction: Point;
}

function fitSideLine(
  a: Point,
  b: Point,
  analysis: Analysis,
): Line | null {
  const length = distance(a, b);
  if (length < 8) return null;
  const dx = (b.x - a.x) / length;
  const dy = (b.y - a.y) / length;
  const nx = -dy;
  const ny = dx;
  const points: Point[] = [];

  for (let step = 0; step < 30; step += 1) {
    const t = 0.12 + (step / 29) * 0.76;
    const baseX = a.x + (b.x - a.x) * t;
    const baseY = a.y + (b.y - a.y) * t;
    let best = 0;
    let bestOffset = 0;
    for (let offset = -5; offset <= 5; offset += 0.75) {
      const x = baseX + nx * offset;
      const y = baseY + ny * offset;
      const value = sampleGray(analysis.grad, analysis.width, analysis.height, x, y);
      if (value > best) {
        best = value;
        bestOffset = offset;
      }
    }
    if (best >= 18) {
      points.push({ x: baseX + nx * bestOffset, y: baseY + ny * bestOffset });
    }
  }

  if (points.length < 9) return null;
  let cx = 0;
  let cy = 0;
  for (const point of points) {
    cx += point.x;
    cy += point.y;
  }
  cx /= points.length;
  cy /= points.length;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const point of points) {
    const px = point.x - cx;
    const py = point.y - cy;
    xx += px * px;
    yy += py * py;
    xy += px * py;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  return {
    point: { x: cx, y: cy },
    direction: { x: Math.cos(angle), y: Math.sin(angle) },
  };
}

function intersectLines(a: Line, b: Line): Point | null {
  const cross = a.direction.x * b.direction.y - a.direction.y * b.direction.x;
  if (Math.abs(cross) < 1e-6) return null;
  const dx = b.point.x - a.point.x;
  const dy = b.point.y - a.point.y;
  const t = (dx * b.direction.y - dy * b.direction.x) / cross;
  return {
    x: a.point.x + a.direction.x * t,
    y: a.point.y + a.direction.y * t,
  };
}

function refineQuad(quad: Quad, analysis: Analysis): Quad {
  const sides: Array<Line | null> = [];
  for (let i = 0; i < 4; i += 1) {
    sides.push(fitSideLine(quad[i], quad[(i + 1) % 4], analysis));
  }
  if (sides.some((side) => side === null)) return quad;

  const corners: Point[] = [];
  for (let i = 0; i < 4; i += 1) {
    const next = (i + 1) % 4;
    const point = intersectLines(sides[i] as Line, sides[next] as Line);
    if (!point) return quad;
    corners.push(point);
  }

  const marginX = analysis.width * 0.04;
  const marginY = analysis.height * 0.04;
  for (const point of corners) {
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < -marginX ||
      point.y < -marginY ||
      point.x > analysis.width + marginX ||
      point.y > analysis.height + marginY
    ) {
      return quad;
    }
  }

  const refined = orderQuad(corners);
  if (!isConvex(refined)) return quad;
  if (polygonArea(refined) < analysis.width * analysis.height * MIN_AREA_RATIO) return quad;
  return refined;
}

function insidePolygon(quad: Quad, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const a = quad[i];
    const b = quad[j];
    if (a.y > y !== b.y > y) {
      const crossX = ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
      if (x < crossX) inside = !inside;
    }
  }
  return inside;
}

function scoreQuad(quad: Quad, analysis: Analysis): number {
  const areaRatio = polygonArea(quad) / (analysis.width * analysis.height);
  if (!isConvex(quad) || areaRatio < MIN_AREA_RATIO || areaRatio > 0.995) return 0;

  let edgeSum = 0;
  let edgeCount = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const length = distance(a, b);
    if (length < 8) return 0;
    const dx = (b.x - a.x) / length;
    const dy = (b.y - a.y) / length;
    for (let step = 1; step < 24; step += 1) {
      const t = step / 24;
      const baseX = a.x + (b.x - a.x) * t;
      const baseY = a.y + (b.y - a.y) * t;
      let best = 0;
      for (let offset = -2; offset <= 2; offset += 1) {
        const value = sampleGray(
          analysis.grad,
          analysis.width,
          analysis.height,
          baseX - dy * offset,
          baseY + dx * offset,
        );
        if (value > best) best = value;
      }
      edgeSum += clamp(best / 190, 0, 1);
      edgeCount += 1;
    }
  }
  const edgeScore = edgeCount > 0 ? edgeSum / edgeCount : 0;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of quad) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  let insideSum = 0;
  let insideCount = 0;
  let outsideSum = 0;
  let outsideCount = 0;
  for (let gy = 0; gy < 8; gy += 1) {
    for (let gx = 0; gx < 8; gx += 1) {
      const x = minX + ((gx + 0.5) / 8) * (maxX - minX);
      const y = minY + ((gy + 0.5) / 8) * (maxY - minY);
      const value = sampleGray(analysis.gray, analysis.width, analysis.height, x, y);
      if (insidePolygon(quad, x, y)) {
        insideSum += value;
        insideCount += 1;
      } else {
        outsideSum += value;
        outsideCount += 1;
      }
    }
  }
  const contrastScore =
    insideCount > 0 && outsideCount > 0
      ? clamp(
          Math.abs(insideSum / insideCount - outsideSum / outsideCount) / 70,
          0,
          1,
        )
      : 0.35;

  const lengths = [
    distance(quad[0], quad[1]),
    distance(quad[1], quad[2]),
    distance(quad[2], quad[3]),
    distance(quad[3], quad[0]),
  ];
  const angleScores = [
    [quad[0], quad[1], quad[3]],
    [quad[1], quad[2], quad[0]],
    [quad[2], quad[3], quad[1]],
    [quad[3], quad[0], quad[2]],
  ].map(([corner, sideA, sideB]) => {
    const ax = sideA.x - corner.x;
    const ay = sideA.y - corner.y;
    const bx = sideB.x - corner.x;
    const by = sideB.y - corner.y;
    const denom = Math.max(1, Math.hypot(ax, ay) * Math.hypot(bx, by));
    return 1 - clamp(Math.abs((ax * bx + ay * by) / denom), 0, 1);
  });
  const parallelScore =
    Math.min(lengths[0], lengths[2]) / Math.max(1, Math.max(lengths[0], lengths[2])) * 0.5 +
    Math.min(lengths[1], lengths[3]) / Math.max(1, Math.max(lengths[1], lengths[3])) * 0.5;
  const shapeScore =
    (angleScores.reduce((sum, value) => sum + value, 0) / 4) * 0.6 + parallelScore * 0.4;

  return clamp(edgeScore * 0.58 + contrastScore * 0.24 + shapeScore * 0.18, 0, 1);
}

export function detectDocument(image: RgbaImage): Detection {
  const fallback: Detection = {
    corners: insetQuad(image.width, image.height),
    detected: false,
    confidence: 0,
  };
  if (image.width < 16 || image.height < 16) return fallback;

  const analysis = analyse(image);
  const candidates: Quad[] = [];
  const bright = brightPageQuad(analysis);
  if (bright) candidates.push(bright);
  const edges = edgeExtremeQuad(analysis);
  if (edges) candidates.push(edges);

  let best: Quad | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const refined = refineQuad(candidate, analysis);
    const score = scoreQuad(refined, analysis);
    if (score > bestScore) {
      bestScore = score;
      best = refined;
    }
  }

  if (!best || bestScore < 0.3) return fallback;

  const corners = best.map((point) => ({
    x: clamp(point.x * analysis.scaleX, 0, image.width - 1),
    y: clamp(point.y * analysis.scaleY, 0, image.height - 1),
  })) as Quad;

  return { corners, detected: true, confidence: bestScore };
}

function solveSystem(matrix: number[][], rhs: number[]): number[] | null {
  const size = rhs.length;
  const rows = matrix.map((row, index) => [...row, rhs[index]]);

  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];

    const divisor = rows[column][column];
    for (let c = column; c <= size; c += 1) rows[column][c] /= divisor;

    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      if (factor === 0) continue;
      for (let c = column; c <= size; c += 1) rows[row][c] -= factor * rows[column][c];
    }
  }

  return rows.map((row) => row[size]);
}

/** Destination rectangle -> source quad homography. */
function homography(size: { width: number; height: number }, quad: Quad): number[] | null {
  const destination: Point[] = [
    { x: 0, y: 0 },
    { x: size.width - 1, y: 0 },
    { x: size.width - 1, y: size.height - 1 },
    { x: 0, y: size.height - 1 },
  ];
  const matrix: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = destination[i];
    const { x: u, y: v } = quad[i];
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  }
  return solveSystem(matrix, rhs);
}

export function warpDocument(
  image: RgbaImage,
  corners: Quad,
  width: number,
  height: number,
): RgbaImage {
  const outWidth = Math.max(1, Math.round(width));
  const outHeight = Math.max(1, Math.round(height));
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const transform = homography({ width: outWidth, height: outHeight }, corners);
  if (!transform) return { width: outWidth, height: outHeight, data: out };

  const [a, b, c, d, e, f, g, h] = transform;
  const source = image.data;
  for (let y = 0; y < outHeight; y += 1) {
    const py = y + 0.5;
    for (let x = 0; x < outWidth; x += 1) {
      const px = x + 0.5;
      const denominator = g * px + h * py + 1;
      const sx = (a * px + b * py + c) / denominator;
      const sy = (d * px + e * py + f) / denominator;
      const cx = clamp(sx, 0, image.width - 1);
      const cy = clamp(sy, 0, image.height - 1);
      const x0 = Math.floor(cx);
      const y0 = Math.floor(cy);
      const x1 = Math.min(image.width - 1, x0 + 1);
      const y1 = Math.min(image.height - 1, y0 + 1);
      const fx = cx - x0;
      const fy = cy - y0;
      const i00 = (y0 * image.width + x0) * 4;
      const i10 = (y0 * image.width + x1) * 4;
      const i01 = (y1 * image.width + x0) * 4;
      const i11 = (y1 * image.width + x1) * 4;
      const target = (y * outWidth + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const top = source[i00 + channel] * (1 - fx) + source[i10 + channel] * fx;
        const bottom = source[i01 + channel] * (1 - fx) + source[i11 + channel] * fx;
        out[target + channel] = top * (1 - fy) + bottom * fy;
      }
      out[target + 3] = 255;
    }
  }

  return { width: outWidth, height: outHeight, data: out };
}

/** Removes the colour cast of an unlit page without touching strong colours. */
function neutralisePaper(image: RgbaImage, gray: Float32Array): void {
  const bright = percentile(gray, 0.8);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < gray.length; i += 1) {
    if (gray[i] < bright) continue;
    const index = i * 4;
    r += image.data[index];
    g += image.data[index + 1];
    b += image.data[index + 2];
    count += 1;
  }
  if (count === 0) return;
  r /= count;
  g /= count;
  b /= count;
  const mean = (r + g + b) / 3;
  if (mean < 1) return;
  const gains = [r, g, b].map((value) => clamp(mean / Math.max(1, value), 0.84, 1.16));
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = clamp(image.data[i] * (1 + (gains[0] - 1) * 0.55), 0, 255);
    image.data[i + 1] = clamp(image.data[i + 1] * (1 + (gains[1] - 1) * 0.55), 0, 255);
    image.data[i + 2] = clamp(image.data[i + 2] * (1 + (gains[2] - 1) * 0.55), 0, 255);
  }
}

export function enhanceDocument(image: RgbaImage): RgbaImage {
  const { width, height, data } = image;
  if (width < 2 || height < 2) return image;
  const count = width * height;
  const gray = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const index = i * 4;
    gray[i] = luma(data[index], data[index + 1], data[index + 2]);
  }

  neutralisePaper(image, gray);
  for (let i = 0; i < count; i += 1) {
    const index = i * 4;
    gray[i] = luma(data[index], data[index + 1], data[index + 2]);
  }

  const radius = Math.max(3, Math.round(Math.min(width, height) * 0.045));
  const illumination = boxBlur(gray, width, height, radius);
  const low = percentile(gray, 0.02);
  const high = percentile(gray, 0.985);
  const range = Math.max(28, high - low);
  const outputGray = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const index = i * 4;
    const original = gray[i];
    const lit = illumination[i];
    const gain = clamp(218 / Math.max(26, lit), 0.72, 1.52);
    const corrected = original * (1 + (gain - 1) * 0.82);
    const stretched = clamp(((corrected - low) * 255) / range, 0, 255);
    const toned = original * 0.16 + stretched * 0.84;
    const factor = toned / Math.max(1, original);
    data[index] = clamp(data[index] * factor, 0, 255);
    data[index + 1] = clamp(data[index + 1] * factor, 0, 255);
    data[index + 2] = clamp(data[index + 2] * factor, 0, 255);
    data[index + 3] = 255;
    outputGray[i] = toned;
  }

  const soft = boxBlur(outputGray, width, height, 1);
  for (let i = 0; i < count; i += 1) {
    const index = i * 4;
    const detail = clamp((outputGray[i] - soft[i]) * 0.72, -42, 42);
    if (detail === 0) continue;
    data[index] = clamp(data[index] + detail, 0, 255);
    data[index + 1] = clamp(data[index + 1] + detail, 0, 255);
    data[index + 2] = clamp(data[index + 2] + detail, 0, 255);
  }

  return image;
}

/**
 * Full scan pipeline: find the page, crop/straighten it, enhance the text and
 * upscale the result. Output is capped so a phone capture cannot exhaust memory.
 */
export function scanDocument(
  image: RgbaImage,
  options: { maxSide?: number } = {},
): ScanResult {
  const detection = detectDocument(image);
  const [tl, tr, br, bl] = detection.corners;
  const pageWidth = (distance(tl, tr) + distance(bl, br)) / 2;
  const pageHeight = (distance(tl, bl) + distance(tr, br)) / 2;
  const pageLong = Math.max(1, pageWidth, pageHeight);
  const maxSide = Math.max(900, options.maxSide ?? 3000);
  const targetLong = Math.min(maxSide, Math.max(1800, pageLong * 1.35));
  const scale = targetLong / pageLong;
  const width = Math.max(1, Math.round(pageWidth * scale));
  const height = Math.max(1, Math.round(pageHeight * scale));

  const warped = warpDocument(image, detection.corners, width, height);
  const enhanced = enhanceDocument(warped);
  return {
    image: enhanced,
    corners: detection.corners,
    detected: detection.detected,
    scale,
  };
}
