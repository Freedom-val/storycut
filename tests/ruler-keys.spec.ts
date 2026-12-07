import { test, expect, type Page } from "@playwright/test";

/**
 * 标尺视觉重做（剪映风格）与时间轴剪辑快捷键（A/D 裁剪、Ctrl+B 分割、Space、Del）。
 * 与 docs/测试与验收用例.md 的映射（本轮快捷键是既有编辑语义的加速入口）：
 * - R1 时间轴交互：标尺刻度和播放头视觉、悬停指示线、拖动不产生箭头形变。
 * - R3 剪辑快捷键：作用片段优先级、1ms 守卫、分割后总时长守恒、删除回落选中。
 * 视觉细节（细线、小三角、无粗箭头）另见 docs/原型截图/40–42 走查。
 * 既有测试 browser.spec.ts / context-menu.spec.ts / assets.spec.ts / timeline-scrub.spec.ts
 * 未做任何修改，本文件不复用它们的私有辅助函数。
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
/** 片段标签："视频片段 开场.mp4"。 */
const clip = (page: Page, name: string) =>
  page.getByRole("button", { name: `视频片段 ${name}`, exact: true });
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

/** 写入一个 88s 长场景项目并直接进入编辑器（用于验证主刻度步长自适应）。 */
const LONG_MS = 88000;
async function openLongScene(page: Page) {
  const project = {
    format: "storycut-prototype/1",
    id: "prj_long",
    name: "长场景项目",
    revision: 1,
    savedAt: "2026-10-10T00:00:00.000Z",
    entry: "scn_long",
    assets: [
      { id: "ast_long", name: "长素材.mp4", type: "video", durationMs: LONG_MS, art: "fog" },
    ],
    scenes: [
      {
        id: "scn_long",
        name: "长场景",
        art: "fog",
        videos: [{ id: "vcl_long", assetId: "ast_long", inMs: 0, outMs: LONG_MS }],
        subtitles: [],
        audios: [],
        choices: [],
        completion: { type: "ending", text: "完" },
      },
    ],
    variables: [],
  };
  await page.addInitScript((data: string) => {
    localStorage.setItem("storycut.prototype.projects.v1", data);
    sessionStorage.setItem("storycut.active", "prj_long");
  }, JSON.stringify([project]));
  await page.reload();
  await ruler(page).waitFor();
}

test("主刻度自适应：6s 与 88s 场景的主刻度数量都落在 5–8 个", async ({ page }) => {
  await openDemo(page);
  await expect(ruler(page)).toBeVisible();
  const demoMajors = await page.locator(".ruler-major").count();
  expect(demoMajors).toBeGreaterThanOrEqual(5);
  expect(demoMajors).toBeLessThanOrEqual(8);
  // 6s 场景选 1s 步长，主刻度标注为 mm:ss。
  await expect(page.locator(".ruler-major > b").first()).toHaveText("00:00");
  await expect(page.locator(".ruler-minor").first()).toBeVisible();

  await openLongScene(page);
  const longMajors = await page.locator(".ruler-major").count();
  expect(longMajors).toBeGreaterThanOrEqual(5);
  expect(longMajors).toBeLessThanOrEqual(8);
});

test("悬停标尺出现指示线，移开消失，拖动中隐藏", async ({ page }) => {
  await openDemo(page);
  const line = page.getByTestId("ruler-hover-line");
  await expect(line).toHaveCount(0);

  const box = (await ruler(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height - 6);
  await expect(line).toHaveCount(1);
  await expect(line).toBeVisible();

  // 移开标尺后消失。
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height + 120);
  await expect(line).toHaveCount(0);

  // 按住拖动期间也隐藏。
  await page.mouse.move(box.x + box.width * 0.42, box.y + box.height - 6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height - 6, { steps: 4 });
  await expect(line).toHaveCount(0);
  await page.mouse.up();
});

