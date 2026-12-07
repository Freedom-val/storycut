import { test, expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";

/**
 * 视频片段「分离音频」（剪映同款，audio-detach）。
 *
 * - `Video.muted` 可选字段：静音后画面照常播放、video 元素不再出声；旧数据
 *   无此字段照常加载；不提供「取消静音」入口，还原用撤销。
 * - 右键「分离音频」：同起点 / 同素材窗口（startMs/inMs/outMs 全同，volume 1.0）
 *   于 first-fit 空闲泳道创建音频片段，assetId 指向同一视频素材（文件进
 *   `<audio>` 即可播放其音轨）；视频片段同时置 muted；一次编辑事务提交。
 * - 可用性守卫：素材无真实文件（演示元数据）置灰并说明；音频已达每场景 8 条
 *   上限、或四条泳道同窗口都已占满时禁用并注明原因。
 * - 试玩 / 预览：分离出的声音走既有音频泳道混音链路（多 audio 并行播放）。
 */

const ASSETS_DIR = path.resolve(process.cwd(), "fixtures/golden-door/assets");
const DOOR_MP4 = path.join(ASSETS_DIR, "ast_door.mp4");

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
const openDemo = (page: Page) =>
  page.getByRole("button", { name: "打开演示项目", exact: true }).click();
/** 直接写入一个项目并进入编辑器。 */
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
/** 单场景骨架：一条带真实文件（source）的视频素材 + 一条普通音频素材。 */
function baseProject(overrides: { audios?: unknown[] }) {
  return {
    format: "storycut-prototype/1",
    id: "prj_ad",
    name: "分离音频",
    revision: 1,
    savedAt: "2026-10-24T00:00:00.000Z",
    entry: "scn_a",
    assets: [
      {
        id: "ast_v",
        name: "甲.mp4",
        type: "video",
        durationMs: 12000,
        source: "甲.mp4",
      },
      { id: "ast_a", name: "环境音.wav", type: "audio", durationMs: 12000, art: "audio" },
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
/** 右键视频片段并点击「分离音频」。 */
async function detach(page: Page) {
  await openCtx(page.locator(".video-clip").first(), page);
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  await menu
    .getByRole("menuitem", { name: "分离音频", exact: true })
    .click();
}
/** 保存并读回植入项目（prj_ad）的场景数据。 */
const saveAndRead = async (page: Page) => {
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  return page.evaluate(() => {
    const projects = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1") ?? "[]",
    );
    const p = projects.find((x: { id: string }) => x.id === "prj_ad");
    return p?.scenes[0] ?? null;
  });
};

// ------------------------------------------------------------- 分离主流程 ------

test("导入真实视频 → 分离音频：同窗口同素材落 A1、视频静音角标、audio 元素就位", async ({
  page,
}) => {
  // 新建空项目 → 场景列表导入 ast_door.mp4（视频自动建场景、素材带真实文件）。
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("分离主流程");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page.getByLabel("导入媒体文件").setInputFiles([DOOR_MP4]);
  await expect(page.locator(".scene-list-item")).toHaveCount(1);
  await expect(page.locator(".video-clip")).toHaveCount(1);

  await detach(page);
  const toast = page.locator(".toast");
  await expect(toast).toContainText("已分离音频到 A1，原视频已静音");

  // 音频片段落在 A1 泳道，与视频同窗口（左缘对齐视频左缘）。
  await expect(page.getByTestId("audio-lane-1")).toBeVisible();
  const audioClip = page.locator(".audio-lane-row[data-lane='0'] .audio-clip");
  await expect(audioClip).toHaveCount(1);
  const videoBox = (await page.locator(".video-clip").first().boundingBox())!;
  const audioBox = (await audioClip.boundingBox())!;
  expect(Math.abs(audioBox.x - videoBox.x)).toBeLessThan(2);
  expect(Math.abs(audioBox.width - videoBox.width)).toBeLessThan(2);
  // 视频片段带静音角标（与停用灰化区分）；带真实文件的 <video> 元素同步静音。
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(1);
  await expect(page.locator("video.clip-video")).toHaveJSProperty("muted", true);
  // 播放头在 0 处命中分离片段：页面出现指向该素材的 audio 元素。
  await expect(page.getByTestId("clip-audio")).toHaveCount(1);
  const src = await page.getByTestId("clip-audio").getAttribute("src");
  expect(src && src.length > 0).toBe(true);

  // 数据侧：音频引用同一视频素材、窗口与视频全同、volume 1.0、固化 lane 0；
  // 视频置 muted。
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const stored = await page.evaluate(() => {
    const projects = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1") ?? "[]",
    );
    const p = projects.find((x: { name: string }) => x.name === "分离主流程");
    const sc = p.scenes[0];
    return { assets: p.assets.map((a: { id: string }) => a.id), sc };
  });
  const sc = stored.sc as {
    videos: Array<{ assetId: string; startMs: number; inMs: number; outMs: number; muted?: boolean }>;
    audios: Array<{ assetId: string; startMs: number; inMs: number; outMs: number; volume: number; lane?: number }>;
  };
  const video = sc.videos[0];
  const audio = sc.audios[0];
  expect(audio.assetId).toBe(video.assetId);
  expect(stored.assets).toContain(audio.assetId);
  expect(audio.startMs).toBe(video.startMs);
  expect(audio.inMs).toBe(video.inMs);
  expect(audio.outMs).toBe(video.outMs);
  expect(audio.volume).toBe(1);
  expect(audio.lane).toBe(0);
  expect(video.muted).toBe(true);
});

test("撤销一步同时还原两者，重做对称恢复", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ad");
  await detach(page);
  await expect(page.locator(".audio-clip")).toHaveCount(1);
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(1);

  // 一次编辑事务：撤销一步，音频片段与视频静音一起消失。
  await page.keyboard.press("Control+z");
  await expect(page.locator(".audio-clip")).toHaveCount(0);
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(0);
  // 重做对称恢复。
  await page.keyboard.press("Control+y");
  await expect(page.locator(".audio-clip")).toHaveCount(1);
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(1);
});

// ------------------------------------------------------------ 可用性守卫 ------

test("演示项目（元数据素材）：菜单项置灰并注明没有真实音轨", async ({ page }) => {
  await openDemo(page);
  await expect(page.locator(".video-clip").first()).toBeVisible();
  await openCtx(page.locator(".video-clip").first(), page);
  const item = page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "分离音频", exact: true });
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item).toHaveAttribute("title", "演示素材没有真实音轨");
});

