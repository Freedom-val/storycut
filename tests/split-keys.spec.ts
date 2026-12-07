import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 分割覆盖字幕 / 音频（修 bug）、裁剪快捷键改绑 Q / W、工具栏悬停快捷键提示。
 * 与 `docs/测试与验收用例.md` 的映射：
 * - R1 分割三类片段：字幕绝对区间、音频源内区间换算、跨多轨一次 undo、工具栏启用条件。
 * - R2 裁剪改绑：Q / W 三类语义与 clamp、A / D 不再触发、输入框内正常输入、←/→ 33ms。
 * - R3 工具栏悬停提示：data-tip 属性、::after 浮层可见性与边缘翻转。
 * 既有 spec（browser / editing-basics / ruler-keys / timeline-scrub 等）未做任何修改，
 * 本文件不复用它们的私有辅助函数。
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
const playhead = (page: Page) => page.getByRole("slider", { name: "播放位置" });
const videoClips = (page: Page) => page.locator(".video-clip");
const subtitleClips = (page: Page) => page.locator(".subtitle-clip");
const audioClips = (page: Page) => page.locator(".audio-clip");
/** Inspector 的数值字段（字幕 / 音频 / 视频共用同一套 aria-label）。 */
const numField = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });
/** "00:03.000" → 3000。 */
const msOf = (text: string) => {
  const m = /(\d+):(\d+)\.(\d+)/.exec(text)!;
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};
const previewMs = async (page: Page) =>
  msOf(await page.getByTestId("preview-time").innerText());
/** 用标尺横向比例定位播放头（时长 = 场景总时长）。 */
async function seekByRatio(page: Page, ratio: number) {
  const box = (await ruler(page).boundingBox())!;
  await ruler(page).click({ position: { x: box.width * ratio, y: 10 } });
}
/** 播放头滑块精确跳到场景末尾（duration 由视频片段算出）。 */
async function seekToEnd(page: Page) {
  await playhead(page).focus();
  await page.keyboard.press("End");
}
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
/** 取 data-tip 浮层（::after 伪元素）的计算样式。 */
const tipStyle = (locator: Locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el, "::after");
    return {
      content: s.content,
      opacity: s.opacity,
      left: s.left,
      right: s.right,
      transform: s.transform,
    };
  });

// ---------------------------------------------------------------- R1 分割 -----

test("R1 Ctrl+B：选中字幕时只分割它，文本沿用、区间总长不变", async ({
  page,
}) => {
  await openDemo(page);
  // 开场有 3 条字幕：选第一条（2000–9000）。
  await expect(subtitleClips(page)).toHaveCount(3);
  // 选中字幕（点击会把播放头带到字幕起点），再用标尺把播放头移进字幕内部。
  await subtitleClips(page).first().click();
  await expect(subtitleClips(page).first()).toHaveClass(/selected/);
  await seekByRatio(page, 0.2);
  const t = await previewMs(page);
  expect(t).toBeGreaterThan(2001);
  expect(t).toBeLessThan(8999);

  await page.keyboard.press("Control+b");

  // 只分割选中的字幕：视频 / 音频保持原样。
  await expect(subtitleClips(page)).toHaveCount(4);
  await expect(videoClips(page)).toHaveCount(1);
  await expect(audioClips(page)).toHaveCount(1);
  // 文本沿用：两段的无障碍标签都含原文。
  const labels = await subtitleClips(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute("aria-label") ?? ""),
  );
  expect(labels[0]).toBe(labels[1]);
  expect(labels[0]).toContain("这是一段占位开场字幕");
  // 区间总长不变（9000 − 2000 = 7000）且切点等于播放头。
  await subtitleClips(page).first().click();
  const firstStart = Number(await numField(page, "字幕开始（ms）").inputValue());
  const firstEnd = Number(await numField(page, "字幕结束（ms）").inputValue());
  expect(firstStart).toBe(2000);
  expect(firstEnd).toBe(t);
  await subtitleClips(page).nth(1).click();
  const backStart = Number(await numField(page, "字幕开始（ms）").inputValue());
  const backEnd = Number(await numField(page, "字幕结束（ms）").inputValue());
  expect(backStart).toBe(t);
  expect(backEnd).toBe(9000);
  expect(backEnd - backStart + (firstEnd - firstStart)).toBe(7000);
});

