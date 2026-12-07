import { test, expect, type Page } from "@playwright/test";

/**
 * 时间轴基础剪辑能力验收：撤销 / 重做、编辑工具栏、拖拽裁剪与光标体系、克隆与拖拽排序。
 * 与 `docs/测试与验收用例.md` 的映射（本任务补齐时间轴基础剪辑能力）：
 * - R1 撤销 / 重做：一次用户操作 = 一条历史；快捷键与焦点守卫；历史不跨项目、不落盘。
 * - R2 编辑工具栏：五种命令复用既有路径，禁用态灰化且有 aria-disabled。
 * - R3 拖拽裁剪：悬停露边条、拖动中本地预览 + 时长角标、松手一次提交、光标规范。
 * - R4 克隆与拖拽排序：Ctrl+D / 工具栏克隆，拖拽交换顺序并整体可撤销。
 * 既有 spec（browser / context-menu / assets / timeline-scrub / ruler-keys）未做任何修改，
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
const track = (page: Page) => page.locator(".video-track");
const clips = (page: Page) => page.locator(".video-clip");
/** 片段标签："视频片段 开场.mp4"。 */
const clip = (page: Page, name: string) =>
  page.getByRole("button", { name: `视频片段 ${name}`, exact: true });
/** 把素材库里的内置素材添加到当前场景（每次点击 = 一次可撤销的编辑）。 */
const addAsset = (page: Page, name: string) =>
  page.getByRole("button", { name: `添加素材 ${name}`, exact: true }).click();
/** 选中场景本体（清空视频片段选中态），让属性面板回到场景字段。 */
const selectScene = (page: Page) =>
  page.locator(".scene-list-item").first().click();
/** 用标尺横向比例定位播放头（时长 = 场景总时长）。 */
async function seekByRatio(page: Page, ratio: number) {
  const box = (await ruler(page).boundingBox())!;
  await ruler(page).click({ position: { x: box.width * ratio, y: 10 } });
}
/** 当前时间轴上的片段顺序（按无障碍标签）。 */
const clipOrder = (page: Page) =>
  clips(page).evaluateAll((els) =>
    els.map((e) => e.getAttribute("aria-label") ?? ""),
  );
const widthOf = async (locator: ReturnType<typeof clip>) =>
  (await locator.boundingBox())!.width;

test("R1 工具栏：五个命令同排、中文 title 与快捷键提示、空栈时撤销重做禁用", async ({
  page,
}) => {
  await openDemo(page);
  const titles: [string, string, string][] = [
    ["tool-undo", "撤销", "撤销 Ctrl+Z"],
    ["tool-redo", "重做", "重做 Ctrl+Y"],
    ["tool-split", "分割", "分割 Ctrl+B"],
    ["tool-duplicate", "克隆片段", "克隆 Ctrl+D"],
    ["tool-delete", "删除片段", "删除 Del"],
  ];
  for (const [testid, label, title] of titles) {
    const btn = page.getByTestId(testid);
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("aria-label", label);
    await expect(btn).toHaveAttribute("title", title);
  }
  // 刚打开项目：撤销 / 重做栈都是空的，按钮灰化且 aria-disabled。
  await expect(page.getByTestId("tool-undo")).toBeDisabled();
  await expect(page.getByTestId("tool-redo")).toBeDisabled();
  await expect(page.getByTestId("tool-undo")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // 播放头停在 0ms（片段起点，距内边界 0ms）：分割不可用。
  await expect(page.getByTestId("tool-split")).toBeDisabled();
  await expect(page.getByTestId("tool-split")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // 未选中视频片段时克隆 / 删除不可用。
  await expect(page.getByTestId("tool-duplicate")).toBeDisabled();
  await expect(page.getByTestId("tool-delete")).toBeDisabled();

  // 播放头进入片段内部：分割可用；点击工具栏分割复用同一路径。
  await seekByRatio(page, 0.4);
  await expect(page.getByTestId("tool-split")).toBeEnabled();
  await page.getByTestId("tool-split").click();
  await expect(clips(page)).toHaveCount(2);
  // 有历史后撤销启用、重做仍禁用；撤销后重做启用。
  await expect(page.getByTestId("tool-undo")).toBeEnabled();
  await expect(page.getByTestId("tool-redo")).toBeDisabled();
  await page.getByTestId("tool-undo").click();
  await expect(clips(page)).toHaveCount(1);
  await expect(page.getByTestId("tool-undo")).toBeDisabled();
  await expect(page.getByTestId("tool-redo")).toBeEnabled();
  // 播放头贴到片段末尾（严格位于内部之外）：分割再次禁用。
  const slider = page.getByRole("slider", { name: "播放位置" });
  await slider.focus();
  await page.keyboard.press("End");
  await expect(page.getByTestId("tool-split")).toBeDisabled();
});

test("R1 右键菜单裁剪一次 → Ctrl+Z 恢复 → Ctrl+Y 重做（一进一出各一条历史）", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  // 总时长 28s + 80s（分支点按素材全长入轨）= 108s；0.2 × 108 = 21.6s 落在开场内。
  await seekByRatio(page, 0.2);
  const target = clip(page, "开场.mp4");
  const before = await widthOf(target);
  await target.click({ button: "right", position: { x: 18, y: 10 } });
  await page
    .getByRole("menuitem", { name: "裁剪出点到播放头", exact: true })
    .click();
  const after = await widthOf(target);
  expect(after).toBeLessThan(before);

  await page.keyboard.press("Control+z");
  await expect.poll(() => widthOf(target)).toBeCloseTo(before, 1);

  await page.keyboard.press("Control+y");
  await expect.poll(() => widthOf(target)).toBeCloseTo(after, 1);

  // Ctrl+Shift+Z 与 Ctrl+Y 等价：撤销后可用它重做。
  await page.keyboard.press("Control+z");
  await expect.poll(() => widthOf(target)).toBeCloseTo(before, 1);
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => widthOf(target)).toBeCloseTo(after, 1);
});

