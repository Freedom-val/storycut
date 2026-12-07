import { test, expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";

/**
 * 音频轨扩容为剪映式多音轨泳道（audio-lanes）。
 *
 * - 泳道模型：`Audio.lane` 可选（0 起始，A1–A4）；缺省时按 startMs 排序
 *   first-fit 自动推导，手动拖拽松手固化；旧记录（无 lane）加载后由推导兜底。
 * - 重叠语义：同轨互斥、跨轨允许；拖拽 / 裁剪守卫只看目标轨。
 * - 上限：每场景最多 8 条音频、最多 4 条泳道；素材库 / 混合导入 / 粘贴共用守卫。
 * - 试玩 / 预览混音：当前时刻命中的各泳道音频并行播放（每条一个真实 <audio>）。
 */

const ASSETS_DIR = path.resolve(process.cwd(), "fixtures/golden-door/assets");
const AMBIENCE_WAV = path.join(ASSETS_DIR, "ast_ambience.wav");

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

const ruler = (page: Page) => page.getByTestId("timeline-ruler");
/** 直接写入一个项目并进入编辑器（自定义片段区间，命中判定可预期）。 */
async function openProject(page: Page, project: unknown, id: string) {
  await page.addInitScript(
    (data: { project: string; id: string }) => {
      localStorage.setItem("storycut.prototype.projects.v1", data.project);
      sessionStorage.setItem("storycut.active", data.id);
    },
    { project: JSON.stringify([project]), id },
  );
  await page.reload();
  await ruler(page).waitFor();
}
/**
 * 单场景骨架：一条视频（0–6000）撑起 6000ms 时间轴；音频素材默认无 source
 * （纯泳道用例），overrides.sourceAudio 为 true 时换成带 source 的素材
 * （真实 <audio> 播放用例）。
 */
function baseProject(overrides: {
  audios?: unknown[];
  sourceAudio?: boolean;
}) {
  const audioAsset = overrides.sourceAudio
    ? {
        id: "ast_a",
        name: "环境音.wav",
        type: "audio",
        durationMs: 12000,
        art: "audio",
        source: "环境音.wav",
      }
    : { id: "ast_a", name: "环境音.wav", type: "audio", durationMs: 12000, art: "audio" };
  return {
    format: "storycut-prototype/1",
    id: "prj_al",
    name: "音频泳道",
    revision: 1,
    savedAt: "2026-10-24T00:00:00.000Z",
    entry: "scn_a",
    assets: [
      { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
      audioAsset,
    ],
    scenes: [
      {
        id: "scn_a",
        name: "甲",
        art: "fog",
        videos: [
          { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
        ],
        subtitles: [],
        audios: overrides.audios ?? [],
        choices: [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
}
/** 音频片段骨架（60ms 起的区间手写，便于断言同轨 / 跨轨关系）。 */
const clip = (
  id: string,
  startMs: number,
  endMs: number,
  lane?: number,
): { id: string; assetId: string; startMs: number; inMs: number; outMs: number; volume: number; lane?: number } => ({
  id,
  assetId: "ast_a",
  startMs,
  inMs: 0,
  outMs: endMs - startMs,
  volume: 0.25,
  ...(lane === undefined ? {} : { lane }),
});

const laneRows = (page: Page) => page.locator(".audio-lane-row");
const clipsInLane = (page: Page, lane: number) =>
  page.locator(`.audio-lane-row[data-lane="${lane}"] .audio-clip`);
const clipButton = (page: Page, id: string) =>
  page.getByRole("button", { name: `音频片段 ${id}`, exact: true });
const laneHeight = async (page: Page) =>
  (await laneRows(page).first().boundingBox())!.height;

/** 把播放头定位到指定毫秒（点标尺底部，避开播放头顶部命中块）。 */
async function seekToMs(page: Page, ms: number) {
  const slider = page.getByRole("slider", { name: "播放位置" });
  const box = (await ruler(page).boundingBox())!;
  const y = box.height - 3;
  const total = Number(await slider.getAttribute("aria-valuemax")) || 1;
  const targetX = box.width * Math.min(1, ms / total);
  const curX = (await slider.boundingBox())?.x ?? -1e9;
  const hit = (x: number) =>
    ruler(page).click({
      position: { x: Math.max(1, Math.min(box.width - 1, x)), y },
    });
  if (Math.abs(curX - (box.x + targetX)) < 4)
    await hit(targetX < box.width / 2 ? box.width - 8 : 8);
  await hit(targetX);
  await expect
    .poll(async () => {
      const text = await page.getByTestId("preview-time").innerText();
      const m = /(\d+):(\d+)\.(\d+)/.exec(text)!;
      return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
    })
    .toBe(ms);
}
/** 拖动音频片段（相对位移 px；中心偏左取点，避开右侧音量把手）。 */
async function dragClip(page: Page, target: Locator, dx: number, dy: number) {
  const b = (await target.boundingBox())!;
  const x = b.x + Math.max(12, b.width * 0.3);
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 10 });
  await page.mouse.up();
}
/** 右键片段（避开播放头命中区，取靠下且远离播放头的一侧）。 */
const openCtx = async (locator: Locator, page: Page) => {
  const b = (await locator.boundingBox())!;
  const head = await page
    .getByRole("slider", { name: "播放位置" })
    .boundingBox()
    .catch(() => null);
  const x =
    head && Math.abs(head.x - b.x) < Math.abs(head.x - (b.x + b.width))
      ? b.width - 8
      : 8;
  await locator.click({
    button: "right",
    position: { x: Math.max(2, Math.min(b.width - 2, x)), y: b.height - 4 },
  });
};
/** 保存当前项目并从 localStorage 读回（片段字段断言用）。 */
const saveAndRead = async (page: Page) => {
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  return page.evaluate(() => {
    const projects = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1") ?? "[]",
    );
    const p = projects.find((x: { id: string }) => x.id === "prj_al");
    return p?.scenes[0].audios ?? null;
  });
};

// ------------------------------------------------------------ 泳道渲染 ------

test("无音频场景仍渲染 1 条泳道，标签 A1 可见", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_al");
  await expect(laneRows(page)).toHaveCount(1);
  await expect(page.getByTestId("audio-lane-1")).toHaveText("A1");
  await expect(page.getByTestId("audio-lane-2")).toHaveCount(0);
});

test("旧记录（无 lane）加载后按 first-fit 推导：重叠落下一轨、空隙回首发轨", async ({
  page,
}) => {
  // acl_a [0,3000] → A1；acl_b [1000,4000] 与 a 重叠 → A2；acl_c [5000,8000]
  // 落回 A1（该时刻 A1 空闲）。共 2 行泳道。
  await openProject(
    page,
    baseProject({
      audios: [clip("acl_a", 0, 3000), clip("acl_b", 1000, 4000), clip("acl_c", 5000, 8000)],
    }),
    "prj_al",
  );
  await expect(laneRows(page)).toHaveCount(2);
  await expect(clipsInLane(page, 0)).toHaveCount(2);
  await expect(clipsInLane(page, 1)).toHaveCount(1);
  await expect(clipsInLane(page, 1).first()).toHaveAttribute("data-clip-id", "acl_b");
  await expect(page.getByTestId("audio-lane-2")).toHaveText("A2");
  // 数据未被改写：保存后依旧没有 lane 字段（推导只兜渲染）。
  const audios = (await saveAndRead(page)) as Array<{ id: string; lane?: number }>;
  expect(audios.every((a) => a.lane === undefined)).toBe(true);
});

// ------------------------------------------------------ 拖拽：同轨 / 跨轨 ------

test("同轨重叠回弹：水平拖到同轨片段上被拒并 toast，位置回弹", async ({ page }) => {
  await openProject(
    page,
    baseProject({ audios: [clip("acl_a", 0, 3000), clip("acl_b", 4000, 7000)] }),
    "prj_al",
  );
  // 两条无重叠片段都推导到 A1。
  await expect(clipsInLane(page, 0)).toHaveCount(2);
  const b = clipButton(page, "acl_b");
  const before = (await b.boundingBox())!.x;
  // 时间轴总长 6000ms：把 acl_b（起点 4000）向左拖到 ≈1500ms，与 acl_a 重叠。
  const trackW = (await laneRows(page).first().boundingBox())!.width;
  await dragClip(page, b, ((1500 - 4000) / 6000) * trackW, 0);
  await expect(page.locator(".toast")).toContainText("音频不能重叠");
  // 回弹：位置回到拖前。
  await expect
    .poll(async () => (await b.boundingBox())!.x)
    .toBe(before);
});

test("纵向拖拽跨过泳道边界换轨：同刻跨轨允许并排渲染", async ({ page }) => {
  await openProject(
    page,
    baseProject({ audios: [clip("acl_a", 0, 6000)] }),
    "prj_al",
  );
  await expect(laneRows(page)).toHaveCount(1);
  const h = await laneHeight(page);
  // 纵向拖过一条泳道边界（水平不动）：片段落到 A2，A1 行空。
  await dragClip(page, clipButton(page, "acl_a"), 0, h + 4);
  await expect(laneRows(page)).toHaveCount(2);
  await expect(clipsInLane(page, 0)).toHaveCount(0);
  await expect(clipsInLane(page, 1)).toHaveCount(1);
  await expect(page.getByTestId("audio-lane-2")).toBeVisible();
});

test("纵向拖拽换轨固化 lane 字段（保存后 lane=1）", async ({ page }) => {
  await openProject(
    page,
    baseProject({ audios: [clip("acl_a", 0, 6000)] }),
    "prj_al",
  );
  const h = await laneHeight(page);
  await dragClip(page, clipButton(page, "acl_a"), 0, h + 4);
  await expect(clipsInLane(page, 1)).toHaveCount(1);
  const audios = (await saveAndRead(page)) as Array<{ id: string; lane?: number }>;
  expect(audios.find((a) => a.id === "acl_a")?.lane).toBe(1);
});

test("换轨落到已有同刻片段的泳道：回弹并 toast", async ({ page }) => {
  // A1、A2 各一条同刻片段：把 A2 的片段纵向拖回 A1 → 目标轨重叠 → 回弹。
  await openProject(
    page,
    baseProject({
      audios: [clip("acl_a", 0, 6000, 0), clip("acl_b", 0, 6000, 1)],
    }),
    "prj_al",
  );
  await expect(laneRows(page)).toHaveCount(2);
  const h = await laneHeight(page);
  const b = clipButton(page, "acl_b");
  const before = (await b.boundingBox())!.y;
  await dragClip(page, b, 0, -(h + 4));
  await expect(page.locator(".toast")).toContainText("音频不能重叠");
  await expect
    .poll(async () => (await b.boundingBox())!.y)
    .toBe(before);
  await expect(clipsInLane(page, 1)).toHaveCount(1);
});

// ------------------------------------------------------------- 上限守卫 ------

test("4 条泳道是渲染上限：占满后向下拖不开第 5 行", async ({ page }) => {
  // 四条同刻片段推导占满 A1–A4；拖最上层的 acl_d 向上 3.5 行 → 目标 A1 同刻
  // 重叠回弹，泳道行数始终 4，A5 标签不出现。
  await openProject(
    page,
    baseProject({
      audios: [clip("acl_a", 0, 6000), clip("acl_b", 0, 6000), clip("acl_c", 0, 6000), clip("acl_d", 0, 6000)],
    }),
    "prj_al",
  );
  await expect(laneRows(page)).toHaveCount(4);
  await expect(page.getByTestId("audio-lane-4")).toHaveText("A4");
  const h = await laneHeight(page);
  await dragClip(page, clipButton(page, "acl_d"), 0, -h * 3.5);
  await expect(page.locator(".toast")).toContainText("音频不能重叠");
  await expect(laneRows(page)).toHaveCount(4);
  await expect(page.getByTestId("audio-lane-5")).toHaveCount(0);
});

test("每场景 8 条上限：第 9 条混合导入被分流拦截并 toast", async ({ page }) => {
  // 植入 8 条首尾相接的片段（全推导到 A1），再导入 1 条 → 超上限拦截。
  const eight = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    clip(`acl_${i}`, i * 200, i * 200 + 100),
  );
  await openProject(page, baseProject({ audios: eight }), "prj_al");
  await expect(page.locator(".audio-clip")).toHaveCount(8);
  await page.getByLabel("导入媒体文件").setInputFiles([AMBIENCE_WAV]);
  await expect(page.locator(".toast")).toContainText(
    "音频未导入：每个场景最多 8 条音频片段。",
  );
  await expect(page.locator(".audio-clip")).toHaveCount(8);
});

// ---------------------------------------------------------------- 粘贴 ------

test("粘贴落跨泳道最早空位：同刻两轨占满时落 A3，且不写 lane 字段", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      audios: [clip("acl_a", 0, 6000, 0), clip("acl_b", 0, 6000, 1)],
    }),
    "prj_al",
  );
  await clipButton(page, "acl_a").click();
  await page.keyboard.press("Control+c");
  await seekToMs(page, 1000);
  await page.keyboard.press("Control+v");
  // A1/A2 在 1000ms 处已占满：最早空位是 A3 @1000。
  await expect(laneRows(page)).toHaveCount(3);
  await expect(clipsInLane(page, 2)).toHaveCount(1);
  const audios = (await saveAndRead(page)) as Array<{
    id: string;
    startMs: number;
    lane?: number;
  }>;
  const pasted = audios.find((a) => a.startMs === 1000 && a.id !== "acl_a");
  expect(pasted).toBeTruthy();
  // 粘贴落到 first-fit 自动轨：不固化 lane。
  expect(pasted!.lane).toBeUndefined();
});

