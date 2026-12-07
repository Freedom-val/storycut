import { test, expect, type Page } from "@playwright/test";
import { demoProject, duration, type Scene } from "../src/model";

/**
 * 裁剪语义统一（fix/crop-semantics）：
 * - 场景时长 = 全轨最大终点（视频终点 / 字幕终点 / 音频终点 / 选择点 atMs+1），
 *   任何轨的裁剪只影响自身片段，视频裁短不再把其他轨「推出场景时长」；
 * - TIME_RANGE 改为校验字幕自身区间有效（终点 > 起点、非负有限数）；
 * - 裁剪后试玩可越过视频终点：黑场占位、字幕照常、选择点照常触发。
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

// ---------------- duration 单元断言 ----------------

const baseScene = (over: Partial<Scene>): Scene => ({
  id: "s",
  name: "s",
  art: "media",
  videos: [],
  subtitles: [],
  audios: [],
  choices: [],
  completion: { type: "ending", text: "终" },
  ...over,
});
const video = (startMs: number, len: number) => ({
  id: `v_${startMs}`,
  assetId: "a",
  startMs,
  inMs: 0,
  outMs: len,
});
const subtitle = (startMs: number, endMs: number) => ({
  id: `sub_${startMs}`,
  text: "",
  startMs,
  endMs,
});
const audio = (startMs: number, len: number) => ({
  id: `a_${startMs}`,
  assetId: "a",
  startMs,
  inMs: 0,
  outMs: len,
  volume: 0.25,
});
const choice = (atMs: number) => ({
  id: `c_${atMs}`,
  atMs,
  prompt: "",
  branches: [],
});

test("duration 单元：空场景 0；单轨各自决定；多轨混合取 max", () => {
  // 空场景仍为 0。
  expect(duration(baseScene({}))).toBe(0);
  // 仅字幕：时长由字幕终点决定。
  expect(duration(baseScene({ subtitles: [subtitle(2000, 9000)] }))).toBe(9000);
  // 仅音频：起点 + 源内长度。
  expect(duration(baseScene({ audios: [audio(1000, 5000)] }))).toBe(6000);
  // 仅选择点：atMs + 1（保证选择点可被推进到达）。
  expect(duration(baseScene({ choices: [choice(12000)] }))).toBe(12001);
  // 多轨混合：四者取最大（此处选择点最靠后）。
  expect(
    duration(
      baseScene({
        videos: [video(0, 20000)],
        subtitles: [subtitle(0, 31000)],
        audios: [audio(0, 15000)],
        choices: [choice(40000)],
      }),
    ),
  ).toBe(40001);
  // 多轨混合（字幕最靠后）。
  expect(
    duration(
      baseScene({
        videos: [video(0, 20000)],
        subtitles: [subtitle(0, 31000)],
        audios: [audio(0, 15000)],
      }),
    ),
  ).toBe(31000);
  // 回归底线：演示《示例影游》各场景视频仍是最长轨，时长全部不变。
  for (const s of demoProject().scenes) {
    const videoEnd = Math.max(
      0,
      ...s.videos.map((v) => v.startMs + Math.max(0, v.outMs - v.inMs)),
    );
    expect(duration(s)).toBe(Math.max(videoEnd, 0));
  }
});

// ---------------- 端到端：演示副本上的裁剪联动排查 ----------------

/** 打开演示副本并进入分支点（2 视频段 + 4 字幕 + 音频 + 选择点 34s）。 */
async function openCopyDesk(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  const demo = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游" })
    .first();
  await demo.hover();
  await demo.getByRole("button", { name: "创建项目副本" }).click();
  const copy = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" });
  await expect(copy).toHaveCount(1);
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await expect(page.getByTestId("preview-stage")).toBeVisible();
}

