import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 片段剪贴板 / 属性复制粘贴 / 波纹删除（wb/clipboard-ripple）验收：
 * - R1 复制 / 剪切 / 粘贴到播放头：视频粘贴用 firstFreeStart 落进播放头处空隙、
 *   字段（含停用类自定义字段）随快照保留；剪切 = 复制 + 删除、粘贴一次 edit()
 *   一条撤销；字幕粘贴遇重叠自动右移到首个不重叠位置；剪贴板跨项目清空。
 * - R2 音频属性复制 / 粘贴（本期只有音量）：字幕 / 视频菜单两项禁用预留。
 * - R3 波纹删除：同轨后续片段左移闭合空隙、撤销复原；Shift+Delete 波纹删除；
 *   普通 Delete 保留空隙（现状）。
 * 与 docs/原型说明.md「剪贴板与波纹删除」一节对应。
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

const videoClips = (page: Page) => page.locator(".video-clip");
const subtitleClips = (page: Page) => page.locator(".subtitle-clip");
const audioClips = (page: Page) => page.locator(".audio-clip");
/** Inspector 的数值 / 文本字段（按 aria-label 精确定位）。 */
const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });
const toast = (page: Page) => page.locator(".toast");

/** 写入一个项目并直接进入编辑器（自定义片段区间，保证落位判定可预期）。 */
async function openProject(page: Page, project: unknown, id: string) {
  await page.addInitScript(
    (data: { project: string; id: string }) => {
      localStorage.setItem("storycut.prototype.projects.v1", data.project);
      sessionStorage.setItem("storycut.active", data.id);
    },
    { project: JSON.stringify([project]), id },
  );
  await page.reload();
  await page.getByTestId("timeline-ruler").waitFor();
}

/**
 * 点击标尺把播放头定位到指定毫秒（口径与 timeline-basics-2 相同）：
 * 在标尺靠下的 y 点击避开播放头顶部命中块；播放头贴住目标 x 时先挪开再点。
 */
async function seekToMs(page: Page, ms: number) {
  const slider = page.getByRole("slider", { name: "播放位置" });
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  const y = box.height - 3;
  const total = Number(await slider.getAttribute("aria-valuemax")) || 1;
  const targetX = box.width * Math.min(1, ms / total);
  const curX = (await slider.boundingBox())?.x ?? -1e9;
  const hit = (x: number) =>
    ruler.click({
      position: { x: Math.max(1, Math.min(box.width - 1, x)), y },
    });
  if (Math.abs(curX - (box.x + targetX)) < 4) {
    await hit(targetX < box.width / 2 ? box.width - 8 : 8);
  }
  await hit(targetX);
  const preview = page.getByTestId("preview-time");
  await expect
    .poll(async () => {
      const m = /(\d+):(\d+)\.(\d+)/.exec(await preview.innerText())!;
      return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
    })
    .toBe(ms);
}

