import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 时间轴基础交互补齐（wb/timeline-basics-2）验收：
 * - R1 最小片段时长守卫（MIN_CLIP_MS = 100ms）：裁剪下限收紧、分割任一侧不足即拒绝并 toast、
 *   历史"滑片"（<100ms）加 `.sliver` 警示描边且不做数据手术；
 * - R2 工具栏「向左裁剪 / 向右裁剪」：`tool-trim-in` / `tool-trim-out` 存在、禁用态可见且
 *   与 Q / W 走同一条命令通道（点击后片段区间变化与按快捷键一致）；
 * - R3 右键菜单全覆盖：字幕（编辑字幕 / 分割 / 删除）、音频（调整音量 / 分割 / 删除）、
 *   选择点（编辑选项 / 删除），删除走 confirm，左键行为零回归。
 * 与 `docs/测试与验收用例.md` 的映射：FR-004 / T-004（时间轴裁剪与分割）。
 * 既有 spec 仅更新被预授权、撞到 1ms → 100ms 语义的断言（见任务汇报清单），其余零修改。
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
const ruler = (page: Page) => page.getByTestId("timeline-ruler");
const videoClips = (page: Page) => page.locator(".video-clip");
const subtitleClips = (page: Page) => page.locator(".subtitle-clip");
const audioClips = (page: Page) => page.locator(".audio-clip");
const choiceMarkers = (page: Page) => page.locator(".choice-marker");
/** Inspector 的数值 / 文本字段（按 aria-label 精确定位）。 */
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const msOf = (text: string) => {
  const m = /(\d+):(\d+)\.(\d+)/.exec(text)!;
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};
const previewMs = async (page: Page) =>
  msOf(await page.getByTestId("preview-time").innerText());
/** 编辑器打开的「场景总时长」（毫秒），从面板底部的 a / b 文本取后者。 */
const totalMs = async (page: Page) =>
  msOf((await page.locator(".timeline-footer").innerText()).split("/").pop()!);
/** 写入一个项目并直接进入编辑器（自定义片段区间，保证命中判定可预期）。 */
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
 * 点击标尺把播放头定位到指定毫秒。
 * 播放头是 1px 细线 + 顶部 17px 命中块，`z-index:3` 覆盖标尺：贴住其 x 的点击会被拦下。
 * 因此（a）一律在标尺靠下的 y 点击，避开顶部命中块；（b）若当前播放头恰好贴住目标 x，
 * 先点一个远离的 x 把它挪开再点目标。比例以**当前**场景总时长为准（裁剪后总时长会变）。
 * 最后用预览时间断言校准。
 */
async function seekToMs(page: Page, ms: number) {
  const slider = page.getByRole("slider", { name: "播放位置" });
  const box = (await ruler(page).boundingBox())!;
  const y = box.height - 3;
  const total = Number(await slider.getAttribute("aria-valuemax")) || 1;
  const targetX = box.width * Math.min(1, ms / total);
  const curX = (await slider.boundingBox())?.x ?? -1e9;
  const hit = (x: number) =>
    ruler(page).click({ position: { x: Math.max(1, Math.min(box.width - 1, x)), y } });
  if (Math.abs(curX - (box.x + targetX)) < 4) {
    // 播放头贴住目标 x：先点到对侧挪开。
    await hit(targetX < box.width / 2 ? box.width - 8 : 8);
  }
  await hit(targetX);
  await expect.poll(() => previewMs(page)).toBe(ms);
}
/** 演示项目 + 一条自定义状态的基础骨架（单场景、指定区间）。 */
function baseProject(overrides: {
  videos?: unknown[];
  subtitles?: unknown[];
  audios?: unknown[];
  choices?: unknown[];
  assets?: unknown[];
}) {
  return {
    format: "storycut-prototype/1",
    id: "prj_tb2",
    name: "时间轴基础二",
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
          { id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 },
        ],
        subtitles: overrides.subtitles ?? [],
        audios: overrides.audios ?? [],
        choices: overrides.choices ?? [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
}

// ------------------------------------------------- R1 最小片段时长守卫 ------

test("R1 裁剪到剩 100ms 时不可再收：Q 把入点 clamp 到 outMs−100，再按不变", async ({
  page,
}) => {
  // 用两条片段让场景总长保持 12000ms：片段 A 被裁到 100ms 后场景仍是 12000ms，
  // 「再按一次不生效」才是在片段内部真实可点的场景，而不是落入只剩 100ms 的退化时间轴。
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 },
        { id: "vcl_b", assetId: "ast_v", inMs: 0, outMs: 6000 },
      ],
    }),
    "prj_tb2",
  );
  await videoClips(page).first().click();
  await seekToMs(page, 5900);
  await page.keyboard.press("q");
  const inMs = Number(await field(page, "源入点（ms）").inputValue());
  const outMs = Number(await field(page, "源出点（ms）").inputValue());
  expect(inMs).toBe(5900);
  expect(outMs - inMs).toBe(100);

  // 播放头移到 50ms（时间轴坐标，仍在此 100ms 片段内部）：再按 Q 不得裁到 <100ms。
  await seekToMs(page, 50);
  await page.keyboard.press("q");
  expect(Number(await field(page, "源入点（ms）").inputValue())).toBe(5900);
  expect(
    Number(await field(page, "源出点（ms）").inputValue()) -
      Number(await field(page, "源入点（ms）").inputValue()),
  ).toBe(100);
});