test("粘贴补上条数上限：已有 8 条时粘贴被拒并 toast", async ({ page }) => {
  const eight = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    clip(`acl_${i}`, i * 200, i * 200 + 100),
  );
  await openProject(page, baseProject({ audios: eight }), "prj_al");
  await clipButton(page, "acl_0").click();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(page.locator(".toast")).toContainText(
    "每个场景最多 8 条音频片段。",
  );
  await expect(page.locator(".audio-clip")).toHaveCount(8);
});

// ------------------------------------------------------- 试玩 / 预览混音 ------

test("多泳道同刻命中：并行渲染 2 个未静音 audio；停用一条后剩 1 个", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      sourceAudio: true,
      audios: [clip("acl_a", 0, 6000, 0), clip("acl_b", 0, 6000, 1)],
    }),
    "prj_al",
  );
  await seekToMs(page, 3000);
  const audio = page.getByTestId("clip-audio");
  const unmuted = page.locator('[data-testid="clip-audio"][data-muted="false"]');
  const muted = page.locator('[data-testid="clip-audio"][data-muted="true"]');
  await expect(audio).toHaveCount(2);
  await expect(unmuted).toHaveCount(2);
  // 停用 A2 的片段：元素仍在但静音，未静音数 2 → 1。
  await openCtx(clipButton(page, "acl_b"), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "停用片段", exact: true })
    .click();
  await expect(audio).toHaveCount(2);
  await expect(unmuted).toHaveCount(1);
  await expect(muted).toHaveCount(1);
});

