import { test, expect, type Page } from "@playwright/test";

/**
 * 功能磁贴「功能入口」（feat/tile-entry）。
 * - 磁贴语义从「新建快捷方式」升级为功能入口：有项目时先弹轻量选择弹窗
 *   （标题=磁贴名）：主按钮打开最近项目（按当前排序第一项，含内置演示）
 *   并落对应工作区；次按钮走既有创建弹窗 + createLanding 落地；
 * - 空项目列表（首页空态）直接弹创建弹窗；
 * - 磁贴 → 工作区映射沿用 createLanding：首页设计→home 工作区、
 *   剧情分支→剧情图、AI编排→AI 工作区、试玩调试→时间轴（空项目 toast 守卫）；
 * - 选择弹窗取消 / Esc / 遮罩关闭无副作用；模板中心 / 演示项目磁贴与
 *   新建大卡片行为不变（零回归）。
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

/** 从指定磁贴走「选择弹窗 → 新建项目并进入 → 填名称 → 创建」全流程。 */
async function createFromTile(page: Page, tileId: string, name: string) {
  await page.getByTestId(tileId).click();
  const entry = page.getByTestId("tile-entry-dialog");
  await expect(entry).toBeVisible();
  await page.getByTestId("tile-entry-create").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill(name);
  await dialog.getByRole("button", { name: /创建项目/ }).click();
}

/** 编辑器顶栏「返回项目首页」。 */
const backHome = (page: Page) =>
  page.getByRole("button", { name: "返回项目首页", exact: true }).click();

/** 首页「最近项目」计数（内置演示项目 + 用户项目）。 */
async function recentCount(page: Page) {
  const header = page
    .locator(".section-header")
    .filter({ hasText: "最近项目" });
  return Number(await header.locator("h2 span").first().innerText());
}

test("首页设计磁贴：主按钮打开最近项目（演示）落首页工作区", async ({
  page,
}) => {
  await page.getByTestId("feature-tile-home").click();
  const entry = page.getByTestId("tile-entry-dialog");
  await expect(entry).toBeVisible();
  // 弹窗标题 = 磁贴名（role=dialog 的 aria-label），主按钮 = 打开最近项目。
  await expect(page.getByRole("dialog", { name: "首页设计" })).toBeVisible();
  const openRecent = page.getByTestId("tile-entry-open-recent");
  await expect(openRecent).toHaveText(
    "打开「示例影游」并进入首页设计",
  );
  await openRecent.click();
  // 演示自带首页配置：落首页工作区的编辑视图。
  await expect(page.getByTestId("home-editor")).toBeVisible();
  await expect(page.locator(".project-name")).toHaveText("示例影游");
});

test("剧情分支磁贴：主按钮打开最近项目落剧情图画布", async ({ page }) => {
  await page.getByTestId("feature-tile-graph").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  await page.getByTestId("tile-entry-open-recent").click();
  await expect(page.locator(".graph-workspace")).toBeVisible();
  await expect(page.locator(".workspace-tabs button.active")).toHaveText(
    /剧情图/,
  );
  await expect(page.locator(".project-name")).toHaveText("示例影游");
});

test("AI编排磁贴：主按钮打开最近项目并进入 AI 工作区", async ({ page }) => {
  await page.getByTestId("feature-tile-ai").click();
  await expect(page.getByRole("dialog", { name: "AI编排" })).toBeVisible();
  await expect(page.getByTestId("tile-entry-open-recent")).toHaveText(
    "打开「示例影游」并进入AI编排",
  );
  await page.getByTestId("tile-entry-open-recent").click();
  await expect(page.getByTestId("ai-studio")).toBeVisible();
  await expect(page.getByTestId("workspace-ai")).toHaveClass(/active/);
  await expect(page.locator(".project-name")).toHaveText("示例影游");
});

test("试玩调试磁贴：主按钮打开最近项目（非空）落时间轴且无空项目提示", async ({
  page,
}) => {
  await page.getByTestId("feature-tile-play").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  await page.getByTestId("tile-entry-open-recent").click();
  await expect(page.locator(".workspace-tabs button.active")).toHaveText(
    /时间轴/,
  );
  await expect(page.locator(".project-name")).toHaveText("示例影游");
  // 演示有场景：空项目 toast 守卫不触发。
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("次按钮：四磁贴走创建弹窗且落地正确", async ({ page }) => {
  // 首页设计 → 新项目落首页工作区（未配置 → 启用引导）。
  await createFromTile(page, "feature-tile-home", "磁贴入口-首页");
  await expect(page.getByTestId("home-editor")).toBeVisible();
  await expect(page.getByTestId("home-enable")).toBeVisible();
  await backHome(page);
  // 剧情分支 → 剧情图画布。
  await createFromTile(page, "feature-tile-graph", "磁贴入口-剧情图");
  await expect(page.locator(".graph-workspace")).toBeVisible();
  await backHome(page);
  // AI 编排 → AI 工作区，不打开变量面板。
  await createFromTile(page, "feature-tile-ai", "磁贴入口-AI");
  await expect(page.getByTestId("ai-studio")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await backHome(page);
  // 试玩调试 → 空项目守卫照旧：落时间轴 + toast。
  await createFromTile(page, "feature-tile-play", "磁贴入口-试玩");
  await expect(page.locator(".editor-empty")).toBeVisible();
  await expect(page.locator(".toast")).toContainText(
    "先添加素材与场景，再试玩调试",
  );
});

test("选择弹窗取消与 Esc：无副作用（项目数不变、停留首页）", async ({
  page,
}) => {
  const before = await recentCount(page);
  await page.getByTestId("feature-tile-graph").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  // 取消按钮（弹窗右上角关闭）。
  await page.getByRole("button", { name: "关闭弹窗" }).click();
  await expect(page.getByTestId("home-create")).toBeVisible();
  await expect(page.getByTestId("tile-entry-dialog")).toHaveCount(0);
  // Esc 关闭。
  await page.getByTestId("feature-tile-ai").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("home-create")).toBeVisible();
  await expect(page.getByTestId("tile-entry-dialog")).toHaveCount(0);
  expect(await recentCount(page)).toBe(before);
});

test("空项目列表（空态）：点磁贴直接弹创建弹窗，不弹选择", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("storycut.prototype.projects.v1", "[]");
  });
  await page.reload();
  await expect(page.locator(".home-empty")).toBeVisible();
  await page.getByTestId("feature-tile-graph").click();
  await expect(page.getByTestId("tile-entry-dialog")).toHaveCount(0);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill("空态磁贴新建");
  await dialog.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.locator(".graph-workspace")).toBeVisible();
});


test("意图不串味：选择弹窗取消后改用大卡片创建，仍落默认时间轴", async ({
  page,
}) => {
  await page.getByTestId("feature-tile-graph").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("home-create").click();
  const createDialog = page.getByRole("dialog");
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("项目名称").fill("大卡片默认落地");
  await createDialog.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.locator(".editor-empty")).toBeVisible();
  await expect(page.locator(".workspace-tabs button.active")).toHaveText(
    /时间轴/,
  );
  await expect(page.locator(".graph-workspace")).toHaveCount(0);
});

test("新建空白项目卡创建仍落默认时间轴（零回归）", async ({ page }) => {
  await page.locator(".new-project-card").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill("空白卡默认落地");
  await dialog.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.locator(".editor-empty")).toBeVisible();
  await expect(page.locator(".workspace-tabs button.active")).toHaveText(
    /时间轴/,
  );
});