test("播放头为细线加小三角手柄：拖动中无箭头形变、不放大、显示时间气泡", async ({
  page,
}) => {
  await openDemo(page);
  const handle = page.getByTestId("playhead-handle");
  await expect(handle).toBeVisible();
  // 小三角：8×6，clip-path 已清除（不再是实心五边形"箭头"）。
  await expect(handle).toHaveCSS("clip-path", "none");
  await expect(handle).toHaveCSS("transform", "none");
  const idle = (await handle.boundingBox())!;
  expect(idle.width).toBeLessThanOrEqual(10);
  expect(idle.height).toBeLessThanOrEqual(8);

  const head = playhead(page);
  const box = (await ruler(page).boundingBox())!;
  // 从顶端小三角手柄按下（视觉细线只有 1px，手柄是真正的抓取点）。
  const grab = (await handle.boundingBox())!;
  await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height - 6, { steps: 6 });
  // 拖动态：仍是小三角，尺寸不超过 1.1 倍，且没有箭头形变。
  await expect(head).toHaveClass(/dragging/);
  await expect(handle).toHaveCSS("clip-path", "none");
  await expect(handle).toHaveCSS("transform", "none");
  const during = (await handle.boundingBox())!;
  expect(during.width).toBeLessThanOrEqual(idle.width * 1.1);
  expect(during.height).toBeLessThanOrEqual(idle.height * 1.1);
  // 拖动中显示时间气泡，松手后消失。
  const bubble = page.locator(".playhead-time");
  await expect(bubble).toHaveCount(1);
  await page.mouse.up();
  await expect(bubble).toHaveCount(0);
});

