import { test, expect, type Page } from "@playwright/test";
import type { Project } from "../src/model";

/**
 * 菜单模式移除验收 + 旧数据兼容（菜单模式退场，图像映射成为唯一首页形态）：
 * - 编辑器：模式分段控件（home-mode）与菜单编辑块（菜单项列表 / 类型下拉 /
 *   增删排序 / 布局预设 / 主视觉挂载 / 实时预览小窗）全部不存在；
 * - 运行时：竖排菜单（.home-menu）与主视觉（home-visual / 插画回退容器）不再
 *   渲染；旧菜单项目迁移后 hotspots 为空 → 标题区 + 底图 + 空热区引导提示
 *   （不白屏）+ HOME_NO_START 警告引导框选；
 * - 旧数据兼容：含 mode:"menu" / layout / menu / visualAssetId 的旧记录加载
 *   不炸，未知字段忽略（零迁移），已知字段照常保留。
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

/** 旧菜单模式记录：mode/layout/menu/visualAssetId 齐全，无任何热区。 */
const legacyMenuProject = (id: string): Project =>
  ({
    format: "storycut-prototype/1",
    id,
    name: "旧菜单项目",
    revision: 0,
    savedAt: "2026-10-26T00:00:00.000Z",
    entry: "scn_a",
    assets: [
      {
        id: "ast_main",
        name: "主视频.mp4",
        type: "video",
        durationMs: 60000,
        art: "hall",
      },
    ],
    variables: [],
    scenes: [
      {
        id: "scn_a",
        name: "第一幕",
        art: "hall",
        videos: [
          { id: "vcl_main", assetId: "ast_main", startMs: 0, inMs: 0, outMs: 60000 },
        ],
        subtitles: [],
        audios: [],
        choices: [],
        completion: { type: "ending", text: "终" },
      },
    ],
    home: {
      mode: "menu",
      layout: "center",
      visualAssetId: "ast_main",
      title: "老作品",
      menu: [
        { id: "m_start", type: "start", text: "开始游戏" },
        { id: "m_continue", type: "continue", text: "继续游戏" },
      ],
    },
  }) as unknown as Project;

async function openInjected(page: Page, project: Project) {
  await page.addInitScript(
    (data: { project: string; id: string }) => {
      localStorage.setItem("storycut.prototype.projects.v1", data.project);
      sessionStorage.setItem("storycut.active", data.id);
    },
    { project: JSON.stringify([project]), id: project.id },
  );
  await page.goto("/");
  await expect(page.locator(".project-name")).toHaveText(project.name);
}

test("编辑器：模式分段控件与菜单编辑块全部不存在，进工作区直接是映射画布", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await page.getByLabel("首页工作区").click();
  await expect(page.getByTestId("home-editor")).toBeVisible();
  // 模式分段控件已删：图像映射即唯一形态，无需选择。
  await expect(page.getByTestId("home-mode")).toHaveCount(0);
  // 菜单编辑块已删：菜单项列表 / 类型下拉 / 添加按钮 / 布局预设 / 主视觉 /
  // 实时预览小窗。
  await expect(page.getByTestId("home-add-menu")).toHaveCount(0);
  await expect(page.getByTestId("home-add-type")).toHaveCount(0);
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  await expect(page.getByLabel("布局预设")).toHaveCount(0);
  await expect(page.getByLabel("主视觉素材")).toHaveCount(0);
  await expect(page.locator(".home-menu-item")).toHaveCount(0);
  // 保留块健在：三画布 tab + 标题区表单 + 背景音乐挂载 + 检查点开关。
  await expect(page.getByTestId("home-canvas-tab")).toBeVisible();
  await expect(page.getByLabel("首页标题")).toBeVisible();
  await expect(page.getByLabel("背景音乐素材")).toBeVisible();
  await expect(page.getByTestId("home-checkpoint")).toBeVisible();
  // 演示底图 ast_fog 无真实文件：首页画布落在上传区（不是丢失报错）。
  await expect(page.getByTestId("home-image-drop")).toBeVisible();
});

test("运行时：竖排菜单与主视觉不再渲染；旧菜单项目迁移后显示空热区引导", async ({
  page,
}) => {
  await openInjected(page, legacyMenuProject("prj_menu_legacy"));
  // 加载不炸（页面无错误由 afterEach 把关）：试玩进入首页外壳。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const screen = page.getByTestId("home-screen");
  await expect(screen).toBeVisible();
  // 竖排菜单 / 主视觉 / 菜单项按钮全部不再渲染。
  await expect(page.locator(".home-menu")).toHaveCount(0);
  await expect(page.getByTestId("home-visual")).toHaveCount(0);
  await expect(page.getByTestId("home-visual-fallback")).toHaveCount(0);
  await expect(page.locator("[data-testid^='home-menu-']")).toHaveCount(0);
  // 旧记录的已知字段照常生效：标题区渲染（旧 visualAssetId 已忽略，
  // 未配置底图 → 无插画容器，仅纯色底 + 引导提示，不白屏）。
  await expect(screen).toContainText("老作品");
  await expect(page.getByTestId("home-map-art")).toHaveCount(0);
  // hotspots 为空：空热区引导提示条（不白屏、无热区按钮）。
  await expect(page.getByTestId("home-map-empty")).toContainText(
    "尚未定义交互热区，请在编辑器中框选",
  );
  await expect(page.locator(".home-hotspot")).toHaveCount(0);
});

test("旧菜单记录触发 HOME_NO_START 警告，定位跳首页工作区", async ({
  page,
}) => {
  await openInjected(page, legacyMenuProject("prj_menu_legacy_warn"));
  await page.getByRole("button", { name: "检查", exact: true }).click();
  // 菜单配置不迁移：无 start 热区 = 缺开始入口，警告引导去框选。
  await expect(
    page.locator(".issue-row").filter({ hasText: "HOME_NO_START" }),
  ).toHaveCount(1);
  await page
    .locator(".issue-row")
    .filter({ hasText: "HOME_NO_START" })
    .click();
  await expect(page.getByLabel("首页工作区")).toHaveClass(/active/);
  await expect(page.getByTestId("home-editor")).toBeVisible();
});

test("旧菜单记录存储零迁移：未知字段原样保留，已知字段照常读写", async ({
  page,
}) => {
  await openInjected(page, legacyMenuProject("prj_menu_legacy_store"));
  // 改标题并保存：persist 只写已知字段校验通过的整条记录（未知字段不清洗）。
  await page.getByLabel("首页工作区").click();
  await page.getByLabel("首页标题").fill("老作品 · 复刻版");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("已保存");
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("storycut.prototype.projects.v1")!),
  );
  const record = stored.find(
    (p: { id: string }) => p.id === "prj_menu_legacy_store",
  );
  // 已知字段更新生效。
  expect(record.home.title).toBe("老作品 · 复刻版");
  // 旧字段不清洗不迁移（未知字段被运行时忽略，存储层原样往返）。
  expect(record.home.mode).toBe("menu");
  expect(record.home.menu).toHaveLength(2);
  // 重载后仍能打开（校验通过、未知字段忽略）。
  await page.reload();
  await expect(page.locator(".project-name")).toHaveText("旧菜单项目");
});