test("R1 快捷键分割一次 → 撤销后片段数复原，且总时长守恒", async ({ page }) => {
  await openDemo(page);
  const footer = page.locator(".timeline-footer");
  await seekByRatio(page, 0.4);
  await page.keyboard.press("Control+b");
  await expect(clips(page)).toHaveCount(2);
  await expect(footer).toContainText("00:28.000");

  await page.keyboard.press("Control+z");
  await expect(clips(page)).toHaveCount(1);
  await expect(footer).toContainText("00:28.000");
});

test("R3 悬停露出白色裁剪边条，拖动右缘实时预览并在松手后一次提交", async ({
  page,
}) => {
  await openDemo(page);
  // 两段素材（前后各一段），裁剪第一段时轨道总长不变，宽度变化才可观测。
  await addAsset(page, "分支点.mp4");
  const target = clip(page, "开场.mp4");
  const second = clip(page, "分支点.mp4");
  const handle = target.getByTestId("clip-handle-r");
  // 静置时边条不可见（透明且不参与命中）。
  await expect(handle).toHaveCSS("opacity", "0");
  await expect(target).toHaveCSS("cursor", "grab");

  await target.hover();
  await expect(handle).toHaveCSS("opacity", "1");
  await expect(handle).toHaveCSS("cursor", "ew-resize");
  await expect(target.getByTestId("clip-handle-l")).toHaveCSS("opacity", "1");

  const before = await widthOf(target);
  const secondLeftBefore = (await second.boundingBox())!.x;
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x - 140, hb.y + hb.height / 2, { steps: 8 });
  // 拖动中：本体换成 ew-resize，光标旁出现时长角标，片段本地预览变窄。
  await expect(target).toHaveClass(/trimming/);
  await expect(target).toHaveCSS("cursor", "ew-resize");
  const badge = page.getByTestId("clip-trim-badge");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(/^\d+\.\ds$/);
  expect(await widthOf(target)).toBeLessThan(before);
  await page.mouse.up();
  // 松手：角标消失，宽度保持裁剪后的结果；自由摆放下后续片段不联动，
  // 裁出的空隙留在原地（被裁片段的终点不再顶着第二段）。
  await expect(badge).toHaveCount(0);
  await expect(target).not.toHaveClass(/trimming/);
  const after = await widthOf(target);
  expect(after).toBeLessThan(before);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);

  await page.keyboard.press("Control+z");
  await expect.poll(() => widthOf(target)).toBeCloseTo(before, 1);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
});