/**
 * 打开某一类片段菜单（右键）。点击点避开播放头的命中区（1px 细线 + 顶部
 * 17px 命中块）：在片段靠下的 y 右键，x 取片段框内离播放头较远的一侧。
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

/** 演示项目 + 一条自定义状态的基础骨架（单场景、指定区间）。 */
function baseProject(overrides: {
  videos?: unknown[];
  subtitles?: unknown[];
  audios?: unknown[];
}) {
  return {
    format: "storycut-prototype/1",
    id: "prj_clip",
    name: "剪贴板与波纹",
    revision: 1,
    savedAt: "2026-10-11T00:00:00.000Z",
    entry: "scn_a",
    assets: [
      { id: "ast_v", name: "甲.mp4", type: "video", durationMs: 12000, art: "fog" },
      { id: "ast_w", name: "乙.mp4", type: "video", durationMs: 12000, art: "desk" },
      { id: "ast_a", name: "环境音.wav", type: "audio", durationMs: 12000, art: "audio" },
    ],
    scenes: [
      {
        id: "scn_a",
        name: "甲",
        art: "fog",
        videos: overrides.videos ?? [],
        subtitles: overrides.subtitles ?? [],
        audios: overrides.audios ?? [],
        choices: [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
}

// ------------------------------------------------- R1 片段剪贴板 ----------

test("R1 复制视频→粘贴：落在播放头处空隙，字段与停用状态随快照保留", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        // `disabled` 是模型之外的停用类自定义字段：验证整段深拷贝不丢字段。
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000, disabled: true },
        { id: "vcl_b", assetId: "ast_w", startMs: 14000, inMs: 0, outMs: 4000 },
      ],
    }),
    "prj_clip",
  );
  // 复制第一段（0–6000）。
  await openCtx(videoClips(page).first(), page);
  await page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "复制", exact: true })
    .click();
  // 播放头移进 6000–14000 的空隙中段（7000），再从视频片段菜单粘贴。
  await seekToMs(page, 7000);
  await openCtx(videoClips(page).first(), page);
  await page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "粘贴到播放头", exact: true })
    .click();
  await expect(videoClips(page)).toHaveCount(3);
  // 新片段自动选中：起点 = 播放头 7000，源入 / 出点与素材引用原样保留。
  expect(Number(await field(page, "起点（ms）").inputValue())).toBe(7000);
  expect(Number(await field(page, "源入点（ms）").inputValue())).toBe(0);
  expect(Number(await field(page, "源出点（ms）").inputValue())).toBe(6000);
  await expect(toast(page)).toContainText("已粘贴");
  // 保存后读盘：新 id、停用类字段随快照保留。
  await page.keyboard.press("Control+s");
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("storycut.prototype.projects.v1")!),
  );
  const pasted = stored[0].scenes[0].videos.find(
    (v: { startMs: number }) => v.startMs === 7000,
  );
  expect(pasted.disabled).toBe(true);
  expect(pasted.assetId).toBe("ast_v");
  expect(pasted.id).not.toBe("vcl_a");
  expect(pasted.inMs).toBe(0);
  expect(pasted.outMs).toBe(6000);
  // 粘贴 = 一次 edit()：撤销一步，新片段消失。
  await page.keyboard.press("Control+z");
  await expect(videoClips(page)).toHaveCount(2);
});

test("R1 剪切字幕：原片段消失，Ctrl+V 粘贴落回播放头（一次撤销）", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 12000 },
      ],
      subtitles: [
        { id: "sub_a", text: "有人在门外。", startMs: 1000, endMs: 5000 },
      ],
    }),
    "prj_clip",
  );
  await seekToMs(page, 3000);
  await openCtx(subtitleClips(page).first(), page);
  page.once("dialog", (d) => void d.accept());
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "剪切", exact: true })
    .click();
  await expect(subtitleClips(page)).toHaveCount(0);
  // 播放头移到 8000：Ctrl+V 把剪贴板里的字幕粘贴回字幕轨。
  await seekToMs(page, 8000);
  await page.keyboard.press("Control+v");
  await expect(subtitleClips(page)).toHaveCount(1);
  // 落回播放头：起点 8000、时长 4000 与文本随快照保留，自动选中新片段。
  expect(Number(await field(page, "字幕开始（ms）").inputValue())).toBe(8000);
  expect(Number(await field(page, "字幕结束（ms）").inputValue())).toBe(12000);
  expect(await field(page, "字幕文本").inputValue()).toBe("有人在门外。");
  // 粘贴是一条历史：撤销一步后字幕再次消失。
  await page.keyboard.press("Control+z");
  await expect(subtitleClips(page)).toHaveCount(0);
});