test("场景音频已达 8 条上限：菜单禁用并说明", async ({ page }) => {
  const eight = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
    id: `acl_${i}`,
    assetId: "ast_a",
    startMs: i * 200,
    inMs: 0,
    outMs: 100,
    volume: 0.25,
  }));
  await openProject(page, baseProject({ audios: eight }), "prj_ad");
  await openCtx(page.locator(".video-clip").first(), page);
  const item = page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "分离音频", exact: true });
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item).toHaveAttribute("title", "每个场景最多 8 条音频片段");
});

test("四条泳道同窗口已占满（未达条数上限）：菜单禁用并说明", async ({ page }) => {
  // 四条互相同刻的音频占满 A1–A4 [0,6000)，条数 4 < 8，但同窗口无空闲泳道。
  const four = [0, 1, 2, 3].map((i) => ({
    id: `acl_${i}`,
    assetId: "ast_a",
    startMs: 0,
    inMs: 0,
    outMs: 6000,
    volume: 0.25,
    lane: i,
  }));
  await openProject(page, baseProject({ audios: four }), "prj_ad");
  await openCtx(page.locator(".video-clip").first(), page);
  const item = page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "分离音频", exact: true });
  await expect(item).toHaveAttribute("aria-disabled", "true");
  await expect(item).toHaveAttribute("title", "四条泳道该时段都已占满");
});

// --------------------------------------------------------- 分离片段独立性 ------

test("分离出的片段可独立调音量，视频保持静音", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ad");
  await detach(page);
  // 分离完成后自动选中新音频片段：属性面板改音量。
  await expect(page.getByTestId("audio-lane-badge")).toBeVisible();
  await page.getByLabel("音频音量（0～1）").fill("0.4");
  await page.keyboard.press("Enter");
  const sc = (await saveAndRead(page)) as {
    videos: Array<{ muted?: boolean }>;
    audios: Array<{ volume: number; assetId: string }>;
  };
  expect(sc.audios).toHaveLength(1);
  expect(sc.audios[0].volume).toBeCloseTo(0.4, 5);
  expect(sc.audios[0].assetId).toBe("ast_v");
  expect(sc.videos[0].muted).toBe(true);
});

test("删除分离片段不影响视频（保持静音），视频元素不再出声", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ad");
  await detach(page);
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(1);
  // 删除音频片段（经 confirm）：视频保持 muted，角标仍在。
  page.once("dialog", (d) => void d.accept());
  await openCtx(page.locator(".audio-clip").first(), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "删除片段", exact: true })
    .click();
  await expect(page.locator(".audio-clip")).toHaveCount(0);
  await expect(page.getByTestId("clip-muted-badge")).toHaveCount(1);
  const sc = (await saveAndRead(page)) as {
    videos: Array<{ muted?: boolean }>;
    audios: unknown[];
  };
  expect(sc.audios).toHaveLength(0);
  expect(sc.videos[0].muted).toBe(true);
});
