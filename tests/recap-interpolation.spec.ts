import { test, expect, type Page } from "@playwright/test";

/**
 * 文本插值与旅程回顾（FR-021/FR-022）在《示例影游》上的回归：
 * - 预览与试玩共用同一插值渲染函数（预览按初值、试玩按运行值）；
 * - 未定义变量：渲染空串、校验警告不阻断、运行警告事件去重；
 * - 选项文本插值；插值产物为纯文本（无元素注入）；
 * - 开启回顾的结局展示选择序列与四变量终值（原始值），未开启则无回顾区；
 * - 「插入变量」下拉在字幕光标处插入 {{id}}。
 * 试玩时钟为真实时间：速死线全程约 100s，相关用例放宽超时。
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

const openDemo = async (page: Page) =>
  page.getByRole("button", { name: "打开演示项目", exact: true }).click();
/** 按 strong 精确匹配场景名（子串会误命中嵌 SVG text 的相邻 list-item）。 */
const gotoScene = (page: Page, name: string) =>
  page
    .locator(".scene-list-item")
    .filter({ has: page.locator("strong", { hasText: name }) })
    .first()
    .click();
/** 选中场景的第一条字幕并改写文本（fill 触发草稿更新，Tab 失焦提交）。 */
const editSubtitle = async (page: Page, scene: string, text: string) => {
  await gotoScene(page, scene);
  await page.locator(".timeline-clip.subtitle-clip").first().click();
  const field = page.getByLabel("字幕文本");
  await field.fill(text);
  await field.press("Tab");
};

test("B 预览字幕按初值插值（同一渲染函数）：number 0", async ({ page }) => {
  await openDemo(page);
  // 退房字幕第三条带 {{var_flag}}：预览按初值渲染为 0。
  await gotoScene(page, "退房");
  // 标尺 85% = 27.2s，落在插值字幕区间 24000–29000 内。
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.85, y: 10 } });
  await expect(page.getByTestId("preview-subtitle")).toContainText(
    "这一夜，你记下了 0 件不该被忘记的事。",
  );
});

test("B 未定义变量：渲染空串、校验警告不阻断、运行警告事件去重", async ({
  page,
}) => {
  test.setTimeout(240000);
  await openDemo(page);
  await gotoScene(page, "结局");
  const endingField = page.getByLabel("结局名称");
  await endingField.fill("未知 {{var_x}}");
  await endingField.press("Tab");

  // 校验面板出现警告级诊断（不阻断试玩）。
  await page.getByLabel("打开问题面板").click();
  const warnRow = page.locator(".issue-row.warning");
  await expect(warnRow).toContainText("插值变量");
  await expect(warnRow).toContainText("{{var_x}}");
  await expect(page.locator(".issue-row.block")).toHaveCount(0);

  await page.getByLabel("收起问题面板").click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 速死线：分支点「往左走」→ 走廊「往右走」→ 到达结局。
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "C 往左走。先去房间", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  // 结局标题：未定义 → 空串（保留前缀，花括号不残留）。
  await expect(page.getByTestId("ending-title")).toHaveText("未知 ", {
    timeout: 60000,
  });
  // 运行警告事件：含变量 ID，同一次游玩只记一条。
  const warnEvent = page
    .locator(".debug-event")
    .filter({ hasText: "插值警告" });
  await expect(warnEvent).toHaveCount(1);
  await expect(warnEvent).toContainText("var_x");
  await page.waitForTimeout(600);
  await expect(warnEvent).toHaveCount(1);
});

test("B 选项文本插值：选择点按钮按当前运行值渲染", async ({ page }) => {
  test.setTimeout(180000);
  await openDemo(page);
  await gotoScene(page, "走廊");
  await page.locator(".choice-marker").first().click();
  const branchText = page.getByLabel("选项文本").first();
  await branchText.fill("上去看一眼（发现 {{var_flag}}）");
  await branchText.press("Tab");

  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 第一个选择点在分支点 34s 处（真实时钟等待），选「往左走」进走廊，
  // 再选「先上楼」进走廊——到达改过文案的选择点（累计约 86s）。
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "C 往左走。先去房间", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "A 先上楼，把行李放进 303", exact: true })
    .click();
  // 触发走廊选择点时发现仍为初值 0，按钮文案按运行值渲染。
  await expect(
    page.getByRole("button", { name: "A 上去看一眼（发现 0）", exact: true }),
  ).toBeVisible({ timeout: 60000 });
});

