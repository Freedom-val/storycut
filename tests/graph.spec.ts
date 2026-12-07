import { test, expect, type Page } from "@playwright/test";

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
const toGraph = (page: Page) =>
  page.getByRole("button", { name: "剧情图", exact: true }).click();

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

async function dragBranchToScene(
  page: Page,
  branchId: string,
  sceneId: string,
) {
  const from = await page.getByTestId(`port-${branchId}`).boundingBox();
  const to = await page.getByTestId(`node-${sceneId}`).boundingBox();
  expect(from).toBeTruthy();
  expect(to).toBeTruthy();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, {
    steps: 12,
  });
  await expect(page.getByTestId(`node-${sceneId}`)).toBeVisible();
  await page.mouse.up();
}

test("R1 拓扑分层：入口在左，结局有旗标", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  // 短演示：开场 → 分支点 → 走廊 / 结局 → 结局，列数较少。
  const cols = Number(
    await page.locator(".graph-canvas").getAttribute("data-columns"),
  );
  expect(cols).toBeGreaterThanOrEqual(3);
  expect(cols).toBeLessThanOrEqual(6);
  const road = (await page.getByTestId("node-scn_road").boundingBox())!;
  const dawn = (await page.getByTestId("node-scn_end_dawn").boundingBox())!;
  expect(road.x + road.width).toBeLessThan(dawn.x);
  await expect(
    page.locator(".scene-node:not(.home-root-node) .node-flag"),
  ).toHaveCount(1);
  await expect(page.getByTestId("node-scn_end_dawn")).toContainText("结局");
});

test("R2/R3 分支边数量与标签", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await expect(page.locator(".edge-branch")).toHaveCount(2);
  await expect(page.locator('.edge-branch[data-connected="true"]')).toHaveCount(
    2,
  );
  await expect(page.locator(".edge-jump")).toHaveCount(2);
  await expect(page.locator(".edge-label")).toHaveCount(2);
  await expect(page.getByTestId("label-bra_demo_left")).toContainText("往左走");
  await expect(page.getByTestId("label-bra_demo_right")).toContainText("往右走");
});

test("R2 未连接分支渲染为虚线桩与徽标", async ({ page }) => {
  await openDemoCopy(page);
  await toGraph(page);
  // 清空左线目标
  await page.getByTestId("label-bra_demo_left").click();
  await page.getByLabel("跳转目标").selectOption("");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(
    page.locator('.edge-branch[data-connected="false"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId("unconnected-bra_demo_left")).toBeVisible();
  await expect(page.getByTestId("label-bra_demo_left")).toContainText("未连接");
});

test("R4 拖拽端口到目标场景写入 target 并持久化", async ({ page }) => {
  await openDemoCopy(page);
  await toGraph(page);
  await dragBranchToScene(page, "bra_demo_left", "scn_end_dawn");
  await expect(page.getByTestId("label-bra_demo_left")).toContainText("结局");
  await expect(
    page.locator('.edge-branch[data-branch="bra_demo_left"]'),
  ).toHaveAttribute("data-target", "scn_end_dawn");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await page.reload();
  await page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .hover();
  await page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .getByRole("button", { name: "打开项目" })
    .click();
  await toGraph(page);
  await expect(
    page.locator('.edge-branch[data-branch="bra_demo_left"]'),
  ).toHaveAttribute("data-target", "scn_end_dawn");
});

test("R4 拖到源场景自身被拒绝且模型不变", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await dragBranchToScene(page, "bra_demo_left", "scn_desk");
  await expect(
    page.locator('.edge-branch[data-branch="bra_demo_left"]'),
  ).toHaveAttribute("data-target", "scn_hall");
});

test("R4 拖拽中按 Esc 取消不改动模型", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  const from = (await page.getByTestId("port-bra_demo_left").boundingBox())!;
  const to = (await page.getByTestId("node-scn_end_dawn").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(
    page.locator('.edge-branch[data-branch="bra_demo_left"]'),
  ).toHaveAttribute("data-target", "scn_hall");
});

test("R3 一条边都没有时显示引导文案", async ({ page }) => {
  await page.getByTestId("home-create").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("项目名称").fill("空图");
  await dialog.getByRole("button", { name: /创建项目/ }).click();
  await toGraph(page);
  await expect(page.locator(".edge-label")).toHaveCount(0);
  await expect(page.getByText(/还没有连线|拖拽|分支/)).toBeVisible();
});

test("R1 悬空 target 与入口缺失都不产生 NaN 坐标", async ({ page }) => {
  await openDemoCopy(page);
  await page.evaluate(() => {
    const raw = localStorage.getItem("storycut.prototype.projects.v1");
    const all = JSON.parse(raw ?? "[]") as Array<{
      id: string;
      entry: string | null;
      scenes: Array<{
        choices: Array<{ branches: Array<{ id: string; target: string | null }> }>;
      }>;
    }>;
    const copy = all.find(
      (p) => p.id !== "prj_inn_demo" && !p.id.startsWith("tpl"),
    )!;
    copy.entry = null;
    copy.scenes[1].choices[0].branches[0].target = "scn_missing";
    localStorage.setItem("storycut.prototype.projects.v1", JSON.stringify(all));
  });
  await page.reload();
  await page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .hover();
  await page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .getByRole("button", { name: "打开项目" })
    .click();
  await toGraph(page);
  const box = await page.getByTestId("node-scn_road").boundingBox();
  expect(box).toBeTruthy();
  expect(Number.isFinite(box!.x)).toBe(true);
  await expect(page.getByTestId("unconnected-bra_demo_left")).toBeVisible();
});

test("R4 点击连线选中分支并与属性面板联动", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await page.getByTestId("label-bra_demo_left").click();
  await expect(page.getByLabel("跳转目标")).toHaveValue("scn_hall");
  await page.getByTestId("label-bra_demo_right").click();
  await expect(page.getByLabel("跳转目标")).toHaveValue("scn_end_dawn");
});