test("轨级静音作用于全部泳道：两条命中 audio 一齐静音", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      sourceAudio: true,
      audios: [clip("acl_a", 0, 6000, 0), clip("acl_b", 0, 6000, 1)],
    }),
    "prj_al",
  );
  await seekToMs(page, 3000);
  const audio = page.getByTestId("clip-audio");
  await expect(audio).toHaveCount(2);
  await page.getByTestId("track-mute-audio").click();
  const els = await audio.all();
  for (const el of els)
    await expect(el).toHaveJSProperty("muted", true);
  await page.getByTestId("track-mute-audio").click();
  for (const el of els) await expect(el).toHaveJSProperty("muted", false);
});

// ----------------------------------------------------------- 属性面板 --------

test("音频属性面板显示只读所在轨徽章，拖拽换轨后同步更新", async ({ page }) => {
  await openProject(
    page,
    baseProject({ audios: [clip("acl_a", 0, 6000)] }),
    "prj_al",
  );
  await clipButton(page, "acl_a").click();
  const badge = page.getByTestId("audio-lane-badge");
  await expect(badge).toContainText("所在轨：A1");
  const h = await laneHeight(page);
  await dragClip(page, clipButton(page, "acl_a"), 0, h + 4);
  await expect(badge).toContainText("所在轨：A2");
});

// ----------------------------------------------------------- 波纹删除 --------

test("波纹删除只影响同泳道：A1 后续左移，A2 同刻片段不动", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      audios: [
        clip("acl_a", 0, 2000, 0),
        clip("acl_b", 2100, 4100, 0),
        clip("acl_c", 0, 4000, 1),
      ],
    }),
    "prj_al",
  );
  page.once("dialog", (d) => void d.accept());
  await openCtx(clipButton(page, "acl_a"), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "波纹删除", exact: true })
    .click();
  await expect(page.locator(".audio-clip")).toHaveCount(2);
  const audios = (await saveAndRead(page)) as Array<{
    id: string;
    startMs: number;
  }>;
  // A1 的 acl_b 起点 2100 ≥ 被删终点 2000 → 左移 2000 到 100；A2 的 acl_c 不动。
  expect(audios.find((a) => a.id === "acl_b")?.startMs).toBe(100);
  expect(audios.find((a) => a.id === "acl_c")?.startMs).toBe(0);
});