/** 读取副本里分支点的三类「非视频」轨数据（深比较基线用）。 */
function deskTracks(page: Page) {
  return page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{ name: string; scenes: Array<{ id: string; subtitles: unknown; audios: unknown; choices: unknown }> }>;
    const p = all.find((x) => x.name === "示例影游 · 副本")!;
    const s = p.scenes.find((x) => x.id === "scn_desk")!;
    return { subtitles: s.subtitles, audios: s.audios, choices: s.choices };
  });
}

/**
 * 把分支点裁到「视频远短于字幕」：第一段 W 到 8s、第二段 W 到 20s、
 * 音频 W 到 15s——时长只剩字幕（37s）与选择点（34s）可见。
 * W 是 window 级快捷键但焦点在输入框内会失效：滑块定位后先 Tab 移出焦点。
 */
async function cropDeskShort(page: Page) {
  await page.getByLabel("预览位置").fill("8000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("8000");
  await page.getByLabel("预览位置").fill("20000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("1000");
  await page.locator(".audio-clip").first().click();
  await page.getByLabel("预览位置").fill("15000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("音频出点（ms）")).toHaveValue("15000");
}

test("W 裁短视频后：其他轨数据零变化、无阻断、时长由字幕决定", async ({
  page,
}) => {
  await openCopyDesk(page);
  // 基线：副本刚创建时持久化的原稿三轨数据。
  const baseline = await deskTracks(page);
  // 阶段 A：只裁视频第一段（播放头 8s → W）。字幕 / 音频 / 选择点必须零变化。
  await page.getByLabel("预览位置").fill("8000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("8000");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const afterA = await deskTracks(page);
  expect(afterA.subtitles).toEqual(baseline.subtitles);
  expect(afterA.audios).toEqual(baseline.audios);
  expect(afterA.choices).toEqual(baseline.choices);
  // 时长不塌缩：旧语义会缩到 8s（字幕/音频全变阻断）；新语义下音频（38s）
  // 托底，标尺仍 38s。
  await expect(page.getByLabel("预览位置")).toHaveAttribute("max", "38000");
  // 阶段 B：继续裁第二段到 20s、音频到 15s → 时长由字幕终点 37s 决定。
  await page.getByLabel("预览位置").fill("20000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("1000");
  await page.locator(".audio-clip").first().click();
  await page.getByLabel("预览位置").fill("15000");
  await page.keyboard.press("Tab");
  await page.keyboard.press("w");
  await expect(page.getByLabel("音频出点（ms）")).toHaveValue("15000");
  await expect(page.getByLabel("预览位置")).toHaveAttribute("max", "37000");
  await expect(page.locator(".timeline-footer")).toContainText("00:37.000");
  // 检查面板 0 问题：字幕不再「超出场景时长」。
  await page.getByRole("button", { name: "检查", exact: true }).click();
  await expect(page.locator(".issue-row")).toHaveCount(0);
  // 字幕 / 选择点自始至终零变化（保存落盘后与基线深比较）。
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const afterB = await deskTracks(page);
  expect(afterB.subtitles).toEqual(baseline.subtitles);
  expect(afterB.choices).toEqual(baseline.choices);
});

test("裁剪后试玩：越过视频终点黑场+字幕照常，选择点照常触发", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.clock.install();
  await openCopyDesk(page);
  await cropDeskShort(page);
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 入口场景开场仍是完整 28s：推进 28s + 25s，落到分支点 25s 处——
  // 视频（最长 20s）已结束 → 黑场占位，第三条字幕（21s–28s）照常显示。
  await page.clock.runFor(53000);
  await expect(page.locator(".game-screen .gap-screen")).toBeVisible();
  await expect(page.getByTestId("game-subtitle")).toContainText("木牌");
  expect(
    Number(
      (await page.getByTestId("run-time-ms").innerText()).replace(/\D/g, ""),
    ),
  ).toBeGreaterThan(20000);
  // 继续推进到 34s：选择点照常触发（34s+1 < 时长 37s，必然可达）。
  await page.clock.runFor(9000);
  await expect(
    page.getByRole("heading", {
      name: "接下来去哪？",
      exact: true,
    }),
  ).toBeVisible();
});