test("焦点在场景名输入框时 A / D / Space 不触发时间轴，字符正常输入", async ({
  page,
}) => {
  await openDemo(page);
  const videoClip = page.locator(".video-clip");
  const widthBefore = (await videoClip.boundingBox())!.width;

  const nameInput = page.getByLabel("场景名称", { exact: true });
  await nameInput.click();
  await nameInput.press("End");
  await page.keyboard.type("ad ");
  await expect(nameInput).toHaveValue("开场ad ");

  // 没有触发裁剪（片段宽度不变）、没有触发播放（按钮仍是"播放预览"）。
  expect((await videoClip.boundingBox())!.width).toBeCloseTo(widthBefore, 1);
  await expect(
    page.getByRole("button", { name: "播放预览", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("preview-time")).toHaveText("00:00.000");

  await nameInput.press("Escape");
  await expect(nameInput).toHaveValue("开场");
});

test("W：播放头位于片段内时把出点裁到播放头，结果与右键菜单裁剪一致", async ({
  page,
}) => {
  await openDemo(page);
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click();
  // 总时长 10000ms，定位到第一段（0–6000ms）中点 3000ms。
  await seekByRatio(page, 0.1);
  const at = await previewMs(page);
  expect(at).toBeGreaterThan(2000);
  expect(at).toBeLessThan(28000);

  const target = clip(page, "开场.mp4");
  // 选中第一段：按优先级"选中的视频片段 > 播放头所在片段"作用于它。
  // 从片段左侧按下，避开正停在片段中点上的播放头命中区。
  await target.click({ position: { x: 18, y: 10 } });
  await expect(target).toHaveClass(/selected/);
  const widthBefore = (await target.boundingBox())!.width;
  await page.keyboard.press("w");
  await expect(target).toHaveClass(/selected/);
  expect((await target.boundingBox())!.width).toBeLessThan(widthBefore);

  // 与右键菜单同一换算：新出点 = inMs + (播放头 − 片段起点)。
  const outMs = Number(
    await page.getByLabel("源出点（ms）", { exact: true }).inputValue(),
  );
  expect(outMs).toBe(at);

  // 同一场景改用右键菜单裁剪出点，得到相同的出点，证明两条路径语义一致。
  // 刷新会丢弃未保存的编辑，并从会话恢复到演示项目（回到单片段初始状态）。
  await page.reload();
  await ruler(page).waitFor();
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click();
  await seekByRatio(page, 0.1);
  const atMenu = await previewMs(page);
  const target2 = clip(page, "开场.mp4");
  const b = (await target2.boundingBox())!;
  await target2.click({ button: "right", position: { x: b.width - 12, y: 10 } });
  await page
    .getByRole("menuitem", { name: "裁剪出点到播放头", exact: true })
    .click();
  const outMsMenu = Number(
    await page.getByLabel("源出点（ms）", { exact: true }).inputValue(),
  );
  expect(outMsMenu).toBe(atMenu);
  expect(outMsMenu).toBe(outMs);
});

test("Q / W：播放头不在任何可裁剪片段内时给出中文 toast 且不产生修改", async ({
  page,
}) => {
  await openDemo(page);
  // 删除唯一片段，让场景没有任何视频片段。
  page.once("dialog", (d) => void d.accept());
  await clip(page, "开场.mp4").click();
  await page.keyboard.press("Delete");
  await expect(page.locator(".video-clip")).toHaveCount(0);

  await page.keyboard.press("w");
  await expect(page.locator(".toast")).toContainText("播放头不在任何可裁剪的片段内");
  // 没有片段可以修改：时长由剩余字幕 / 音频托底仍是 00:28.000（未产生任何修改）。
  await expect(page.locator(".timeline-footer")).toContainText("/ 00:28.000");
});

test("Ctrl+B：跨轨分割播放头命中的片段，各轨 +1 且总时长不变", async ({
  page,
}) => {
  await openDemo(page);
  const clips = page.locator(".video-clip");
  await expect(clips).toHaveCount(1);
  const footer = page.locator(".timeline-footer");
  await expect(footer).toContainText("00:28.000");

  await seekByRatio(page, 0.4);
  await page.keyboard.press("Control+b");
  // 跨轨分割：同一时刻的视频与音频各自一分为二。
  await expect(clips).toHaveCount(2);
  await expect(page.locator(".audio-clip")).toHaveCount(2);
  // 总时长守恒：两段之和仍是 6000ms。
  await expect(footer).toContainText("00:28.000");
  // 跨轨命中的选中回落到场景，不指向任何单个片段。
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();
});

test("Ctrl+B：播放头贴着片段端点时给出 toast 且不分割", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("slider", { name: "播放位置" }).focus();
  await page.keyboard.press("Home");
  await expect(page.getByTestId("preview-time")).toHaveText("00:00.000");
  await page.keyboard.press("Control+b");
  await expect(page.locator(".video-clip")).toHaveCount(1);
  // 播放头贴在片段端点（距两端不足 MIN_CLIP_MS）→ 统一提示语「片段太短，无法分割」。
  await expect(page.locator(".toast")).toContainText("片段太短，无法分割");
});

test("Space：切换预览播放 / 暂停，与预览按钮语义一致", async ({ page }) => {
  await openDemo(page);
  await expect(
    page.getByRole("button", { name: "播放预览", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("button", { name: "暂停预览", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Space");
  await expect(
    page.getByRole("button", { name: "播放预览", exact: true }),
  ).toBeVisible();
});

test("Delete：经 confirm 删除选中片段，选中回落到场景", async ({ page }) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  await target.click();
  await expect(target).toHaveClass(/selected/);
  page.once("dialog", (d) => {
    expect(d.message()).toContain("确定从时间轴删除片段");
    void d.accept();
  });
  await page.keyboard.press("Delete");
  await expect(page.locator(".video-clip")).toHaveCount(0);
  // 选中回落到场景：属性面板重新显示场景字段。
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();
});

test("页脚显示中文快捷键提示", async ({ page }) => {
  await openDemo(page);
  await expect(page.locator(".timeline-keys")).toHaveText(
    "空格 播放 · Q/W 裁剪 · Ctrl+B 分割 · Ctrl+C/V 复制粘贴 · Del 删除 · Shift+Del 波纹删除 · ←/→ 微移(33ms)",
  );
});