test("R1 Ctrl+B：选中音频时只分割它，后段 inMs / startMs 换算正确", async ({
  page,
}) => {
  await openDemo(page);
  await expect(audioClips(page)).toHaveCount(1);
  await audioClips(page).first().click();
  await expect(audioClips(page).first()).toHaveClass(/selected/);
  await seekByRatio(page, 0.2);
  const t = await previewMs(page);
  expect(t).toBeGreaterThan(1001);
  expect(t).toBeLessThan(27999);

  await page.keyboard.press("Control+b");

  await expect(audioClips(page)).toHaveCount(2);
  await expect(videoClips(page)).toHaveCount(1);
  // 前段保留原 id：出点 = inMs + (t − 原 startMs) = 0 + t。
  await audioClips(page).first().click();
  expect(Number(await numField(page, "音频位置（ms）").inputValue())).toBe(0);
  expect(Number(await numField(page, "音频入点（ms）").inputValue())).toBe(0);
  expect(Number(await numField(page, "音频出点（ms）").inputValue())).toBe(t);
  // 后段：startMs = t，inMs = 原 inMs + (t − 原 startMs)，outMs 与音量沿用。
  await audioClips(page).nth(1).click();
  expect(Number(await numField(page, "音频位置（ms）").inputValue())).toBe(t);
  expect(Number(await numField(page, "音频入点（ms）").inputValue())).toBe(t);
  expect(Number(await numField(page, "音频出点（ms）").inputValue())).toBe(28000);
  expect(
    Number(await numField(page, "音频音量（0～1）").inputValue()),
  ).toBeCloseTo(0.3, 5);
});

test("R1 Ctrl+B：播放头同时命中视频 / 字幕 / 音频时三轨全切，一次撤销全部复原", async ({
  page,
}) => {
  await openDemo(page);
  // 0.55 × 28000 = 15.4s：视频、音频全覆盖，且落在第二条字幕（13000–20000）内部。
  await seekByRatio(page, 0.55);
  await expect(page.getByTestId("tool-split")).toBeEnabled();
  await page.keyboard.press("Control+b");

  await expect(videoClips(page)).toHaveCount(2);
  await expect(subtitleClips(page)).toHaveCount(4);
  await expect(audioClips(page)).toHaveCount(2);
  // 跨多轨：选中回落到场景，不指向任何单个片段。
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
  await expect(page.locator(".subtitle-clip.selected")).toHaveCount(0);

  // 一次 undo 把三轨全部复原 = 一条撤销记录。
  await page.keyboard.press("Control+z");
  await expect(videoClips(page)).toHaveCount(1);
  await expect(subtitleClips(page)).toHaveCount(3);
  await expect(audioClips(page)).toHaveCount(1);
});

test("R1 工具栏分割：仅有字幕可分割时也可用，且只切字幕", async ({ page }) => {
  // 两段首尾相接的视频（交界 2000ms）+ 一条跨界字幕：交界处只有字幕严格在内部。
  await openProject(
    page,
    {
      format: "storycut-prototype/1",
      id: "prj_split",
      name: "分割启用条件",
      revision: 1,
      savedAt: "2026-10-11T00:00:00.000Z",
      entry: "scn_x",
      assets: [
        { id: "ast_x", name: "甲.mp4", type: "video", durationMs: 2000, art: "fog" },
      ],
      scenes: [
        {
          id: "scn_x",
          name: "交界",
          art: "fog",
          videos: [
            { id: "vcl_a", assetId: "ast_x", inMs: 0, outMs: 2000 },
            { id: "vcl_b", assetId: "ast_x", inMs: 0, outMs: 2000 },
          ],
          subtitles: [{ id: "sub_x", text: "跨界字幕", startMs: 1900, endMs: 2100 }],
          audios: [],
          choices: [],
          completion: { type: "ending", text: "完" },
        },
      ],
      variables: [],
    },
    "prj_split",
  );
  await expect(videoClips(page)).toHaveCount(2);
  await expect(subtitleClips(page)).toHaveCount(1);
  // 0ms 处谁都不在内部：不可分割。
  await expect(page.getByTestId("tool-split")).toBeDisabled();
  // 交界 2000ms：视频都不在内部，仅字幕在内部 → 仍可用。
  await seekByRatio(page, 0.5);
  expect(await previewMs(page)).toBe(2000);
  await expect(page.getByTestId("tool-split")).toBeEnabled();
  await page.getByTestId("tool-split").click();
  await expect(subtitleClips(page)).toHaveCount(2);
  await expect(videoClips(page)).toHaveCount(2);
});

// ---------------------------------------------------------------- R2 裁剪 -----

test("R2 Q：选中字幕时把起点裁到播放头，终点不变", async ({ page }) => {
  await openDemo(page);
  await subtitleClips(page).first().click();
  await seekByRatio(page, 0.2);
  const t = await previewMs(page);
  expect(t).toBeGreaterThan(2001);
  expect(t).toBeLessThan(8999);

  await page.keyboard.press("q");

  expect(Number(await numField(page, "字幕开始（ms）").inputValue())).toBe(t);
  expect(Number(await numField(page, "字幕结束（ms）").inputValue())).toBe(9000);
  // 字幕块仍是三段（只裁剪不分割，其余字幕不受影响）。
  await expect(subtitleClips(page)).toHaveCount(3);
});

