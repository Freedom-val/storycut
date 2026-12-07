/**
 * 首页图像映射 · 魔棒自动框选纯函数（三期 §3.2① imemap 路线）。
 *
 * 输入底图的像素数据（RGBA）与种子点、容差，输出种子所在同色区域的归一化
 * 外接矩形。算法为 typed array + 扫描线泛洪填充：与种子颜色各通道差的绝对值
 * ≤ 容差视为同色；alpha < 128 的透明像素视作一类「同色连通」（忽略颜色，
 * 彼此连通；透明与不透明互不渗透）。外接矩形外扩 2px 并 clamp 到画幅。
 *
 * 守卫阈值（调用方据此提示，不建热区）：
 * - 填充面积占画幅 > MAP_MAX_AREA_RATIO → 判背景误选（too-big）；
 * - 填充面积占画幅 < MAP_MIN_AREA_RATIO → 区域过小（too-small）。
 */

/** 归一化矩形（相对画幅 0-1），与模型层 HomeHotspot.rect 同形状。 */
export type NormRect = { x: number; y: number; w: number; h: number };

/** 填充面积占画幅上限：超过判为背景误选（默认容差下整屏同色时触发）。 */
export const MAP_MAX_AREA_RATIO = 0.85;
/** 填充面积占画幅下限：低于判为区域过小。 */
export const MAP_MIN_AREA_RATIO = 0.0001;
/** 外接矩形外扩量（像素），与画幅 clamp 一起由本函数处理。 */
export const MAP_RECT_PAD_PX = 2;

export type FloodSelectResult =
  | { ok: true; rect: NormRect; areaRatio: number }
  | { ok: false; reason: "too-big" | "too-small"; areaRatio: number };

/** 单个像素是否与种子同类：透明类互连；不透明类要求各通道差 ≤ 容差。 */
function sameClass(
  data: Uint8ClampedArray,
  a: number,
  b: number,
  tolerance: number,
  seedTransparent: boolean,
): boolean {
  const alphaA = data[a + 3];
  const transparent = alphaA < 128;
  if (transparent !== seedTransparent) return false;
  if (seedTransparent) return true;
  return (
    Math.abs(data[a] - data[b]) <= tolerance &&
    Math.abs(data[a + 1] - data[b + 1]) <= tolerance &&
    Math.abs(data[a + 2] - data[b + 2]) <= tolerance
  );
}

/**
 * 魔棒自动框选：从种子点泛洪填充同类区域，返回归一化外接矩形与面积占比。
 * 种子出画幅时返回 too-small（面积 0）。区域判定失败只影响守卫分支，调用方
 * 依据 reason 给出中文提示。
 */
export function floodSelectRect(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  seedX: number,
  seedY: number,
  tolerance: number,
): FloodSelectResult {
  if (
    width <= 0 ||
    height <= 0 ||
    seedX < 0 ||
    seedY < 0 ||
    seedX >= width ||
    seedY >= height
  )
    return { ok: false, reason: "too-small", areaRatio: 0 };
  const total = width * height;
  const seed = (seedY * width + seedX) * 4;
  const seedTransparent = data[seed + 3] < 128;
  // visited：0 未访问 / 1 已入列；scanline 逐段横向扩展，栈存段首与方向。
  const visited = new Uint8Array(total);
  const stack: number[] = [seedX, seedY];
  let minX = seedX;
  let maxX = seedX;
  let minY = seedY;
  let maxY = seedY;
  let filled = 0;
  while (stack.length) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    if (visited[y * width + x]) continue;
    // 向左走到段头。
    while (x > 0 && !visited[y * width + x - 1] && sameClass(data, (y * width + x - 1) * 4, seed, tolerance, seedTransparent))
      x--;
    // 向右扫描整段，逐像素标记并入栈上下邻段的种子候选。
    let up = false;
    let down = false;
    for (; x < width && !visited[y * width + x] && sameClass(data, (y * width + x) * 4, seed, tolerance, seedTransparent); x++) {
      visited[y * width + x] = 1;
      filled += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (y > 0) {
        const above = !visited[(y - 1) * width + x] && sameClass(data, ((y - 1) * width + x) * 4, seed, tolerance, seedTransparent);
        if (above && !up) {
          stack.push(x, y - 1);
          up = true;
        } else if (!above) up = false;
      }
      if (y < height - 1) {
        const below = !visited[(y + 1) * width + x] && sameClass(data, ((y + 1) * width + x) * 4, seed, tolerance, seedTransparent);
        if (below && !down) {
          stack.push(x, y + 1);
          down = true;
        } else if (!down) down = false;
      }
    }
  }
  const areaRatio = filled / total;
  if (areaRatio > MAP_MAX_AREA_RATIO)
    return { ok: false, reason: "too-big", areaRatio };
  if (areaRatio < MAP_MIN_AREA_RATIO)
    return { ok: false, reason: "too-small", areaRatio };
  // 外接矩形外扩 2px 后 clamp 到画幅，再归一化。
  const px = Math.max(0, minX - MAP_RECT_PAD_PX);
  const py = Math.max(0, minY - MAP_RECT_PAD_PX);
  const px2 = Math.min(width - 1, maxX + MAP_RECT_PAD_PX);
  const py2 = Math.min(height - 1, maxY + MAP_RECT_PAD_PX);
  return {
    ok: true,
    areaRatio,
    rect: {
      x: px / width,
      y: py / height,
      w: (px2 - px + 1) / width,
      h: (py2 - py + 1) / height,
    },
  };
}