test("R1 字幕粘贴遇重叠自动右移；剪贴板类型不符时粘贴项禁用并注明", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 12000 },
      ],
      subtitles: [
        { id: "sub_a", text: "第一句", startMs: 0, endMs: 2000 },
        { id: "sub_b", text: "第二句", startMs: 4000, endMs: 6000 },
      ],
    }),
    "prj_clip",
  );
  // 复制 sub_a（0–2000）。
  await openCtx(subtitleClips(page).first(), page);
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "复制", exact: true })
    .click();
  // 播放头默认停在 0（与 sub_a 重叠）：视频菜单的「粘贴到播放头」因类型不符禁用并注明。
  await openCtx(videoClips(page).first(), page);
  const pasteOnVideo = page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "粘贴到播放头", exact: true });
  await expect(pasteOnVideo).toHaveAttribute("aria-disabled", "true");
  await expect(pasteOnVideo).toHaveAttribute(
    "title",
    "剪贴板中是字幕片段，与本轨不符",
  );
  await page.keyboard.press("Escape");
  // 字幕菜单的粘贴可用：落位从播放头 0 右移到首个不重叠位置 2000。
  await openCtx(subtitleClips(page).first(), page);
  await page
    .getByRole("menu", { name: "字幕操作" })
    .getByRole("menuitem", { name: "粘贴到播放头", exact: true })
    .click();
  await expect(subtitleClips(page)).toHaveCount(3);
  expect(Number(await field(page, "字幕开始（ms）").inputValue())).toBe(2000);
  expect(Number(await field(page, "字幕结束（ms）").inputValue())).toBe(4000);
});

test("R1 剪贴板跨项目清空：切换项目后粘贴项禁用、Ctrl+V 无效", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
      ],
    }),
    "prj_clip",
  );
  await openCtx(videoClips(page).first(), page);
  await page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "复制", exact: true })
    .click();
  // 回首页再打开另一个项目（演示项目）：剪贴板随项目切换清空。
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await page
    .getByRole("button", { name: "打开演示项目", exact: true })
    .click();
  await openCtx(videoClips(page).first(), page);
  const paste = page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "粘贴到播放头", exact: true });
  await expect(paste).toHaveAttribute("aria-disabled", "true");
  await expect(paste).toHaveAttribute(
    "title",
    "剪贴板为空，先复制或剪切一个片段",
  );
  await page.keyboard.press("Escape");
  // 快捷键同样无效：片段数量不变。
  await page.keyboard.press("Control+v");
  await expect(videoClips(page)).toHaveCount(1);
});

// ------------------------------------------------- R2 属性复制 / 粘贴 ------

test("R2 音频复制属性→粘贴属性：音量一致、一条撤销；未复制时粘贴禁用", async ({
  page,
}) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 14000 },
      ],
      audios: [
        { id: "acl_a", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 6000, volume: 0.25 },
        { id: "acl_b", assetId: "ast_a", startMs: 8000, inMs: 0, outMs: 6000, volume: 0.8 },
      ],
    }),
    "prj_clip",
  );
  // 音频菜单带齐复制 / 剪切 / 波纹删除；未复制属性时「粘贴属性」禁用并注明。
  await openCtx(audioClips(page).first(), page);
  const audioMenu = page.getByRole("menu", { name: "音频片段操作" });
  for (const label of ["复制", "剪切", "波纹删除"])
    await expect(
      audioMenu.getByRole("menuitem", { name: label, exact: true }),
    ).toBeVisible();
  await expect(
    audioMenu.getByRole("menuitem", { name: "粘贴属性", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  // 从第一条音频复制属性（音量 25%）。
  await openCtx(audioClips(page).first(), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "复制属性", exact: true })
    .click();
  await expect(toast(page)).toContainText("已复制音量");
  // 等 toast 消失再右键第二条音频：toast 悬浮在视口底部，会挡住音频轨的右键。
  await expect(toast(page)).toBeHidden();
  // 粘贴到第二条音频：音量一致，toast「已应用音量」。
  await openCtx(audioClips(page).nth(1), page);
  await page
    .getByRole("menu", { name: "音频片段操作" })
    .getByRole("menuitem", { name: "粘贴属性", exact: true })
    .click();
  await expect(toast(page)).toContainText("已应用音量");
  await expect(audioClips(page).nth(1)).toContainText("25%");
  // 属性粘贴 = 一次 edit()：撤销一步后音量回到 80%。
  await page.keyboard.press("Control+z");
  await expect(audioClips(page).nth(1)).toContainText("80%");
  // 视频 / 字幕菜单的两项渲染但禁用，title 预留说明。
  await openCtx(videoClips(page).first(), page);
  const videoMenu = page.getByRole("menu", { name: "视频片段操作" });
  for (const label of ["复制属性", "粘贴属性"]) {
    const item = videoMenu.getByRole("menuitem", { name: label, exact: true });
    await expect(item).toHaveAttribute("aria-disabled", "true");
    await expect(item).toHaveAttribute("title", "该类型暂无可复制属性");
  }
});