test("R1 裁剪到剩 100ms 时不可再收：W 把出点 clamp 到 inMs+100，再按不变", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 },
        { id: "vcl_b", assetId: "ast_v", inMs: 0, outMs: 6000 },
      ],
    }),
    "prj_tb2",
  );
  await videoClips(page).first().click();
  await seekToMs(page, 100);
  await page.keyboard.press("w");
  const inMs = Number(await field(page, "源入点（ms）").inputValue());
  const outMs = Number(await field(page, "源出点（ms）").inputValue());
  expect(outMs - inMs).toBe(100);

  // 播放头移到 50ms（仍在此 100ms 片段内部）：再按 W 不得继续收缩。
  await seekToMs(page, 50);
  await page.keyboard.press("w");
  expect(Number(await field(page, "源出点（ms）").inputValue())).toBe(outMs);
  expect(
    Number(await field(page, "源出点（ms）").inputValue()) -
      Number(await field(page, "源入点（ms）").inputValue()),
  ).toBe(100);
});

test("R1 拖拽裁剪也受 100ms 下限约束（trimIn / trimOut 走同一份 clipOps）", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  const clip = videoClips(page).first();
  const track = (await page.locator(".video-track").boundingBox())!;
  const msPerPx = 6000 / track.width;
  // 悬停露出右边条。
  await clip.hover();
  const handle = page.getByTestId("clip-handle-r").first();
  const hb = (await handle.boundingBox())!;
  // 一直往左拖到远超 100ms 的位置：松手后不得产生 <100ms 的片段。
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x - track.width * 0.6, hb.y + hb.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await clip.click();
  const inMs = Number(await field(page, "源入点（ms）").inputValue());
  const outMs = Number(await field(page, "源出点（ms）").inputValue());
  expect(outMs - inMs).toBeGreaterThanOrEqual(100);
  expect(msPerPx).toBeGreaterThan(0);
});

test("R1 分割任一侧 <100ms 被拒并 toast「片段太短，无法分割」", async ({ page }) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  await expect(videoClips(page)).toHaveCount(1);
  // 播放头 5950ms：后段只剩 50ms < 100ms → 不可分割。
  await seekToMs(page, 5950);
  await page.keyboard.press("Control+b");
  await expect(page.locator(".toast")).toContainText("片段太短，无法分割");
  await expect(videoClips(page)).toHaveCount(1);

  // 1150ms：前段 1150ms、后段 4850ms 都 ≥ 100ms → 可分割。
  await seekToMs(page, 1150);
  await page.keyboard.press("Control+b");
  await expect(videoClips(page)).toHaveCount(2);

  // 撤销一步复原。
  await page.keyboard.press("Control+z");
  await expect(videoClips(page)).toHaveCount(1);
});