test("B 安全：插值产物为纯文本，无元素注入", async ({ page }) => {
  await openDemo(page);
  await editSubtitle(
    page,
    "开场",
    "<img src=x onerror=1>这是一段占位开场字幕 {{var_flag}}",
  );
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.3, y: 10 } });
  const subtitle = page.getByTestId("preview-subtitle");
  await expect(subtitle).toContainText("<img src=x onerror=1>这是一段占位开场字幕 0");
  await expect(subtitle.locator("img")).toHaveCount(0);
  await expect(subtitle.locator("script")).toHaveCount(0);
});

test("A 开启回顾的结局：选择序列与四变量终值（原始值，不经插值）", async ({
  page,
}) => {
  test.setTimeout(240000);
  await openDemo(page);
  await gotoScene(page, "结局");
  await page.getByLabel("显示旅程回顾").check();
  for (const name of [
    "回顾变量 这一夜的发现",
    "回顾变量 已记 · 第一条",
    "回顾变量 已记 · 第二条",
    "回顾变量 已收 · 床头字条",
  ])
    await page.getByLabel(name, { exact: true }).check();
  // 结局文本本身带插值：标题显示「否」，回顾终值显示原始「false」（联动定案）。
  const endingField = page.getByLabel("结局名称");
  await endingField.fill("演示结局（记得吗 {{var_flag}}）");
  await endingField.press("Tab");

  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "B 往右走", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  await expect(page.getByTestId("ending-title")).toHaveText(
    "演示结局（记得吗 否）",
    { timeout: 30000 },
  );

  const recap = page.getByTestId("ending-recap");
  await expect(recap).toBeVisible();
  // 选择序列：场景名 → 选择提示 → 所选选项，与调试事件一致（首项是分支点）。
  await expect(recap.getByTestId("recap-item-0")).toContainText("分支点");
  await expect(recap.getByTestId("recap-item-0")).toContainText(
    "三条规则一闪而过",
  );
  await expect(recap.getByTestId("recap-item-0")).toContainText("第二条");
  await expect(
    page.locator(".debug-event").filter({ hasText: "选择提交" }).filter({ hasText: "scn_desk" }).first(),
  ).toContainText("第二条");
  // 变量终值：原始值（false / true），不是插值产物（否 / 是）。
  await expect(
    recap.getByTestId("recap-item-var-var_flag").locator("dd"),
  ).toHaveText("false");
  await expect(
    recap.getByTestId("recap-item-var-var_flag").locator("dd"),
  ).toHaveText("true");
  await expect(
    recap.getByTestId("recap-item-var-var_flag").locator("dd"),
  ).toHaveText("0");

  // 重新开始（三期起带 confirm 防误触）：回顾随新 Run 清空。
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "重新开始", exact: true })
    .first()
    .click();
  await expect(page.getByTestId("ending-recap")).toHaveCount(0);
});

test("A 未开启回顾的结局零回归：无回顾区", async ({ page }) => {
  test.setTimeout(240000);
  await openDemo(page);
  // 新演示 5 个结局默认都配置了回顾：先在死亡结局上取消回顾配置，
  // 再走速死线验证「未开启 → 无回顾区」的零回归。
  await gotoScene(page, "结局");
  await page.getByLabel("显示旅程回顾").uncheck();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "C 往左走。先去房间", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  await expect(page.getByTestId("ending-title")).toContainText(
    "通用结局 · 感谢试用本编辑器。",
    { timeout: 30000 },
  );
  await expect(page.getByTestId("ending-recap")).toHaveCount(0);
});

test("R4 「插入变量」下拉：在字幕文本光标处插入 {{id}}", async ({ page }) => {
  await openDemo(page);
  await gotoScene(page, "退房");
  await page.locator(".timeline-clip.subtitle-clip").first().click();
  const field = page.getByLabel("字幕文本");
  await field.click();
  await page
    .getByTestId("insert-variable-subtitle")
    .selectOption("var_flag");
  await expect(field).toHaveValue(/.*\{\{var_flag\}\}/);
  await field.press("Tab");
  // 提交后预览按初值渲染（退房字幕区间 24000–29000，标尺 85% 命中）。
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.85, y: 10 } });
  await expect(page.getByTestId("preview-subtitle")).toContainText("0");
});