// ------------------------------------------------- R3 波纹删除 ------------

test("R3 波纹删除视频：后续片段左移闭合空隙，撤销复原", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
        { id: "vcl_b", assetId: "ast_w", startMs: 9000, inMs: 0, outMs: 5000 },
      ],
    }),
    "prj_clip",
  );
  await openCtx(videoClips(page).first(), page);
  page.once("dialog", (d) => {
    expect(d.message()).toContain("波纹删除");
    expect(d.message()).toContain("后续片段将左移闭合空隙");
    void d.accept();
  });
  await page
    .getByRole("menu", { name: "视频片段操作" })
    .getByRole("menuitem", { name: "波纹删除", exact: true })
    .click();
  await expect(videoClips(page)).toHaveCount(1);
  // 后续片段整体左移 6000：起点 9000 → 3000，空隙闭合。
  await videoClips(page).first().click();
  expect(Number(await field(page, "起点（ms）").inputValue())).toBe(3000);
  await expect(page.locator(".timeline-footer")).toContainText("00:08.000");
  // 波纹删除是一条 edit()：撤销一步回到原起点（vcl_a 复活，vcl_b 回到 9000）。
  await page.keyboard.press("Control+z");
  await videoClips(page).nth(1).click();
  expect(Number(await field(page, "起点（ms）").inputValue())).toBe(9000);
});

test("R3 Shift+Delete 波纹删除选中字幕：后续字幕左移", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 12000 },
      ],
      subtitles: [
        { id: "sub_a", text: "第一句", startMs: 0, endMs: 2000 },
        { id: "sub_b", text: "第二句", startMs: 3000, endMs: 6000 },
      ],
    }),
    "prj_clip",
  );
  // 从片段左侧按下选中 sub_a，避开停在 0ms 的播放头。
  await subtitleClips(page).first().click({ position: { x: 20, y: 8 } });
  await expect(subtitleClips(page).first()).toHaveClass(/selected/);
  page.once("dialog", (d) => void d.accept());
  await page.keyboard.press("Shift+Delete");
  await expect(subtitleClips(page)).toHaveCount(1);
  // sub_b（3000–6000）左移 2000 → 1000–4000。
  await subtitleClips(page).first().click();
  expect(Number(await field(page, "字幕开始（ms）").inputValue())).toBe(1000);
  expect(Number(await field(page, "字幕结束（ms）").inputValue())).toBe(4000);
});

test("R3 普通 Delete 保留空隙：后续片段不移动", async ({ page }) => {
  await openProject(
    page,
    baseProject({
      videos: [
        { id: "vcl_a", assetId: "ast_v", startMs: 0, inMs: 0, outMs: 6000 },
        { id: "vcl_b", assetId: "ast_w", startMs: 9000, inMs: 0, outMs: 5000 },
      ],
    }),
    "prj_clip",
  );
  await videoClips(page).first().click();
  page.once("dialog", (d) => void d.accept());
  await page.keyboard.press("Delete");
  await expect(videoClips(page)).toHaveCount(1);
  // 保留空隙：后续片段起点 9000 不变，总时长仍 14000。
  await videoClips(page).first().click();
  expect(Number(await field(page, "起点（ms）").inputValue())).toBe(9000);
  await expect(page.locator(".timeline-footer")).toContainText("00:14.000");
});
