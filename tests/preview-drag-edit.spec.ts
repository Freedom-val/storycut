import { test, expect, type Page } from "@playwright/test";

/**
 * 预览画面直编（feat/preview-drag-edit）：
 * - 点选命中片段（Inspector 联动 + 时间轴高亮），空隙黑场点选不改变选中；
 * - 水平拖动 = 平移 startMs（重叠拒绝回弹 + toast），一次 edit 一步撤销；
 * - 左右 12px 边缘热区 = 裁入 / 出点（MIN_CLIP_MS 守卫），一步撤销；
 * - ←/→ 微调选中片段 ±33ms（Shift ±1000ms），非视频片段选中时不改数据；
 * - 拖动期间预览暂停、松手后保持暂停。
 *
 * 几何口径：预览画面宽 ↔ 场景总时长（与时间轴同一换算），位移毫秒 =
 * 像素位移 × 场景时长 / 画面宽，断言按 boundingBox 现场计算精确期望值。
 * 数据断言走 Inspector 属性面板（编辑在内存历史里，属性面板实时反映）。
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

/** 打开演示副本（可编辑、可持久化），进入分支点双片段场景（[0,19000]+[19000,38000]）。 */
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

const stage = (page: Page) => page.getByTestId("preview-stage");

/** 在预览画面 fromX 处按下并水平拖动 dx 像素（纵向取画面中线）。 */
async function dragStage(page: Page, fromX: number, dx: number) {
  const box = (await stage(page).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await page.mouse.move(fromX + dx / 2, y, { steps: 4 });
  await page.mouse.move(fromX + dx, y, { steps: 4 });
  await page.mouse.up();
}

test("点选：命中片段选中并联动 Inspector 与时间轴高亮", async ({ page }) => {
  await openCopyDesk(page);
  // 打开项目时是场景级选中：时间轴无激活视频片段。
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
  const box = (await stage(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await expect(page.locator(".video-clip.selected")).toHaveCount(1);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  // 播放头挪进第二段（[19000,38000]）再点画面：选中随命中切换。
  await page.getByLabel("预览位置").fill("20000");
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("19000");
  await expect(page.locator(".video-clip.selected")).toHaveCount(1);
});

test("空隙黑场点选不改变选中", async ({ page }) => {
  await openCopyDesk(page);
  // 先用预览点选选中第一段，再经时间轴选中第二段并把起点改到 25000 造出空隙。
  const box = (await stage(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  await page.locator(".video-clip").nth(1).click();
  await expect(page.getByLabel("起点（ms）")).toHaveValue("19000");
  await page.getByLabel("起点（ms）").fill("25000");
  await expect(page.getByLabel("起点（ms）"))    .toHaveValue("25000");
  // 播放头落在空隙 [19000,25000]：点画面是黑场，选中仍是第二段。
  await page.getByLabel("预览位置").fill("20000");
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("25000");
  await expect(page.locator(".video-clip.selected")).toHaveCount(1);
});

test("拖动平移：startMs 变化一步撤销复原；重叠回弹 toast 数据不变", async ({
  page,
}) => {
  await openCopyDesk(page);
  // 走廊是单片段场景：任意平移都合法，按几何口径精确断言。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "走廊" })
    .first()
    .click();
  const box = (await stage(page).boundingBox())!;
  const fromX = box.x + box.width * 0.3;
  await page.mouse.click(fromX, box.y + box.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  await dragStage(page, fromX, 120);
  await expect(page.getByLabel("起点（ms）")).toHaveValue(
    String(Math.round((120 * 22000) / box.width)),
  );
  // 一步撤销复原。
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  // 分支点两段贴边相邻：任何平移都重叠 → 回弹 + toast + 数据不变。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  const box2 = (await stage(page).boundingBox())!;
  const fromX2 = box2.x + box2.width * 0.3;
  await page.mouse.click(fromX2, box2.y + box2.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  await dragStage(page, fromX2, 120);
  await expect(page.locator(".toast")).toContainText("片段不能重叠");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
});

test("边缘裁剪：入 / 出点变化、100ms 守卫生效、一步撤销复原", async ({
  page,
}) => {
  await openCopyDesk(page);
  const box = (await stage(page).boundingBox())!;
  const y = box.y + box.height / 2;
  // 左缘热区向右拖 80px：起点与源入点同步右移（可见左缘跟随指针，可扩语义）。
  await page.mouse.move(box.x + 6, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 46, y, { steps: 3 });
  await expect(page.getByTestId("preview-drag-hint")).toContainText(
    "拖动裁剪入点",
  );
  await page.mouse.move(box.x + 86, y, { steps: 3 });
  await page.mouse.up();
  const inExpected = Math.round((80 * 38000) / box.width);
  await expect(page.getByLabel("起点（ms）")).toHaveValue(String(inExpected));
  await expect(page.getByLabel("源入点（ms）")).toHaveValue(String(inExpected));
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  // 右缘热区向左拖到贴近画面左缘：出点被 MIN_CLIP_MS=100 兜底。
  await page.mouse.move(box.x + box.width - 6, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 46, y, { steps: 3 });
  await expect(page.getByTestId("preview-drag-hint")).toContainText(
    "拖动裁剪出点",
  );
  await page.mouse.move(box.x + 2, y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("100");
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("源出点（ms）")).toHaveValue("19000");
});

test("键盘微调：←/→ ±33ms、Shift ±1000ms；非视频选中时不改数据", async ({
  page,
}) => {
  await openCopyDesk(page);
  // 单片段场景（走廊）：微调不会撞上相邻片段。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "走廊" })
    .first()
    .click();
  const box = (await stage(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  await stage(page).press("ArrowRight");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("33");
  await stage(page).press("Shift+ArrowRight");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("1033");
  // 一次微调 = 一条撤销记录。
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("33");
  await page.keyboard.press("Control+z");
  await expect(page.getByLabel("起点（ms）")).toHaveValue("0");
  // 场景级选中（非视频片段）时按方向键：不改任何片段数据。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await expect(page.locator(".video-clip.selected")).toHaveCount(0);
  const clipStyle = await page
    .locator(".video-clip")
    .first()
    .getAttribute("style");
  await stage(page).focus();
  await stage(page).press("ArrowRight");
  await stage(page).press("Shift+ArrowRight");
  await expect(page.locator(".video-clip").first()).toHaveAttribute(
    "style",
    clipStyle!,
  );
});

test("拖动期间预览暂停，松手后保持暂停（不自动恢复）", async ({ page }) => {
  await openCopyDesk(page);
  const box = (await stage(page).boundingBox())!;
  const fromX = box.x + box.width * 0.3;
  // 播放预览（按钮变为「暂停预览」），随后按下并拖动。
  await page.getByRole("button", { name: "播放预览" }).click();
  await expect(
    page.getByRole("button", { name: "暂停预览" }),
  ).toBeVisible();
  await page.mouse.move(fromX, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(fromX + 60, box.y + box.height / 2, { steps: 4 });
  // 拖动中：预览已暂停，提示浮层可见。
  await expect(
    page.getByRole("button", { name: "播放预览" }),
  ).toBeVisible();
  await expect(page.getByTestId("preview-drag-hint")).toBeVisible();
  await page.mouse.up();
  // 松手后保持暂停（不自动恢复播放）。
  await expect(
    page.getByRole("button", { name: "播放预览" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "暂停预览" }),
  ).toHaveCount(0);
});