test("R1 工具栏分割在两侧都 ≥100ms 时启用、一侧不足时禁用", async ({ page }) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  await expect(page.getByTestId("tool-split")).toBeDisabled();
  await seekToMs(page, 3000);
  await expect(page.getByTestId("tool-split")).toBeEnabled();
  await seekToMs(page, 5950);
  await expect(page.getByTestId("tool-split")).toBeDisabled();
  await seekToMs(page, 50);
  await expect(page.getByTestId("tool-split")).toBeDisabled();
});

test("R1 历史滑片（<100ms 片段）显示 .sliver 警示描边与 title，且不做数据手术", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 3000 },
        { id: "vcl_s", assetId: "ast_v", inMs: 3000, outMs: 3050 },
      ],
    }),
    "prj_tb2",
  );
  // 不删除、不修改：两条片段都还在；短的那条带 .sliver。
  await expect(videoClips(page)).toHaveCount(2);
  const sliver = videoClips(page).nth(1);
  await expect(sliver).toHaveClass(/sliver/);
  await expect(sliver).toHaveAttribute(
    "title",
    "片段过短（<100ms），建议删除或重新裁剪",
  );
  await expect(videoClips(page).first()).not.toHaveClass(/sliver/);
});

test("R1 字幕与音频的历史滑片同样带 .sliver", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      subtitles: [{ id: "sub_s", text: "滑", startMs: 1000, endMs: 1050 }],
      audios: [
        { id: "acl_s", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 50, volume: 0.2 },
      ],
    }),
    "prj_tb2",
  );
  await expect(subtitleClips(page).first()).toHaveClass(/sliver/);
  await expect(audioClips(page).first()).toHaveClass(/sliver/);
});

// ------------------------------------------------- R2 工具栏裁剪按钮 --------

test("R2 tool-trim-in / tool-trim-out 存在、中文提示、禁用态可见且 aria-disabled", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  const trimIn = page.getByTestId("tool-trim-in");
  const trimOut = page.getByTestId("tool-trim-out");
  await expect(trimIn).toBeVisible();
  await expect(trimOut).toBeVisible();
  await expect(trimIn).toHaveAttribute("aria-label", "向左裁剪");
  await expect(trimIn).toHaveAttribute("data-tip", "向左裁剪 Q");
  await expect(trimOut).toHaveAttribute("aria-label", "向右裁剪");
  await expect(trimOut).toHaveAttribute("data-tip", "向右裁剪 W");
  await expect(trimIn).toBeDisabled();
  await expect(trimOut).toBeDisabled();
  await expect(trimIn).toHaveAttribute("aria-disabled", "true");
  await seekToMs(page, 3000);
  await expect(trimIn).toBeEnabled();
  await expect(trimOut).toBeEnabled();
});

test("R2 点击 tool-trim-out 与按 W 同效：源出点与场景总时长都收到播放头", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  const clip = videoClips(page).first();
  await clip.click();
  await seekToMs(page, 3000);
  await page.getByTestId("tool-trim-out").click();
  // 单片段占满整轨时，像素宽度恒等于轨道宽（标尺随场景总时长重算），
  // 因此裁剪结果必须用「源出点」与「场景总时长」这两个真实数据断言。
  expect(Number(await field(page, "源出点（ms）").inputValue())).toBe(3000);
  expect(await totalMs(page)).toBe(3000);

  // 撤销后用快捷键 W 做同一件事，得到完全相同的出点与总时长。
  await page.keyboard.press("Control+z");
  await expect.poll(() => totalMs(page)).toBe(6000);
  await seekToMs(page, 3000);
  await page.keyboard.press("w");
  expect(Number(await field(page, "源出点（ms）").inputValue())).toBe(3000);
  expect(await totalMs(page)).toBe(3000);
});

test("R2 点击 tool-trim-in 与按 Q 同效：入点裁到播放头", async ({ page }) => {
  await openProject(
    page,
    baseProject({ videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }] }),
    "prj_tb2",
  );
  const clip = videoClips(page).first();
  await clip.click();
  await seekToMs(page, 2000);
  await page.getByTestId("tool-trim-in").click();
  expect(Number(await field(page, "源入点（ms）").inputValue())).toBe(2000);

  await page.keyboard.press("Control+z");
  await seekToMs(page, 2000);
  await page.keyboard.press("q");
  expect(Number(await field(page, "源入点（ms）").inputValue())).toBe(2000);
});

