import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 停用片段、轨头开关（静音 / 隐藏 / 锁定）与磁性吸附开关（wb/track-switches）。
 *
 * - R1 停用片段（对齐剪映「停用片段 V」）：视频停用后播放跳过（黑场），字幕停用后
 *   预览不显示，音频停用后静音；三类右键菜单首项「停用片段 / 启用片段」；V 键切换
 *   选中片段；停用片段加 `.disabled-clip` 灰化与 title。
 * - R2 轨头开关：音频轨静音、字幕轨隐藏、三轨锁定；锁定后拖动 / 裁剪被拒、右键编辑
 *   项禁用并注明「轨道已锁定」；开关是会话级视图态（重载回默认）。
 * - R3 磁性吸附开关：工具栏磁铁 toggle，关闭后拖动不再出现 `.snap-guide`，开启恢复。
 *
 * 与 `docs/原型说明.md` 的「停用片段与轨头开关」一节对应。
 */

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

const openDemo = (page: Page) =>
  page.getByRole("button", { name: "打开演示项目", exact: true }).click();
const videoClips = (page: Page) => page.locator(".video-clip");
const subtitleClips = (page: Page) => page.locator(".subtitle-clip");
const audioClips = (page: Page) => page.locator(".audio-clip");
const msOf = (text: string) => {
  const m = /(\d+):(\d+)\.(\d+)/.exec(text)!;
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};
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
/** 单场景骨架：默认一条视频（0–6000）、一条字幕（1000–4000）、一条音频（0–6000）。 */
function baseProject(overrides: {
  videos?: unknown[];
  subtitles?: unknown[];
  audios?: unknown[];
  assets?: unknown[];
}) {
  return {
    format: "storycut-prototype/1",
    id: "prj_ts",
    name: "轨道开关",
    revision: 1,
    savedAt: "2026-10-11T00:00:00.000Z",
    entry: "scn_a",
    assets: overrides.assets ?? [
      { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
      { id: "ast_a", name: "环境音.wav", type: "audio", durationMs: 12000, art: "audio" },
    ],
    scenes: [
      {
        id: "scn_a",
        name: "甲",
        art: "fog",
        videos: overrides.videos ?? [
          { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
        ],
        subtitles: overrides.subtitles ?? [],
        audios: overrides.audios ?? [],
        choices: [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
}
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
    .poll(async () =>
      msOf(await page.getByTestId("preview-time").innerText()),
    )
    .toBe(ms);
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

// --------------------------------------------------------- R1 停用片段 ------

test("R1 视频右键停用：灰化 + 预览黑场；启用后恢复画面", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ts");
  const clip = videoClips(page).first();
  // 播放头移进片段内部。
  await seekToMs(page, 3000);
  await expect(page.locator(".preview-screen .gap-screen")).toHaveCount(0);

  await openCtx(clip, page);
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  await expect(
    menu.getByRole("menuitem", { name: "停用片段", exact: true }),
  ).toBeVisible();
  await menu.getByRole("menuitem", { name: "停用片段", exact: true }).click();

  // 灰化：加 `.disabled-clip`；预览该时刻显示黑场占位。
  await expect(clip).toHaveClass(/disabled-clip/);
  await expect(clip).toHaveAttribute("title", /已停用/);
  await expect(page.locator(".preview-screen .gap-screen")).toBeVisible();

  // 再次右键：文案切换为「启用片段」，点击后恢复画面。
  await openCtx(clip, page);
  await expect(
    page
      .getByRole("menu", { name: "视频片段操作" })
      .getByRole("menuitem", { name: "启用片段", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "启用片段", exact: true })
    .click();
  await expect(clip).not.toHaveClass(/disabled-clip/);
  await expect(page.locator(".preview-screen .gap-screen")).toHaveCount(0);
});

test("R1 字幕停用后预览不显示该字幕；启用后恢复", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      subtitles: [{ id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 }],
    }),
    "prj_ts",
  );
  await seekToMs(page, 3000);
  const preview = page.getByTestId("preview-subtitle");
  await expect(preview).toContainText("有人在门外。");

  await openCtx(subtitleClips(page).first(), page);
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "停用片段", exact: true })
    .click();
  await expect(subtitleClips(page).first()).toHaveClass(/disabled-clip/);
  await expect(preview).not.toContainText("有人在门外。");

  // 右键「启用片段」恢复。
  await openCtx(subtitleClips(page).first(), page);
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "启用片段", exact: true })
    .click();
  await expect(preview).toContainText("有人在门外。");
});

test("R1 音频停用后播放静音（audio 元素 muted）", async ({ page }) => {
  // 用带 source 的音频素材，让 ClipScreen 渲染真实 <audio>（本地导入素材才有媒体）。
  await openProject(
    page,
    baseProject({
      assets: [
        { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
        {
          id: "ast_a",
          name: "环境音.wav",
          type: "audio",
          durationMs: 12000,
          art: "audio",
          source: "环境音.wav",
        },
      ],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
      ],
    }),
    "prj_ts",
  );
  await seekToMs(page, 3000);
  // 未停用：覆盖中且未静音时，audio 元素存在且 muted=false（媒体可能尚未加载）。
  const audio = page.getByTestId("clip-audio");
  await expect(audio).toHaveCount(1);
  await expect(audio).toHaveJSProperty("muted", false);

  // 停用音频片段：audio 元素 muted=true（不发声）。
  await openCtx(audioClips(page).first(), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "停用片段", exact: true })
    .click();
  await expect(audioClips(page).first()).toHaveClass(/disabled-clip/);
  await expect(audio).toHaveJSProperty("muted", true);
});