test("R2 W：未选中片段时裁播放头所在的视频片段，贴边再按不生效（clamp）", async ({
  page,
}) => {
  await openDemo(page);
  // 未选中任何片段：作用目标回落到播放头所在的视频片段。
  await seekByRatio(page, 0.4);
  const t = await previewMs(page);
  await page.keyboard.press("w");
  // 新出点 = inMs + (播放头 − 片段起点) = 0 + t。
  await videoClips(page).first().click();
  expect(Number(await numField(page, "源出点（ms）").inputValue())).toBe(t);
  const widthAfter = (await videoClips(page).first().boundingBox())!.width;

  // 播放头贴到新的出点（裁剪后的片段终点）：严格内部不成立，
  // clipOps 的 1ms 守卫让裁剪不再生效。（End 现在跳到全轨时长 28s、不再等于
  // 片段终点，改用滑块精确落到新出点；滑块是输入框，先 Tab 移出焦点再按 W。）
  await page.getByLabel("预览位置").fill(String(t));
  await page.keyboard.press("Tab");
  expect(await previewMs(page)).toBe(t);
  await page.keyboard.press("w");
  expect(Number(await numField(page, "源出点（ms）").inputValue())).toBe(t);
  expect((await videoClips(page).first().boundingBox())!.width).toBeCloseTo(
    widthAfter,
    1,
  );
});

test("R2 A / D 不再触发任何时间轴行为", async ({ page }) => {
  await openDemo(page);
  const clip = videoClips(page).first();
  await clip.click();
  const before = (await clip.boundingBox())!.width;
  const outBefore = await numField(page, "源出点（ms）").inputValue();

  await page.keyboard.press("a");
  await page.keyboard.press("d");

  expect((await clip.boundingBox())!.width).toBeCloseTo(before, 1);
  expect(await numField(page, "源出点（ms）").inputValue()).toBe(outBefore);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("R2 Q / W 在场景名输入框内正常输入字符，不触发裁剪", async ({ page }) => {
  await openDemo(page);
  const widthBefore = (await videoClips(page).first().boundingBox())!.width;
  const nameInput = page.getByLabel("场景名称", { exact: true });
  await nameInput.click();
  await nameInput.press("End");
  await page.keyboard.type("qw ");
  await expect(nameInput).toHaveValue("开场qw ");
  expect((await videoClips(page).first().boundingBox())!.width).toBeCloseTo(
    widthBefore,
    1,
  );
  await nameInput.press("Escape");
  await expect(nameInput).toHaveValue("开场");
});

test("R2 ←/→ 单次位移 33ms（30fps 一帧），Shift 仍为 1000ms", async ({
  page,
}) => {
  await openDemo(page);
  await seekByRatio(page, 0.4);
  const base = await previewMs(page);
  const head = playhead(page);
  await head.focus();
  await head.press("ArrowRight");
  expect(await previewMs(page)).toBe(base + 33);
  await head.press("ArrowLeft");
  expect(await previewMs(page)).toBe(base);
  await head.press("Shift+ArrowRight");
  expect(await previewMs(page)).toBe(base + 1000);
  await head.press("Shift+ArrowLeft");
  expect(await previewMs(page)).toBe(base);
});

// ---------------------------------------------------------------- R3 提示 -----

test("R3 工具栏按钮带 data-tip；悬停 tool-split 显示含 Ctrl+B 的浮层", async ({
  page,
}) => {
  await openDemo(page);
  const tips: [string, string][] = [
    ["tool-undo", "撤销 Ctrl+Z"],
    ["tool-redo", "重做 Ctrl+Y"],
    ["tool-split", "分割 Ctrl+B"],
    ["tool-duplicate", "克隆 Ctrl+D"],
    ["tool-delete", "删除 Del"],
  ];
  for (const [testid, tip] of tips) {
    await expect(page.getByTestId(testid)).toHaveAttribute("data-tip", tip);
  }
  // 无快捷键的按钮只显示功能名。
  const subtitleBtn = page.getByRole("button", { name: "字幕", exact: true });
  const choiceBtn = page.getByRole("button", { name: "添加选择点", exact: true });
  await expect(subtitleBtn).toHaveAttribute("data-tip", "字幕");
  await expect(choiceBtn).toHaveAttribute("data-tip", "添加选择点");

  const split = page.getByTestId("tool-split");
  const idle = await tipStyle(split);
  expect(idle.content).toContain("Ctrl+B");
  expect(idle.opacity).toBe("0");
  await split.hover();
  await expect.poll(async () => (await tipStyle(split)).opacity).toBe("1");
});

test("R3 靠边缘的按钮浮层贴边翻转，不横向溢出", async ({ page }) => {
  await openDemo(page);
  // 工具组首个按钮：贴左缘向右展开。
  const first = page.locator(".timeline-tools > [data-tip]").first();
  await first.hover();
  await expect.poll(async () => (await tipStyle(first)).opacity).toBe("1");
  const firstStyle = await tipStyle(first);
  expect(firstStyle.left).toBe("0px");
  expect(firstStyle.transform).toBe("none");

  // 动作区末个按钮：贴右缘向左展开。
  const last = page.locator(".timeline-toolbar-actions > [data-tip]").last();
  await last.hover();
  await expect.poll(async () => (await tipStyle(last)).opacity).toBe("1");
  const lastStyle = await tipStyle(last);
  expect(lastStyle.right).toBe("0px");
  expect(lastStyle.transform).toBe("none");

  // 浮层不撑出面板：页面无横向溢出。
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