// ------------------------------------------------- R3 右键菜单全覆盖 --------

/**
 * 打开某一类片段菜单（右键）。点击点要避开播放头的命中区：播放头是 1px 细线（全高）
 * 加顶部 17px 命中块。所以在片段**靠下的 y** 右键，且 x 取片段框内离播放头较远的一侧。
 */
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

test("R3 字幕右键：三项可用；分割把字幕一分为二；删除经 confirm", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      subtitles: [{ id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 }],
    }),
    "prj_tb2",
  );
  await expect(subtitleClips(page)).toHaveCount(1);
  // 播放头先移到字幕内部（3000ms），避免左缘被播放头竖线遮挡。
  await seekToMs(page, 3000);
  await openCtx(subtitleClips(page).first(), page);
  const menu = page.getByRole("menu", { name: "字幕操作" });
  await expect(menu).toBeVisible();
  for (const label of ["编辑字幕", "分割", "删除片段"])
    await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();

  // 「编辑字幕」聚焦属性面板的字幕文本输入。
  await menu.getByRole("menuitem", { name: "编辑字幕", exact: true }).click();
  await expect(field(page, "字幕文本")).toBeFocused();

  // 分割：播放头 3000ms 位于 1000–5000 内部且两侧各 ≥100ms。
  await openCtx(subtitleClips(page).first(), page);
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "分割", exact: true })
    .click();
  await expect(subtitleClips(page)).toHaveCount(2);

  // 删除经 confirm：取消不动、确认后移除。
  await openCtx(subtitleClips(page).first(), page);
  page.once("dialog", (d) => void d.dismiss());
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "删除片段", exact: true })
    .click();
  await expect(subtitleClips(page)).toHaveCount(2);
  await openCtx(subtitleClips(page).first(), page);
  page.once("dialog", (d) => void d.accept());
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "删除片段", exact: true })
    .click();
  await expect(subtitleClips(page)).toHaveCount(1);
});

test("R3 字幕右键「分割」在距端点 <100ms 时禁用并给出说明", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      subtitles: [{ id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 }],
    }),
    "prj_tb2",
  );
  // 播放头 1050ms：距起点仅 50ms < 100ms → 分割禁用。
  await seekToMs(page, 1050);
  await openCtx(subtitleClips(page).first(), page);
  const split = page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "分割", exact: true });
  await expect(split).toHaveAttribute("aria-disabled", "true");
  await expect(split).toHaveAttribute(
    "title",
    "播放头需位于片段内部（距两端至少 100ms）才能分割",
  );
});

test("R3 音频右键：调整音量聚焦属性面板音量字段；分割一分为二；删除经 confirm", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
      ],
    }),
    "prj_tb2",
  );
  await seekToMs(page, 3000);
  await openCtx(audioClips(page).first(), page);
  const menu = page.getByRole("menu", { name: "音频片段操作" });
  await expect(menu).toBeVisible();
  for (const label of ["调整音量", "分割", "删除片段"])
    await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
  await menu.getByRole("menuitem", { name: "调整音量", exact: true }).click();
  await expect(field(page, "音频音量（0～1）")).toBeFocused();

  // 分割：播放头 3000ms，两段各 3000ms ≥ 100ms。
  await openCtx(audioClips(page).first(), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "分割", exact: true })
    .click();
  await expect(audioClips(page)).toHaveCount(2);

  // 删除经 confirm。
  await openCtx(audioClips(page).first(), page);
  page.once("dialog", (d) => void d.accept());
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "删除片段", exact: true })
    .click();
  await expect(audioClips(page)).toHaveCount(1);
});

