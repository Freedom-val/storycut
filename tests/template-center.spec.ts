import { test, expect, type Page } from "@playwright/test";

// 本任务（template-center）新增用例：只覆盖模板中心独立视图与编辑器顶栏「存为模板」。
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
/** 模板卡片：按右上角「模板」标签区分，首页与模板中心共用同一渲染器。 */
const templateWrap = (page: Page) =>
  page.locator(".project-card-wrap").filter({
    has: page.locator(".project-tag", { hasText: "模板" }),
  });
const demoWrap = (page: Page) =>
  recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游" });
/** 模板中心网格内的卡片（该视图没有「新建空白项目」卡片）。 */
const centerCards = (page: Page) =>
  page.locator(".project-grid .project-card-wrap");
/** 模板中心顶栏返回按钮。 */
const centerBack = (page: Page) => page.getByTestId("template-center-back");
const editorBack = (page: Page) =>
  page.getByRole("button", { name: "返回项目首页", exact: true });

/** 打开演示项目，在编辑器顶栏存为模板，再返回首页。 */
async function saveDemoTemplateFromEditor(page: Page) {
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await expect(editorBack(page)).toBeVisible();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "存为模板" }).click();
  await expect(page.getByText("已存为模板")).toBeVisible();
  await editorBack(page).click();
}

test("R1 编辑器顶栏「存为模板」：toast 后首页模板区出现卡片且出现「更多模板」", async ({
  page,
}) => {
  // 无模板时只有常驻的 hero 入口，「更多模板 ›」不显示。
  await expect(page.getByTestId("template-center-open")).toBeVisible();
  await expect(page.getByTestId("template-center-more")).toHaveCount(0);

  await saveDemoTemplateFromEditor(page);

  await expect(
    page.locator(".section-header").filter({ hasText: "模板" }),
  ).toBeVisible();
  const tpl = templateWrap(page);
  await expect(tpl).toHaveCount(1);
  await expect(tpl.locator(".project-tag")).toHaveText("模板");
  await expect(tpl.locator(".project-card-info")).toContainText("18 个场景");
  await expect(page.getByTestId("template-center-more")).toBeVisible();
});

test("R1 试玩模式顶栏不出现「存为模板」", async ({ page }) => {
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await page.getByTestId("file-menu").click();
  await expect(page.getByRole("menuitem", { name: "存为模板" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByText("试玩模式", { exact: true })).toBeVisible();
  await expect(page.getByTestId("file-menu")).toHaveCount(0);
  await page.getByRole("button", { name: "退出试玩" }).click();
  await page.getByTestId("file-menu").click();
  await expect(page.getByRole("menuitem", { name: "存为模板" })).toBeVisible();
});

test("R2 无模板时 hero 常驻入口进入空态", async ({ page }) => {
  await page.getByTestId("template-center-open").click();
  await expect(page.locator(".template-center-title h1")).toContainText(
    "模板中心",
  );
  await expect(page.getByText("复用整个项目").first()).toBeVisible();
  await expect(page.locator(".template-empty")).toBeVisible();
  await expect(page.getByText("还没有模板", { exact: true })).toBeVisible();
  await expect(page.locator(".template-empty")).toContainText(
    "沉淀为可复用的起点",
  );
  // 无模板时不显示搜索框；顶栏返回按钮与空态返回按钮都在。
  await expect(page.getByTestId("template-center-search")).toHaveCount(0);
  await expect(centerBack(page)).toBeVisible();
  await expect(
    page.locator(".template-empty").getByRole("button", { name: "返回首页" }),
  ).toBeVisible();

  await centerBack(page).click();
  await expect(page.getByTestId("home-create")).toBeVisible();
  await expect(page.locator(".template-empty")).toHaveCount(0);
});

test("R2 首页「更多模板 ›」进入中心且卡片数量正确", async ({ page }) => {
  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "存为模板" }).click();
  await expect(page.getByText("已存为模板")).toBeVisible();
  await demo.hover();
  await demo.getByRole("button", { name: "存为模板" }).click();
  await expect(templateWrap(page)).toHaveCount(2);

  await page.getByTestId("template-center-more").click();
  await expect(page.getByTestId("template-center-search")).toBeVisible();
  await expect(page.locator(".template-center-title h1")).toContainText("2");
  await expect(centerCards(page)).toHaveCount(2);
  // 卡片与首页模板区一致：封面 + 名称 + 场景 / 结局数。
  await expect(centerCards(page).first()).toContainText("18 个场景");
  await expect(centerCards(page).first().locator(".project-tag")).toHaveText(
    "模板",
  );
});

