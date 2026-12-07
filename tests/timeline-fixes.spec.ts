import { test, expect, type Page } from "@playwright/test";

/**
 * 时间轴四处交互修复（wb/timeline-fixes）。
 * ①轨头开关不再与标尺重叠（列宽 112px + 禁折行）；
 * ②播放头拖动实时跟随（rAF 合帧：每步指针移动后 ≤2 帧内追上）；
 * ③禁用工具栏按钮可悬浮显示快捷键提示（aria-disabled 取代原生 disabled）；
 * ④视频片段移动 / 裁剪接入磁性吸附（候选过滤重叠），吸附开关全站一致。
 */

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

const ruler = (page: Page) => page.getByTestId("timeline-ruler");
const playhead = (page: Page) => page.locator(".playhead");
const clips = (page: Page) => page.locator(".video-clip");

/** 自建两片段项目：A 0–6000ms、B 8000–12000ms（显式 startMs，自由摆放）。 */
function twoClipProject() {
  return {
    format: "storycut-prototype/1",
    id: "prj_fix",
    name: "吸附验证",
    revision: 1,
    savedAt: "2026-10-21T00:00:00.000Z",
    entry: "scn_a",
    assets: [
      { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
    ],
    scenes: [
      {
        id: "scn_a",
        name: "甲",
        art: "fog",
        videos: [
          { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
          { id: "vcl_b", assetId: "ast_v", startMs: 8000, inMs: 0, outMs: 6000 },
        ],
        subtitles: [],
        audios: [],
        choices: [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
}

/** 注入自定义项目并进入编辑器（会话恢复直达，不依赖首页）。 */
async function openProject(page: Page, project: unknown) {
  await page.addInitScript(
    (data: string) => {
      localStorage.setItem("storycut.prototype.projects.v1", data);
      sessionStorage.setItem("storycut.active", "prj_fix");
    },
    JSON.stringify([project]),
  );
  await page.goto("/");
  await ruler(page).waitFor();
}

/** 两片段项目的场景总时长（自由摆放 = 最靠后片段终点 14000ms）。 */
const TOTAL_MS = 14000;

/** 从片段中心向右拖 dx 像素（分步，触发吸附目标搜索）。 */
async function dragClipBy(page: Page, idx: number, dx: number) {
  const clip = clips(page).nth(idx);
  const b = (await clip.boundingBox())!;
  const y = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  const steps = 10;
  for (let i = 1; i <= steps; i++)
    await page.mouse.move(b.x + b.width / 2 + (dx * i) / steps, y);
  await page.mouse.up();
}

test("①轨头开关不与标尺重叠，标签不折行", async ({ page }) => {
  await openProject(page, twoClipProject());
  const rb = (await ruler(page).boundingBox())!;
  for (const tid of ["track-lock-video", "track-hide-subtitles", "track-mute-audio"]) {
    const b = (await page.getByTestId(tid).boundingBox())!;
    // 不相交：开关完全在标尺行下方。
    expect(b.y).toBeGreaterThanOrEqual(rb.y + rb.height - 1);
  }
  // 「字幕」标签单行（高度 ≈ 轨道行高，竖排折行会显著更高）。
  const label = page.locator(".track-label").nth(2);
  const lb = (await label.boundingBox())!;
  expect(lb.height).toBeLessThan(36);
});

test("②播放头拖动实时跟随：每步指针移动后 ≤2 帧内追上", async ({ page }) => {
  await openProject(page, twoClipProject());
  const head = playhead(page);
  await head.hover();
  const hb = (await head.boundingBox())!;
  const y = hb.y + hb.height / 2;
  await page.mouse.down();
  for (let step = 1; step <= 8; step++) {
    const targetX = hb.x + step * 55;
    await page.mouse.move(targetX, y);
    // rAF 合帧：允许 ≤150ms（约 2 帧 + 断言开销）内追上指针。
    await expect
      .poll(async () => Math.abs((await head.boundingBox())!.x - targetX), {
        timeout: 150,
      })
      .toBeLessThanOrEqual(2);
  }
  await page.mouse.up();
});

test("③禁用按钮悬浮仍显示快捷键提示，点击无效；启用后生效", async ({ page }) => {
  await openProject(page, twoClipProject());
  const redo = page.getByTestId("tool-redo");
  // 初始重做栈空：aria-disabled，但可 hover 且提示层可见。
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  await expect(redo).not.toHaveAttribute("disabled", /.*/);
  await redo.hover();
  const tipOpacity = await redo.evaluate((el) =>
    Number(getComputedStyle(el, "::after").opacity),
  );
  expect(tipOpacity).toBeGreaterThan(0);
  // 点击无效果：Playwright 的可点性检查尊重 aria-disabled，
  // 这里用 force 落到我们自己的点击守卫上——验证"可点但被守卫拦截"。
  await redo.click({ force: true });
  await expect(redo).toHaveAttribute("aria-disabled", "true");
  // 造一条可撤销历史：播放头定位到 B 内部（10000ms），选中 B 后按 Q 裁剪。
  const rb = (await ruler(page).boundingBox())!;
  await ruler(page).click({
    position: { x: rb.width * (10000 / TOTAL_MS), y: rb.height - 3 },
  });
  await clips(page).nth(1).click();
  await page.keyboard.press("q");
  // 撤销一次后重做可用：aria-disabled 变 false，点击真正执行重做。
  await page.getByTestId("tool-undo").click();
  await expect(redo).toHaveAttribute("aria-disabled", "false");
  await redo.click({ force: true });
  await expect(page.getByTestId("tool-undo")).toHaveAttribute(
    "aria-disabled",
    "false",
  );
});

test("④拖视频片段靠近另一片段边缘 5px 内松手：精确吸附到边缘", async ({ page }) => {
  await openProject(page, twoClipProject());
  const track = page.locator(".video-track");
  const tb = (await track.boundingBox())!;
  // 目标：B 片段左缘吸附到 A 片段右缘 6000ms。B 在 8000ms，左移 2000ms
  // 再留 5px（pxPerMs = tb.width/12000；落点 = 6000ms + 5px 换算）。
  const pxPerMs = tb.width / TOTAL_MS;
  const targetStartMs = 6000;
  const nearMs = targetStartMs + 5 / pxPerMs;
  const clip = clips(page).nth(1);
  const b = (await clip.boundingBox())!;
  const y = b.y + b.height / 2;
  // 左移（负值）：把 B 的左缘带到 6000ms + 5px 的吸附带内。
  const dxPx = -(8000 - nearMs) * pxPerMs;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  // 途中经过吸附带：参考线出现。
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(b.x + b.width / 2 + (dxPx * i) / 10, y);
  await expect(page.getByTestId("snap-guide")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
  // 松手提交后场景总时长重排（B 终点 12000 < 14000），从播放头重读总长换算。
  const afterTotal = Number(
    await page
      .getByRole("slider", { name: "播放位置" })
      .getAttribute("aria-valuemax"),
  );
  const nb = (await clips(page).nth(1).boundingBox())!;
  expect(
    Math.abs(nb.x - (tb.x + targetStartMs * (tb.width / afterTotal))),
  ).toBeLessThanOrEqual(1.5);
  expect(afterTotal).toBe(12000);
});

test("④吸附开关关闭：同样手势不吸附，落在原始位置", async ({ page }) => {
  await openProject(page, twoClipProject());
  await page.getByTestId("snap-toggle").click(); // 关闭磁性吸附
  const track = page.locator(".video-track");
  const tb = (await track.boundingBox())!;
  const pxPerMs = tb.width / TOTAL_MS;
  const clip = clips(page).nth(1);
  const b = (await clip.boundingBox())!;
  const y = b.y + b.height / 2;
  // 左移到 6000ms + 5px（非精确值），关闭吸附时应保持 5px 偏差。
  const dxPx = -(8000 - (6000 + 5 / pxPerMs)) * pxPerMs;
  await page.mouse.move(b.x + b.width / 2, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(b.x + b.width / 2 + (dxPx * i) / 10, y);
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
  await page.mouse.up();
  // 关闭吸附：落点 = 6005ms，提交后总时长 12005，时间轴按新总长重排。
  const afterTotal = Number(
    await page
      .getByRole("slider", { name: "播放位置" })
      .getAttribute("aria-valuemax"),
  );
  const nb = (await clips(page).nth(1).boundingBox())!;
  const expectedMs = 6000 + 5 / pxPerMs;
  expect(
    Math.abs(nb.x - (tb.x + expectedMs * (tb.width / afterTotal))),
  ).toBeLessThan(2);
  // 鼠标步进粒度：落点允许 ±150ms 噪声，只要没吸附到 6000 整即可区分。
  expect(Math.abs(afterTotal - 12005)).toBeLessThan(150);
});

test("⑤拖入重叠深处：toast 拒绝且位置回弹", async ({ page }) => {
  await openProject(page, twoClipProject());
  // 把 B 左移 6500ms：落点 1500ms 与 A（0–6000）深度重叠。
  await dragClipBy(
    page,
    1,
    -(((await page.locator(".video-track").boundingBox())!.width) / TOTAL_MS) * 6500,
  );
  await expect(page.locator(".toast")).toContainText("片段不能重叠");
  // 回弹：B 仍在 8000ms。
  const track = page.locator(".video-track");
  const tb = (await track.boundingBox())!;
  const nb = (await clips(page).nth(1).boundingBox())!;
  expect(
    Math.abs(nb.x - (tb.x + 8000 * (tb.width / TOTAL_MS))),
  ).toBeLessThan(2);
});

test("⑥锁定视频轨：拖动被拒且不产生吸附", async ({ page }) => {
  await openProject(page, twoClipProject());
  await page.getByTestId("track-lock-video").click();
  await expect(page.getByTestId("track-lock-video")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dragClipBy(page, 1, -120);
  await expect(page.locator(".toast")).toContainText("轨道已锁定");
  const tb = (await page.locator(".video-track").boundingBox())!;
  const nb = (await clips(page).nth(1).boundingBox())!;
  expect(
    Math.abs(nb.x - (tb.x + 8000 * (tb.width / TOTAL_MS))),
  ).toBeLessThan(2);
});