test("R3 音频右键「分割」在 100ms 守卫下行为正确：贴端点禁用、正常点击不产生滑片", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
      ],
    }),
    "prj_tb2",
  );
  // 播放头 5950ms：后段仅 50ms → 菜单项禁用。
  await seekToMs(page, 5950);
  await openCtx(audioClips(page).first(), page);
  await expect(
    page
      .getByRole("menu", { name: "音频片段操作" })
      .getByRole("menuitem", { name: "分割", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(audioClips(page)).toHaveCount(1);

  // 3000ms 处正常分割 → 两段；每段都不带 sliver。
  await page.keyboard.press("Escape");
  await seekToMs(page, 3000);
  await openCtx(audioClips(page).first(), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "分割", exact: true })
    .click();
  await expect(audioClips(page)).toHaveCount(2);
  await expect(page.locator(".audio-clip.sliver")).toHaveCount(0);
});

test("R3 选择点右键：编辑选项打开属性面板对应区块；删除经 confirm 删除整个选择点", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      choices: [
        {
          id: "cho_a",
          atMs: 3000,
          prompt: "要开门吗？",
          branches: [
            { id: "bra_a", text: "开门", target: null, condition: null, actions: [] },
          ],
        },
      ],
    }),
    "prj_tb2",
  );
  await expect(choiceMarkers(page)).toHaveCount(1);
  await openCtx(choiceMarkers(page).first(), page);
  const menu = page.getByRole("menu", { name: "选择点操作" });
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "编辑选项", exact: true }),
  ).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "删除片段", exact: true }),
  ).toBeVisible();

  // 「编辑选项」选中该选择点（属性面板切到「选择点属性」）并聚焦「选择提示」。
  await menu.getByRole("menuitem", { name: "编辑选项", exact: true }).click();
  await expect(page.locator(".panel-heading", { hasText: "选择点属性" })).toBeVisible();
  await expect(field(page, "选择提示")).toBeFocused();

  // 删除经 confirm。
  await openCtx(choiceMarkers(page).first(), page);
  page.once("dialog", (d) => void d.accept());
  await page
    .getByRole("menu", { name: "选择点操作" })
    .getByRole("menuitem", { name: "删除片段", exact: true })
    .click();
  await expect(choiceMarkers(page)).toHaveCount(0);
});

test("R3 左键行为零回归：字幕 / 音频 / 选择点左键仍是选中（不弹菜单）", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [{ id: "vcl_a", assetId: "ast_v", inMs: 0, outMs: 6000 }],
      subtitles: [{ id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 }],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
      ],
      choices: [{ id: "cho_a", atMs: 3000, prompt: "要开门吗？", branches: [] }],
    }),
    "prj_tb2",
  );
  // 从片段左侧按下，避开停在 0ms 的播放头。
  await subtitleClips(page).first().click({ position: { x: 20, y: 8 } });
  await expect(subtitleClips(page).first()).toHaveClass(/selected/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await audioClips(page).first().click({ position: { x: 20, y: 8 } });
  await expect(audioClips(page).first()).toHaveClass(/selected/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await choiceMarkers(page).first().click();
  await expect(choiceMarkers(page).first()).toHaveClass(/selected/);
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test("R3 演示项目走查：字幕 / 音频 / 选择点右键菜单均可打开（真实数据）", async ({
  page,
}) => {
  await openDemo(page);
  // 《示例影游》走廊场景（scn_hall，28s）：2 条字幕（2000–9000 /
  // 13000–21000）+ 1 条音频（0–28000）+ 1 个选择点（24000）——
  // 互不重叠，三类右键菜单都能精确打开。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "走廊" })
    .first()
    .click();
  await expect(subtitleClips(page)).toHaveCount(2);
  await expect(audioClips(page)).toHaveCount(1);
  await expect(choiceMarkers(page)).toHaveCount(1);
  // 字幕 / 音频走 openCtx（自动避开播放头）；选择点 marker 带 prompt 长文本
  // 且位于轨道 86% 处、右缘超出可视区，改点其左缘内侧（播放头在 0，无遮挡）。
  await openCtx(subtitleClips(page).first(), page);
  await expect(page.getByRole("menu", { name: "字幕操作" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await openCtx(audioClips(page).first(), page);
  await expect(page.getByRole("menu", { name: "音频片段操作" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  const markerBox = (await choiceMarkers(page).first().boundingBox())!;
  await choiceMarkers(page).first().click({
    button: "right",
    position: { x: 10, y: markerBox.height / 2 },
  });
  await expect(page.getByRole("menu", { name: "选择点操作" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
});