test("R1 V 键切换选中片段的停用状态", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ts");
  const clip = videoClips(page).first();
  await clip.click();
  await expect(clip).toHaveClass(/selected/);

  await page.keyboard.press("v");
  await expect(clip).toHaveClass(/disabled-clip/);
  await page.keyboard.press("v");
  await expect(clip).not.toHaveClass(/disabled-clip/);
});

test("R1 焦点在输入框内时 V 键不触发停用", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ts");
  const clip = videoClips(page).first();
  await clip.click();
  // 聚焦属性面板的「起点（ms）」输入框，输入字母 v 不应触发停用。
  await page.getByLabel("起点（ms）", { exact: true }).focus();
  await page.keyboard.press("v");
  await expect(clip).not.toHaveClass(/disabled-clip/);
});

// ------------------------------------------------- R2 轨头开关（静音/隐藏/锁定）----

test("R2 音频轨静音：试玩 / 预览该轨全部音频不发声（轨级优先于片段级）", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      assets: [
        { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
        {
          id: "ast_a",
          name: "环境音.wav",
          type: "audio",
          durationMs: 12000,
          art: "audio",
          source: "环境音.wav",
        },
      ],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
      ],
    }),
    "prj_ts",
  );
  await seekToMs(page, 3000);
  const mute = page.getByTestId("track-mute-audio");
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  // 轨级静音：启用中的音频也无声。
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("clip-audio")).toHaveJSProperty("muted", true);
  // 取消静音恢复。
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("clip-audio")).toHaveJSProperty("muted", false);
});

test("R2 字幕轨隐藏：预览无字幕；取消隐藏恢复", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      subtitles: [{ id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 }],
    }),
    "prj_ts",
  );
  await seekToMs(page, 3000);
  const hide = page.getByTestId("track-hide-subtitles");
  await expect(hide).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("preview-subtitle")).toContainText("有人在门外。");

  await hide.click();
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("preview-subtitle")).not.toContainText("有人在门外。");

  await hide.click();
  await expect(page.getByTestId("preview-subtitle")).toContainText("有人在门外。");
});

test("R2 视频轨锁定：拖动被拒、右键编辑项禁用并注明「轨道已锁定」", async ({
  page,
}) => {
  await openProject(page, baseProject({}), "prj_ts");
  const clip = videoClips(page).first();
  const before = (await clip.boundingBox())!.x;

  const lock = page.getByTestId("track-lock-video");
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");

  // 拖动被拒：位置不变。
  const b = (await clip.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 180, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  expect((await clip.boundingBox())!.x).toBe(before);

  // 右键：菜单可打开，但编辑项禁用并注明「轨道已锁定」。
  await openCtx(clip, page);
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  await expect(menu.getByRole("menuitem", { name: "停用片段", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu.getByRole("menuitem", { name: "删除片段", exact: true })).toHaveAttribute(
    "title",
    "轨道已锁定",
  );
});

test("R2 轨级开关是会话态：重载后回到默认（全部关闭）", async ({ page }) => {
  await openProject(page, baseProject({}), "prj_ts");
  await page.getByTestId("track-mute-audio").click();
  await page.getByTestId("track-lock-video").click();
  await expect(page.getByTestId("track-mute-audio")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await ruler(page).waitFor();
  await expect(page.getByTestId("track-mute-audio")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(page.getByTestId("track-lock-video")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

// --------------------------------------------------------- R3 吸附开关 ------

test("R3 吸附开关：关闭后拖动不再出现参考线，开启后恢复", async ({ page }) => {
  const snapToggle = page.getByTestId("snap-toggle");
  /** 演示项目中把字幕右缘拖到距选择点（5000ms）约 5px 处（< 8px 吸附阈值）。 */
  const dragEdgeNearChoice = async () => {
    const sub = subtitleClips(page).first();
    const trackBox = (await page.locator(".video-track").boundingBox())!;
    // 选择点 atMs = 5000、时长 6000ms → 内容区比例 5/6。
    const choiceX = trackBox.x + (trackBox.width * 5) / 6;
    const box = (await sub.boundingBox())!;
    const from = { x: box.x + box.width - 3, y: box.y + box.height / 2 };
    const to = { x: choiceX - 5, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, from.y);
    await page.mouse.move(to.x, to.y);
  };

  // 默认开启。开启态：靠近目标出现参考线，松手消失。
  await openDemo(page);
  await expect(snapToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
  await dragEdgeNearChoice();
  await expect(page.getByTestId("snap-guide")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);

  // 关闭吸附后重来（先回首页再打开演示项目，回到原始状态）：靠近目标不出现参考线。
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await openDemo(page);
  await expect(snapToggle).toHaveAttribute("aria-pressed", "true");
  await snapToggle.click();
  await expect(snapToggle).toHaveAttribute("aria-pressed", "false");
  await dragEdgeNearChoice();
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
});
