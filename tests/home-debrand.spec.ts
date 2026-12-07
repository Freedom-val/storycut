import { test, expect, type Page } from "@playwright/test";

/**
 * 首页去演示化 + LibTV 式重构（wb/home-rebrand）。
 * - 品牌标识 StoryCutMark（侧栏 / 应用头部）；
 * - 左侧栏导航（首页 / 模板中心 / 打开演示项目 / 导入备份）；
 * - 新建大卡片（home-create）+ 六格功能瓦片行；
 * - 首页无演示插画与《示例影游》具名（演示项目卡片内容除外）；
 * - 契约零回归：template-center-open / project-search / import-backup /
 *   打开演示项目按钮行为。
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

test("R1 品牌标识与 LibTV 骨架：侧栏 + 新建大卡片 + 瓦片行", async ({ page }) => {
  await expect(page.getByTestId("storycut-mark").first()).toBeVisible();
  await expect(page.locator(".home-sidebar")).toBeVisible();
  await expect(page.getByTestId("home-create")).toBeVisible();
  await expect(page.locator(".home-create-card")).toContainText("新建项目");
  const tiles = page.locator(".feature-tile");
  await expect(tiles).toHaveCount(6);
  for (const label of ["剧情分支", "AI编排", "试玩调试", "首页设计", "模板中心", "演示项目"]) {
    await expect(tiles.filter({ hasText: label })).toHaveCount(1);
  }
});

test("R2 首页无演示插画与具名字样（演示项目卡片除外）", async ({ page }) => {
  const shell = page.locator(".home-shell");
  await expect(shell).toBeVisible();
  // hero 已删除：无演示横幅、无新手引导。
  await expect(page.locator(".hero")).toHaveCount(0);
  await expect(page.locator(".quick-guide")).toHaveCount(0);
  // 侧栏 / 新建卡片区域不出现演示具名。
  await expect(page.locator(".home-sidebar")).not.toContainText("示例影游");
  await expect(page.locator(".home-create-card")).not.toContainText("演示");
  // 演示项目卡片本身保留其内容（含门插画与名称），是唯一合法出现处。
  const demoCard = page
    .locator(".project-card")
    .filter({ hasText: "示例影游" });
  await expect(demoCard).toBeVisible();
  await expect(demoCard.locator("svg.scene-art").first()).toBeVisible();
});

test("R3 侧栏三入口可达：模板中心 / 打开演示项目 / 导入备份", async ({ page }) => {
  // 模板中心（testid 保留，位于侧栏）。
  await page.getByTestId("template-center-open").click();
  await expect(page.getByLabel("返回首页", { exact: true })).toBeVisible();
  await page.getByLabel("返回首页", { exact: true }).click();
  await expect(page.getByTestId("home-create")).toBeVisible();
  // 打开演示项目（按钮名保留）。
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await expect(page.getByLabel("场景名称", { exact: true })).toBeVisible();
  await page.getByLabel("返回项目首页", { exact: true }).click();
  // 导入备份（testid 保留，位于侧栏；隐藏 input 同在）。
  await expect(page.getByTestId("import-backup")).toBeVisible();
  await expect(page.getByTestId("import-backup-input")).toHaveCount(1);
});

test("R4 新建大卡片打开创建弹窗，弹窗文案如实", async ({ page }) => {
  await page.getByTestId("home-create").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("从零开始");
  await expect(dialog).not.toContainText("演示视频");
});

test("R5 搜索 / 排序契约零回归", async ({ page }) => {
  await expect(page.getByTestId("project-search")).toBeVisible();
  await page.getByTestId("project-search").fill("不存在的名字");
  await expect(page.getByTestId("project-search-empty")).toBeVisible();
  await page.getByRole("button", { name: "清除搜索" }).click();
  await expect(page.locator(".project-card").first()).toBeVisible();
});