test("R3 一次拖拽 = 一条历史：回退一步即完全复原，撤销按钮随即禁用", async ({
  page,
}) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  const footer = page.locator(".timeline-footer");
  await expect(page.getByTestId("tool-undo")).toBeDisabled();
  await expect(footer).toContainText("00:28.000");
  await target.hover();
  const handle = target.getByTestId("clip-handle-r");
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  // 分多步移动，确认拖动过程中不产生中间历史（撤销按钮始终因空栈而禁用）。
  for (const dx of [-40, -80, -120, -160]) {
    await page.mouse.move(hb.x + dx, hb.y + hb.height / 2, { steps: 3 });
    await expect(page.getByTestId("tool-undo")).toBeDisabled();
  }
  await page.mouse.up();
  await expect(page.getByTestId("tool-undo")).toBeEnabled();
  // 场景总时长不再随视频裁剪缩短：全轨最大终点语义下，公路的音频/字幕托底。
  await expect(footer).toContainText("00:28.000");

  await page.keyboard.press("Control+z");
  await expect(footer).toContainText("00:28.000");
  // 只有一条历史：撤销一步后已无条件可撤。
  await expect(page.getByTestId("tool-undo")).toBeDisabled();
  await expect(page.getByTestId("tool-redo")).toBeEnabled();
});

test("R3 左缘裁剪改入点：可见左缘右移出空隙，后续片段不动，起点同步", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const first = clip(page, "开场.mp4");
  const second = clip(page, "分支点.mp4");
  const firstBefore = await widthOf(first);
  const firstLeftBefore = (await first.boundingBox())!.x;
  const secondLeftBefore = (await second.boundingBox())!.x;
  const footer = page.locator(".timeline-footer");
  await expect(footer).toContainText("01:48.000");

  await first.hover();
  const handle = first.getByTestId("clip-handle-l");
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 90, hb.y + hb.height / 2, { steps: 6 });
  await page.mouse.up();

  // 左缘右移：片段变短并在它前面留出空隙；后续片段（绝对定位）纹丝不动，
  // 场景总时长由最靠后的片段终点决定，因此保持 10s 不变。
  const firstAfter = await widthOf(first);
  expect(firstAfter).toBeLessThan(firstBefore);
  await expect
    .poll(async () => (await first.boundingBox())!.x)
    .toBeGreaterThan(firstLeftBefore);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
  await expect(footer).toContainText("01:48.000");
  const inMs = Number(
    await page.getByLabel("源入点（ms）", { exact: true }).inputValue(),
  );
  expect(inMs).toBeGreaterThan(0);
  const startMs = Number(
    await page.getByLabel("起点（ms）", { exact: true }).inputValue(),
  );
  expect(startMs).toBeGreaterThan(0);

  await page.keyboard.press("Control+z");
  await expect.poll(() => widthOf(first)).toBeCloseTo(firstBefore, 1);
  await expect
    .poll(async () => (await first.boundingBox())!.x)
    .toBeCloseTo(firstLeftBefore, 1);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
});

test("R4 克隆：Ctrl+D 与工具栏把选中片段复制到其右侧；未选中时 Ctrl+D 不生效", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  await selectScene(page);
  await expect(page.getByTestId("tool-duplicate")).toBeDisabled();
  await expect(page.getByTestId("tool-delete")).toBeDisabled();
  // 未选中任何视频片段：Ctrl+D 不产生新片段。
  await page.keyboard.press("Control+d");
  await expect(clips(page)).toHaveCount(2);

  const first = clip(page, "开场.mp4");
  await first.click();
  await expect(first).toHaveClass(/selected/);
  await expect(page.getByTestId("tool-duplicate")).toBeEnabled();
  await page.keyboard.press("Control+d");
  await expect(clips(page)).toHaveCount(3);
  // 自由摆放：副本落到原片段终点之后的第一个空隙（原片段终点顶着第二段，
  // 因此排在第二段之后、时间轴最右端），并被选中。
  expect(await clipOrder(page)).toEqual([
    "视频片段 开场.mp4",
    "视频片段 分支点.mp4",
    "视频片段 开场.mp4",
  ]);
  expect(
    await clips(page).evaluateAll((els) =>
      els.findIndex((e) => e.classList.contains("selected")),
    ),
  ).toBe(2);

  // 撤销一步整体回退，选中回落到场景（不留下悬空选中）。
  await page.keyboard.press("Control+z");
  await expect(clips(page)).toHaveCount(2);
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
});

