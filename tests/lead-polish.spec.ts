import { test, expect, type Page } from "@playwright/test";

/**
 * 首页搜索排序、快捷键速查表与项目描述（wb/lead-backup-menu 批次二）。
 * 覆盖：C2 最近项目搜索/排序/无匹配空态；C3 「?」呼出速查表；
 * C10 重命名弹窗维护项目描述并显示在卡片上。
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
/** 演示项目打开即复原（编辑不落盘）：持久化断言改在演示副本上验证。 */
const openDemoCopy = async (page: Page) => {
  await openDemo(page);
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
  await expect(page.locator(".project-name")).toHaveText("示例影游 · 副本");
};
const createProject = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "新建空白项目" }).click();
  await page.getByLabel("项目名称", { exact: true }).fill(name);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "创建项目" })
    .click();
  await expect(page.locator(".toast")).toContainText("项目已创建");
  await page.getByLabel("返回项目首页", { exact: true }).click();
};

test("首页最近项目：搜索过滤、无匹配空态、按名称排序", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("返回项目首页", { exact: true }).click();
  await createProject(page, "夜晚的来信");
  const cards = page.locator(".project-card");
  // 内置项目（示例影游等）也会出现在最近项目里：以当前基数为参照做相对断言。
  const base = await cards.count();
  await expect(base).toBeGreaterThanOrEqual(2);

  // 搜索命中其一
  const search = page.getByTestId("project-search");
  await search.fill("来信");
  await expect(cards).toHaveCount(1);
  await expect(
    cards.filter({ hasText: "夜晚的来信" }),
  ).toBeVisible();
  // 无匹配空态
  await search.fill("不存在的名字");
  await expect(page.getByTestId("project-search-empty")).toBeVisible();
  await page.getByRole("button", { name: "清除搜索" }).click();
  await expect(cards).toHaveCount(base);

  // 按名称排序：拼音序「示例影游」在「夜晚的来信」之前
  await page.getByRole("button", { name: "名称", exact: true }).click();
  await expect(cards.first()).toContainText("示例影游");
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(cards.first()).toContainText("夜晚的来信");
});

test("按 ? 呼出快捷键速查表，Esc 关闭，输入中不触发", async ({ page }) => {
  await openDemo(page);
  const overlay = page.getByTestId("shortcuts-modal");
  await page.keyboard.press("?");
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("时间轴");
  await expect(overlay).toContainText("Q");
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);

  // 焦点在场景名输入框时按 ? 是普通字符，不呼出速查表
  await page.getByLabel("场景名称", { exact: true }).click();
  await page.keyboard.press("?");
  await expect(overlay).toHaveCount(0);
});

test("重命名弹窗维护项目描述并显示在首页卡片上", async ({ page }) => {
  await openDemoCopy(page);
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "重命名与描述" }).click();
  const dialog = page.getByRole("dialog", { name: "重命名与描述" });
  await dialog.getByLabel("项目描述", { exact: true }).fill("一扇门，两种可能。");
  await dialog.getByRole("button", { name: "保存名称" }).click();
  await page.getByLabel("返回项目首页", { exact: true }).click();
  const copyCard = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .locator(".project-card");
  await expect(copyCard.locator(".card-desc")).toHaveText(
    "一扇门，两种可能。",
  );
  // 重载后描述仍在（localStorage 持久化）
  await page.reload();
  await expect(copyCard.locator(".card-desc")).toHaveText(
    "一扇门，两种可能。",
  );
});
