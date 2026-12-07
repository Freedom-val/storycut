import { test, expect, type Page } from "@playwright/test";

// 本任务（home-templates）新增用例，只覆盖首页项目管理交互与模板功能。
// 既有 spec 一律不改；这里独立维护运行时错误断言。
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

/** 最近项目网格（含「新建空白项目」卡片的那一个），用于避开模板区同名卡片。 */
const recentGrid = (page: Page) =>
  page.locator(".project-grid").filter({
    has: page.locator(".new-project-card"),
  });
/** 模板区卡片：按右上角「模板」标签区分，避免与同名项目卡混淆。 */
const templateWrap = (page: Page) =>
  page.locator(".project-card-wrap").filter({
    has: page.locator(".project-tag", { hasText: "模板" }),
  });
const demoWrap = (page: Page) =>
  recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游" });

test("R1 悬停演示项目卡片浮现操作条：有重置演示、无删除", async ({ page }) => {
  const demo = demoWrap(page);
  const actions = demo.locator(".project-actions");
  await expect(actions).toHaveCSS("opacity", "0");
  await demo.hover();
  await expect(actions).toHaveCSS("opacity", "1");
  for (const name of [
    "打开项目",
    "重命名项目",
    "创建项目副本",
    "存为模板",
    "重置演示",
  ])
    await expect(demo.getByRole("button", { name })).toBeVisible();
  await expect(demo.getByRole("button", { name: "删除项目" })).toHaveCount(0);
});

test("R1 键盘可达：聚焦卡片即显示操作条，Tab 进入并 Enter 打开", async ({
  page,
}) => {
  const demo = demoWrap(page);
  const actions = demo.locator(".project-actions");
  await demo.locator(".project-card").focus();
  await expect(actions).toHaveCSS("opacity", "1");
  await page.keyboard.press("Tab");
  await expect(demo.getByRole("button", { name: "打开项目" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "返回项目首页", exact: true }),
  ).toBeVisible();
});

test("R1 重命名：新建项目改名后刷新仍保持", async ({ page }) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("旧名字");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page
    .getByRole("button", { name: "返回项目首页", exact: true })
    .click();

  const wrap = recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "旧名字" });
  await wrap.hover();
  await wrap.getByRole("button", { name: "重命名项目" }).click();
  const input = page.getByLabel("项目名称", { exact: true });
  await expect(input).toHaveValue("旧名字");
  // 空名校验沿用新建弹窗文案，原名称不变。
  await input.fill("   ");
  await page.getByRole("button", { name: "保存名称", exact: true }).click();
  await expect(page.getByText("请输入项目名称", { exact: true })).toBeVisible();
  await input.fill("新名字");
  await page.getByRole("button", { name: "保存名称", exact: true }).click();
  await expect(
    page.locator(".project-card").filter({ hasText: "新名字" }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.locator(".project-card").filter({ hasText: "新名字" }),
  ).toBeVisible();
});

test("R1 创建副本：出现「 · 副本」卡片，打开后场景数与原项目一致", async ({
  page,
}) => {
  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "创建项目副本" }).click();
  await expect(page.getByText("已创建副本")).toBeVisible();

  const copy = recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" });
  await expect(copy).toHaveCount(1);
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  // 演示项目 18 个场景，副本内部结构完整复制。
  await expect(page.locator(".scene-list-item")).toHaveCount(18);
});

test("R1 删除：confirm 后副本卡片消失且刷新后仍不存在", async ({ page }) => {
  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "创建项目副本" }).click();
  const copy = recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" });
  await expect(copy).toHaveCount(1);

  // 取消确认时保留卡片。
  page.once("dialog", (d) => d.dismiss());
  await copy.hover();
  await copy.getByRole("button", { name: "删除项目" }).click();
  await expect(copy).toHaveCount(1);

  // 确认后删除并持久化。
  page.once("dialog", (d) => d.accept());
  await copy.hover();
  await copy.getByRole("button", { name: "删除项目" }).click();
  await expect(page.getByText("已删除")).toBeVisible();
  await expect(copy).toHaveCount(0);

  await page.reload();
  await expect(
    recentGrid(page)
      .locator(".project-card-wrap")
      .filter({ hasText: "示例影游 · 副本" }),
  ).toHaveCount(0);
});

test("R2 存为模板并使用：进入编辑器、新项目置顶、模板仍在", async ({
  page,
}) => {
  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "存为模板" }).click();
  await expect(page.getByText("已存为模板")).toBeVisible();

  await expect(
    page.locator(".section-header").filter({ hasText: "模板" }),
  ).toBeVisible();
  const tpl = templateWrap(page);
  await expect(tpl).toHaveCount(1);
  await expect(tpl.locator(".project-tag")).toHaveText("模板");
  await expect(tpl.locator(".project-card-info")).toContainText("18 个场景");

  await tpl.hover();
  await tpl.getByTestId("template-use").click();
  await page
    .getByRole("button", { name: "返回项目首页", exact: true })
    .click();

  // 最近项目首位是从模板创建的新项目，模板本身不被消耗。
  await expect(
    recentGrid(page).locator(".project-card-wrap").first().locator("strong"),
  ).toHaveText("示例影游 · 新项目");
  await expect(templateWrap(page)).toHaveCount(1);
});

test("R2 删除模板：confirm 后模板区隐藏", async ({ page }) => {
  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "存为模板" }).click();
  const tpl = templateWrap(page);
  await expect(tpl).toHaveCount(1);

  page.once("dialog", (d) => d.accept());
  await tpl.hover();
  await tpl.getByRole("button", { name: "删除模板" }).click();
  await expect(tpl).toHaveCount(0);
  await expect(
    page.locator(".section-header").filter({ hasText: "模板" }),
  ).toHaveCount(0);
});

test("R3 空态：没有任何项目时显示引导与新建入口", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("storycut.prototype.projects.v1", "[]");
  });
  await page.reload();
  await expect(page.locator(".home-empty")).toBeVisible();
  await expect(page.getByText("还没有任何项目")).toBeVisible();
  await expect(page.locator(".project-card")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "新建空白项目", exact: true }),
  ).toBeVisible();
});
