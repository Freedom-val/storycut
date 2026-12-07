import { test, expect } from "@playwright/test";
import { floodSelectRect, MAP_MAX_AREA_RATIO, MAP_MIN_AREA_RATIO } from "../src/homeMap";

/**
 * 魔棒自动框选纯函数单元（feat/home-imagemap）：
 * - 外接矩形精确性：点击色块中心 → rect = 色块 ±0.02（外扩 2px 误差内）；
 * - 容差边界：同容差内近似色连通、超容差不连通；
 * - 守卫：大面积（>85%）判背景误选拒绝、过小（<0.01%）拒绝；
 * - 透明区连通：alpha<128 的像素互相连通且与不透明区互不渗透。
 */

const W = 800;
const H = 450;
/** 深底 + 四色块的画幅（与端到端用例共用同一组坐标）。 */
export const BLOCKS = {
  a: { x: 60, y: 60, w: 160, h: 120, color: [220, 40, 40, 255] },
  b: { x: 320, y: 80, w: 140, h: 140, color: [40, 200, 60, 255] },
  c: { x: 560, y: 60, w: 180, h: 100, color: [50, 90, 240, 255] },
  d: { x: 200, y: 280, w: 400, h: 110, color: [230, 210, 40, 255] },
} as const;

function imageWith(color: [number, number, number, number]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = color[0];
    data[i * 4 + 1] = color[1];
    data[i * 4 + 2] = color[2];
    data[i * 4 + 3] = color[3];
  }
  return data;
}

function fourBlockImage() {
  const data = imageWith([16, 20, 24, 255]);
  for (const b of Object.values(BLOCKS)) {
    for (let y = b.y; y < b.y + b.h; y++)
      for (let x = b.x; x < b.x + b.w; x++) {
        const i = (y * W + x) * 4;
        data[i] = b.color[0];
        data[i + 1] = b.color[1];
        data[i + 2] = b.color[2];
        data[i + 3] = 255;
      }
  }
  return data;
}

test("外接矩形精确性：点击色块中心 → rect 等于色块（±2px 外扩）", () => {
  const data = fourBlockImage();
  const b = BLOCKS.a;
  const result = floodSelectRect(
    data,
    W,
    H,
    b.x + Math.floor(b.w / 2),
    b.y + Math.floor(b.h / 2),
    30,
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  // 外扩 2px 后的归一化矩形 = 色块矩形外扩 2px。
  expect(Math.abs(result.rect.x - (b.x - 2) / W)).toBeLessThanOrEqual(0.02);
  expect(Math.abs(result.rect.y - (b.y - 2) / H)).toBeLessThanOrEqual(0.02);
  expect(
    Math.abs(result.rect.w - (b.w + 4) / W),
  ).toBeLessThanOrEqual(0.02);
  expect(
    Math.abs(result.rect.h - (b.h + 4) / H),
  ).toBeLessThanOrEqual(0.02);
});

test("容差边界：通道差恰等于容差连通，超出则割裂", () => {
  // 深底画布中央放一个两半各差 10 的色块：T=10 连通（整块）；T=5 只取种子一侧。
  const w = 300;
  const h = 200;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inBlock = x >= 50 && x < 250 && y >= 50 && y < 150;
      data[i] = inBlock ? (x < 150 ? 100 : 110) : 10;
      data[i + 1] = inBlock ? 30 : 8;
      data[i + 2] = inBlock ? 30 : 8;
      data[i + 3] = 255;
    }
  const full = floodSelectRect(data, w, h, 80, 100, 10);
  expect(full.ok).toBe(true);
  if (full.ok) {
    // 外扩 2px：允许 ±0.02 归一化误差。
    expect(Math.abs(full.rect.x - 50 / w)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(full.rect.w - 200 / w)).toBeLessThanOrEqual(0.02);
  }
  const half = floodSelectRect(data, w, h, 80, 100, 5);
  expect(half.ok).toBe(true);
  if (half.ok) {
    expect(Math.abs(half.rect.x - 50 / w)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(half.rect.w - 100 / w)).toBeLessThanOrEqual(0.02);
  }
});

test("大面积守卫：整屏同色 → too-big 拒绝", () => {
  const data = imageWith([90, 90, 90, 255]);
  const result = floodSelectRect(data, W, H, W / 2, H / 2, 30);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toBe("too-big");
    expect(result.areaRatio).toBeGreaterThan(MAP_MAX_AREA_RATIO);
  }
});

test("过小守卫：孤立异色像素 → too-small 拒绝", () => {
  const data = imageWith([10, 10, 10, 255]);
  // 单个异色像素（面积占比 1 / 360000 < 0.01%）。
  const i = (10 * W + 10) * 4;
  data[i] = 250;
  data[i + 1] = 250;
  data[i + 2] = 250;
  const result = floodSelectRect(data, W, H, 10, 10, 30);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toBe("too-small");
    expect(result.areaRatio).toBeLessThan(MAP_MIN_AREA_RATIO);
  }
});

test("透明区连通：跨颜色边界的透明像素互相连通，不透明白区互不渗透", () => {
  // 左半透明（两组颜色），右半不透明白色：从左侧任意透明像素出发应连通整片透明。
  const w = 200;
  const h = 100;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x < w / 2) {
        data[i] = x < w / 4 ? 200 : 30;
        data[i + 1] = 20;
        data[i + 2] = 200;
        data[i + 3] = 0; // 透明
      } else {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = 255;
      }
    }
  const result = floodSelectRect(data, w, h, 20, 50, 30);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.rect.x).toBe(0);
  expect(Math.abs(result.rect.w - 0.5)).toBeLessThanOrEqual(0.02);
});