test("R2 中心搜索：忽略大小写与首尾空格，无匹配给出空态", async ({ page }) => {
  // 造一个带拉丁字符名的模板，用于验证大小写不敏感。
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("Door 门");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await editorBack(page).click();
  const wrap = recentGrid(page)
    .locator(".project-card-wrap")
    .filter({ hasText: "Door 门" });
  await wrap.hover();
  await wrap.getByRole("button", { name: "存为模板" }).click();
  await expect(page.getByText("已存为模板")).toBeVisible();

  await page.getByTestId("template-center-open").click();
  const search = page.getByTestId("template-center-search");
  await expect(centerCards(page)).toHaveCount(1);

  await search.fill("door");
  await expect(centerCards(page)).toHaveCount(1);
  await search.fill("  dOoR  ");
  await expect(centerCards(page)).toHaveCount(1);

  await search.fill("不存在");
  await expect(centerCards(page)).toHaveCount(0);
  await expect(page.getByText("没有匹配的模板", { exact: true })).toBeVisible();

  await search.fill("  ");
  await expect(centerCards(page)).toHaveCount(1);
});

test("R2 中心「使用模板」进入编辑器，返回后新项目置顶且模板仍在", async ({
  page,
}) => {
  await saveDemoTemplateFromEditor(page);
  await page.getByTestId("template-center-open").click();

  const card = centerCards(page).first();
  await card.hover();
  await card.getByTestId("template-use").click();
  await expect(editorBack(page)).toBeVisible();
  await editorBack(page).click();

  await expect(
    recentGrid(page).locator(".project-card-wrap").first().locator("strong"),
  ).toHaveText("示例影游 · 新项目");
  await expect(templateWrap(page)).toHaveCount(1);
});

test("R2 中心内删除模板：confirm 后列表更新，删空后显示空态", async ({
  page,
}) => {
  await saveDemoTemplateFromEditor(page);
  await page.getByTestId("template-center-open").click();
  await expect(centerCards(page)).toHaveCount(1);

  const card = centerCards(page).first();
  // 取消确认时卡片保留。
  page.once("dialog", (d) => d.dismiss());
  await card.hover();
  await card.getByRole("button", { name: "删除模板" }).click();
  await expect(centerCards(page)).toHaveCount(1);

  page.once("dialog", (d) => d.accept());
  await card.hover();
  await card.getByRole("button", { name: "删除模板" }).click();
  await expect(page.getByText("已删除模板")).toBeVisible();
  await expect(centerCards(page)).toHaveCount(0);
  await expect(page.getByText("还没有模板", { exact: true })).toBeVisible();

  // 回首页后模板区整区隐藏。
  await centerBack(page).click();
  await expect(
    page.locator(".section-header").filter({ hasText: "模板" }),
  ).toHaveCount(0);
});

test("R2 从中心使用模板再返回首页落在 home 视图，搜索词重置", async ({
  page,
}) => {
  await saveDemoTemplateFromEditor(page);
  await page.getByTestId("template-center-more").click();

  const search = page.getByTestId("template-center-search");
  await search.fill("zzz");
  await expect(centerCards(page)).toHaveCount(0);
  await search.fill("");

  const card = centerCards(page).first();
  await card.hover();
  await card.getByTestId("template-use").click();
  await expect(editorBack(page)).toBeVisible();
  await editorBack(page).click();

  // 落在项目首页视图，而不是滞留在模板中心。
  await expect(page.getByTestId("home-create")).toBeVisible();
  await expect(page.getByTestId("template-center-search")).toHaveCount(0);

  // 再次进入中心：搜索词已重置为空（组件卸载即清空）。
  await page.getByTestId("template-center-open").click();
  await expect(page.getByTestId("template-center-search")).toHaveValue("");
});