test("R4 工具栏克隆按钮同样生效，且一次撤销可整体回退", async ({ page }) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  await target.click();
  await page.getByTestId("tool-duplicate").click();
  await expect(clips(page)).toHaveCount(2);
  expect(await clipOrder(page)).toEqual([
    "视频片段 开场.mp4",
    "视频片段 开场.mp4",
  ]);
  await page.getByTestId("tool-undo").click();
  await expect(clips(page)).toHaveCount(1);
});

test("R4 拖拽片段本体自由移动：拖出空隙、抓手光标，一次撤销整体复原", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  expect(await clipOrder(page)).toEqual([
    "视频片段 开场.mp4",
    "视频片段 分支点.mp4",
  ]);
  const second = clip(page, "分支点.mp4");
  const footer = page.locator(".timeline-footer");
  const sb = (await second.boundingBox())!;
  const y = sb.y + sb.height / 2;
  const secondLeftBefore = sb.x;

  await page.mouse.move(sb.x + sb.width / 2, y);
  await page.mouse.down();
  // 拖到轨道右侧空白方向：拖动中片段呈 grabbing 抓取态并实时跟随。
  await page.mouse.move(sb.x + sb.width / 2 + 120, y, { steps: 5 });
  await expect(second).toHaveClass(/reordering/);
  await expect(second).toHaveCSS("cursor", "grabbing");
  await page.mouse.move(sb.x + sb.width / 2 + 180, y, { steps: 5 });
  await page.mouse.up();
  await expect(second).not.toHaveClass(/reordering/);

  // 自由摆放：第二段整体右移，它与第一段之间留出空隙；场景总时长随最靠后
  // 的片段终点变大（10s → 更长）。
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeGreaterThan(secondLeftBefore);
  await expect(footer).not.toContainText("01:48.000");

  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
  await expect(footer).toContainText("01:48.000");
  // 移动这一条历史被撤销掉，但它前面还有「添加素材」一条，因此重做可用。
  await expect(page.getByTestId("tool-redo")).toBeEnabled();
});

test("R1 焦点在可输入控件内时 Ctrl+Z 不改动项目", async ({ page }) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  await expect(clips(page)).toHaveCount(2);
  // 历史里已有一次可撤销编辑；若焦点守卫失效，下面的 Ctrl+Z 会把它撤掉。
  await expect(page.getByTestId("tool-undo")).toBeEnabled();
  await selectScene(page);

  const nameInput = page.getByLabel("场景名称", { exact: true });
  await nameInput.click();
  await nameInput.press("End");
  await page.keyboard.type("x");
  await expect(nameInput).toHaveValue("开场x");
  await page.keyboard.press("Control+z");

  await expect(clips(page)).toHaveCount(2);
  await expect(page.getByTestId("tool-undo")).toBeEnabled();
});

test("R1 删除片段后撤销：片段回来且选中回落场景，不出现悬空选中", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const target = clip(page, "开场.mp4");
  await target.click();
  await expect(target).toHaveClass(/selected/);

  page.once("dialog", (d) => void d.accept());
  await page.keyboard.press("Delete");
  await expect(clips(page)).toHaveCount(1);
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();

  await page.keyboard.press("Control+z");
  await expect(clips(page)).toHaveCount(2);
  // 已删除片段被回放回来，但选中仍稳稳落在场景上，没有指向不存在的对象。
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
});

test("R1 历史只在内存且不跨项目：刷新、换项目后撤销栈清空", async ({ page }) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  await expect(page.getByTestId("tool-undo")).toBeEnabled();

  await page.reload();
  await ruler(page).waitFor();
  await expect(page.getByTestId("tool-undo")).toBeDisabled();

  await addAsset(page, "分支点.mp4");
  await expect(page.getByTestId("tool-undo")).toBeEnabled();
  // 回到项目首页再打开演示项目：切换项目清空历史栈。
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await openDemo(page);
  await ruler(page).waitFor();
  await expect(page.getByTestId("tool-undo")).toBeDisabled();
  await expect(page.getByTestId("tool-redo")).toBeDisabled();
});

test("R2 工具栏操作后 track 高度稳定：工具组换行不挤压轨道", async ({ page }) => {
  await openDemo(page);
  const tracksBefore = (await page.locator(".tracks").boundingBox())!;
  await addAsset(page, "分支点.mp4");
  const target = clip(page, "开场.mp4");
  await target.click();
  await page.getByTestId("tool-duplicate").click();
  const tracksAfter = (await page.locator(".tracks").boundingBox())!;
  expect(tracksAfter.height).toBeCloseTo(tracksBefore.height, 0);
});
