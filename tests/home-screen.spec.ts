import { test, expect, type Page } from "@playwright/test";
import type { Project } from "../src/model";
import { loadProjects, persistProjects } from "../src/storage";

/**
 * 影游首页板块（图像映射唯一形态）：
 * - 模型：Project.home 可选（HomeConfig / HomeHotspot，showLabel 缺省开），
 *   存储形状校验按新形态（旧菜单字段 = 未知字段忽略）；
 * - 玩家外壳：试玩直接进入首页本体（标题区 / 底图 + 热区 / 背景音乐），热区
 *   门控与动作复用 Condition / Action，「开始游戏」触发前导链（logo 页 2s
 *   防误触 → 内容警告页首次不可跳之后可跳）→ 入口场景；设置与制作名单次级页；
 * - 编辑器侧：首页工作区（映射画布 + 标题区表单 + 背景音乐挂载 + 检查点开关 +
 *   图鉴登记摘要条；菜单编辑块与实时预览小窗已随菜单模式移除）、「跳过首页」
 *   调试开关、三条警告级校验。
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

const AMBIENCE_WAV = "fixtures/golden-door/assets/ast_ambience.wav";

/** 带影游首页的测试项目：底图走插画回退（ast_main 带插画键、无真实文件）。 */
const homeProject = (id: string): Project => ({
  format: "storycut-prototype/1",
  id,
  name: "影游首页测试",
  revision: 0,
  savedAt: "2026-10-26T00:00:00.000Z",
  entry: "scn_a",
  assets: [
    // 带插画键的视频素材：mediaUrl 无真实文件，首页底图走 SceneArt 插画回退。
    { id: "ast_main", name: "主视频.mp4", type: "video", durationMs: 60000, art: "hall" },
  ],
  variables: [{ id: "var_gate", name: "门禁", type: "number", initial: 0 }],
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
    title: "测试影游",
    subtitle: "悬疑互动",
    author: "tester",
    logoText: "TESTER STUDIO",
    warning: "本作包含惊悚与闪动画面",
    imageAssetId: "ast_main",
    hotspots: [
      {
        id: "m_start",
        type: "start",
        label: "开始游戏",
        showLabel: true,
        rect: { x: 0.05, y: 0.58, w: 0.26, h: 0.12 },
        actions: [
          { id: "act_gate", variableId: "var_gate", op: "set", value: 1 },
        ],
      },
      {
        id: "m_settings",
        type: "settings",
        label: "设置",
        rect: { x: 0.37, y: 0.58, w: 0.26, h: 0.12 },
      },
      {
        id: "m_credits",
        type: "credits",
        label: "制作名单",
        rect: { x: 0.69, y: 0.58, w: 0.26, h: 0.12 },
      },
      {
        id: "m_hidden",
        type: "start",
        label: "隐藏项",
        visible: { variableId: "var_gate", op: "gte", value: 1 },
        rect: { x: 0.05, y: 0.76, w: 0.26, h: 0.12 },
      },
      {
        id: "m_locked",
        type: "settings",
        label: "锁定的设置",
        enabled: { variableId: "var_gate", op: "gte", value: 1 },
        rect: { x: 0.37, y: 0.76, w: 0.26, h: 0.12 },
      },
    ],
  },
});

/** 注入项目并直接进入其编辑器（boot 恢复活跃项目）。 */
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

/** 从首页开始游戏走完整前导链，断言已到达入口场景（调试面板场景名）。 */
async function startGameThroughIntro(page: Page) {
  await page.getByTestId("home-hotspot-m_start").click();
  await page.getByTestId("home-logo-continue").click();
  await page.getByTestId("home-warning-continue").click();
  await expect(page.getByTestId("run-scene")).toHaveText("第一幕");
}

test("存储往返：带 home 的记录原样回读；热区形状非法整条拒绝", () => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
  const withHome = homeProject("prj_home_unit");
  persistProjects([withHome]);
  const loaded = loadProjects();
  expect(loaded.error).toBe("");
  expect(loaded.projects.find((p) => p.id === "prj_home_unit")?.home).toEqual(
    withHome.home,
  );
  // 无 home 的记录不受影响（演示原稿照常注入，无首页 = 现状行为）。
  expect(loaded.projects.some((p) => p.id === "prj_inn_demo")).toBe(true);
  // home 热区形状非法（rect 越界）→ 整条拒绝并回退内置，不炸全局。
  // （旧菜单模式的 layout / menu 已成为未知字段，不再参与校验。）
  const bad = {
    ...withHome,
    id: "prj_home_bad",
    home: {
      ...withHome.home!,
      hotspots: [
        {
          id: "hs_bad",
          type: "start",
          label: "越界热区",
          rect: { x: 0, y: 0, w: 2, h: 1 },
        },
      ],
    },
  };
  persistProjects([bad as unknown as Project]);
  const broken = loadProjects();
  expect(broken.error).toContain("格式无效");
  expect(broken.projects.some((p) => p.id === "prj_home_bad")).toBe(false);
});

test("未配置 home 的项目试玩直插入口场景（现状零回归）", async ({ page }) => {
  // 演示本尊已配玩家首页；「无 home 直插」的语义改在停用首页后的副本上验证。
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
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  await page.getByLabel("首页工作区").click();
  await page.getByTestId("home-disable").click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("game-subtitle")).toBeVisible();
  await expect(page.getByTestId("home-screen")).toHaveCount(0);
  await expect(page.getByTestId("home-logo")).toHaveCount(0);
  await expect(page.getByTestId("home-warning")).toHaveCount(0);
});

test("首页直进：标题区渲染、门控热区（隐藏不渲染 / 锁定置灰）、开始游戏走前导链", async ({
  page,
}) => {
  await openInjected(page, homeProject("prj_home_flow"));
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 试玩直接进入首页本体（logo / 警告不在此时出现）；底图走插画回退。
  const screen = page.getByTestId("home-screen");
  await expect(screen).toHaveClass(/mode-map/);
  await expect(screen).toContainText("测试影游");
  await expect(screen).toContainText("悬疑互动");
  await expect(screen).toContainText("© tester");
  await expect(page.getByTestId("home-map-art").locator("svg")).toBeVisible();
  await expect(page.getByTestId("home-logo")).toHaveCount(0);
  await expect(page.getByTestId("home-warning")).toHaveCount(0);
  // 门控：visible 不满足 → 不渲染；enabled 不满足 → 置灰（说明进原生提示）。
  await expect(page.getByTestId("home-hotspot-m_hidden")).toHaveCount(0);
  const locked = page.getByTestId("home-hotspot-m_locked");
  await expect(locked).toBeDisabled();
  await expect(locked).toHaveAttribute("title", /条件未满足/);
  // showLabel 缺省开：热区内渲染 label 文字（半透明底条）。
  await expect(page.getByTestId("home-hotspot-m_start")).toContainText(
    "开始游戏",
  );
  // 调试面板：等待首页操作 + 「首页:点击」事件流。
  await expect(page.getByTestId("home-waiting")).toHaveText("等待首页操作");
  await page.getByTestId("home-hotspot-m_settings").click();
  await expect(page.locator(".event-heading")).toContainText("1 个事件");
  await expect(page.locator(".debug-event").first()).toContainText("设置");
  await page.getByTestId("home-settings-back").click();
  // 开始游戏 → 前导链：logo 页（2s 防误触）→ 警告页 → 入口场景（动作生效）。
  await page.getByTestId("home-hotspot-m_start").click();
  await expect(page.getByTestId("home-logo")).toContainText("TESTER STUDIO");
  await expect(page.getByTestId("home-logo-continue")).toBeDisabled();
  await expect(page.getByTestId("home-logo-continue")).toBeEnabled({
    timeout: 4000,
  });
  await page.getByTestId("home-logo-continue").click();
  const warning = page.getByTestId("home-warning");
  await expect(warning).toContainText("惊悚");
  await expect(page.getByTestId("home-warning-skip")).toHaveCount(0);
  await page.getByTestId("home-warning-continue").click();
  await expect(page.getByTestId("run-scene")).toHaveText("第一幕");
  // 热区动作的变量画布覆盖运行初值。
  await expect(page.getByTestId("run-var_gate")).toHaveText("1");
});

test("警告页跳过规则：二周目出现「跳过」直达游戏，标记跨会话持久", async ({
  page,
}) => {
  await openInjected(page, homeProject("prj_home_skip"));
  // 一周目：警告页只有「继续」；确认后退出回编辑器。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await startGameThroughIntro(page);
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  // 二周目（同会话）：警告页出现「跳过」，点击直达游戏。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_start").click();
  await page.getByTestId("home-logo-continue").click();
  await page.getByTestId("home-warning-skip").click();
  await expect(page.getByTestId("run-scene")).toHaveText("第一幕");
  await expect(page.getByTestId("home-warning")).toHaveCount(0);
  // 跨会话持久：刷新后标记仍在，「跳过」依旧出现。
  await page.reload();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_start").click();
  await page.getByTestId("home-logo-continue").click();
  await expect(page.getByTestId("home-warning-skip")).toBeVisible();
});

test("设置浮层：主音量滑杆、字幕开关与无障碍占位；制作名单可关闭", async ({
  page,
}) => {
  await openInjected(page, homeProject("prj_home_settings"));
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_settings").click();
  const panel = page.getByTestId("home-settings");
  await expect(panel).toBeVisible();
  // 主音量滑杆（会话态）。
  const volume = panel.getByLabel("主音量");
  await volume.fill("40");
  await expect(volume).toHaveValue("40");
  // 字幕开关（会话态轨头标记）。
  await page.getByTestId("home-setting-subtitles").click();
  await expect(page.getByTestId("home-setting-subtitles")).not.toBeChecked();
  // 无障碍占位行。
  await expect(panel).toContainText("倒计时开关将在 D-009 落地后提供");
  // 关闭返回首页。
  await page.getByTestId("home-settings-back").click();
  await expect(page.getByTestId("home-screen")).toBeVisible();
  // 制作名单：作品 / 署名 / 引擎署名行，可关闭。
  await page.getByTestId("home-hotspot-m_credits").click();
  const credits = page.getByTestId("home-credits");
  await expect(credits).toContainText("测试影游");
  await expect(credits).toContainText("tester");
  await expect(credits).toContainText("使用 StoryCut 本地编排器制作");
  await page.getByTestId("home-credits-back").click();
  await expect(page.getByTestId("home-screen")).toBeVisible();
});

test("背景音乐：挂载后循环播放，进场景即停；主视觉概念已随菜单模式移除", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  // 音乐只引用素材库条目（无需添加到场景）；音频素材在「音频」tab 下。
  await page.getByLabel("导入素材文件").setInputFiles([AMBIENCE_WAV]);
  await page.getByRole("button", { name: "音频", exact: true }).click();
  await page
    .getByRole("button", { name: "添加素材 ast_ambience.wav", exact: true })
    .waitFor();
  await page.getByLabel("首页工作区").click();
  await page
    .getByLabel("背景音乐素材")
    .selectOption({ label: "ast_ambience.wav" });
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 主视觉（home-visual）已随菜单模式删除：任何情况下都不再渲染。
  await expect(page.getByTestId("home-visual")).toHaveCount(0);
  // 底图 = ast_fog 插画回退铺底；热区文字随 showLabel 渲染。
  await expect(page.getByTestId("home-map-art").locator("svg")).toBeVisible();
  const music = page.getByTestId("home-music");
  await expect(music).toHaveCount(1);
  await expect(music).toHaveJSProperty("loop", true);
  // 「开始游戏」→ 内容警告页（演示已配）→ 继续进场景；音乐随首页卸载即停。
  await page.getByTestId("home-hotspot-hs_demo_start").click();
  await page.getByTestId("home-warning-continue").click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await expect(page.getByTestId("home-music")).toHaveCount(0);
});

test("编辑器首页工作区：副本继承演示首页、标题表单生效并持久化、无菜单编辑块", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  // 持久化断言须在副本上（演示本尊 ephemeral 不落盘）。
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
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  await page.getByLabel("首页工作区").click();
  // 副本整项目克隆：继承演示首页（标题 + 五热区）；进工作区直接是映射画布。
  await expect(page.getByTestId("home-editor")).toBeVisible();
  await expect(page.getByLabel("首页标题")).toHaveValue("示例影游");
  await expect(page.getByTestId("home-canvas-tab")).toBeVisible();
  // 菜单模式遗物全部消失：模式分段控件 / 实时预览小窗 / 布局预设 / 主视觉。
  await expect(page.getByTestId("home-mode")).toHaveCount(0);
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  await expect(page.getByLabel("布局预设")).toHaveCount(0);
  await expect(page.getByLabel("主视觉素材")).toHaveCount(0);
  // 标题表单生效并持久化（副本记录中的 home 与表单一致）。
  await page.getByLabel("首页标题").fill("示例影游版");
  await page.getByLabel("首页副标题").fill("规则怪谈互动");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const saved = await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{
      name: string;
      home?: {
        title?: string;
        hotspots?: Array<{ type: string }>;
      };
    }>;
    return all.find((p) => p.name === "示例影游 · 副本")?.home;
  });
  expect(saved?.title).toBe("示例影游版");
  // 继承演示五热区：开始/继续/读取存档/结局图鉴/设置。
  expect(saved?.hotspots?.map((h) => h.type)).toEqual([
    "start",
    "continue",
    "load",
    "gallery",
    "settings",
  ]);
  // 试玩生效：首页本体标题 + 五热区（含文字）。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const screen = page.getByTestId("home-screen");
  await expect(screen).toContainText("示例影游版");
  await expect(screen.getByTestId("home-hotspot-hs_demo_start")).toContainText(
    "开始游戏",
  );
  await expect(screen.locator(".home-hotspot")).toHaveCount(5);
});

test("「首页设计」磁贴：新建项目直落首页工作区（引导 + 启用）", async ({
  page,
}) => {
  await page.goto("/");
  // 磁贴现为功能入口：有项目时先弹选择弹窗，走「新建项目并进入」。
  await page.getByTestId("feature-tile-home").click();
  await expect(page.getByTestId("tile-entry-dialog")).toBeVisible();
  await page.getByTestId("tile-entry-create").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill("首页设计新作");
  await dialog.getByRole("button", { name: "创建项目", exact: true }).click();
  // 落首页工作区：未配置引导 + 启用按钮（应用首页不可见）。
  await expect(page.getByTestId("home-editor")).toBeVisible();
  await expect(page.getByTestId("home-enable")).toBeVisible();
  await expect(page.getByTestId("home-create")).toHaveCount(0);
});

test("「跳过首页」调试开关：勾选后试玩直插入口场景", async ({ page }) => {
  await openInjected(page, homeProject("prj_home_skipflag"));
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("第一幕");
  await expect(page.getByTestId("home-screen")).toHaveCount(0);
  await expect(page.getByTestId("home-logo")).toHaveCount(0);
});

test("剧情图根节点：配置后出现在入口前一列并可跳首页工作区", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  // 停用首页（演示现自带配置）：剧情图无首页根节点。
  await page.getByLabel("首页工作区").click();
  await page.getByTestId("home-disable").click();
  await page.getByLabel("剧情图工作区").click();
  await expect(page.getByTestId("graph-home-node")).toHaveCount(0);
  // 重新启用后出现；点击跳「首页」工作区。
  await page.getByLabel("首页工作区").click();
  await page.getByTestId("home-enable").click();
  await page.getByLabel("剧情图工作区").click();
  await expect(page.getByTestId("graph-home-node")).toBeVisible();
  await page.getByTestId("graph-home-node").click();
  await expect(page.getByLabel("首页工作区")).toHaveClass(/active/);
  await expect(page.getByTestId("home-editor")).toBeVisible();
});

test("三条校验均为警告级并可定位到首页工作区", async ({ page }) => {
  // 注入：缺 start 热区 + 条件引用不存在变量 + 底图素材缺失。
  const broken = homeProject("prj_home_broken");
  broken.home = {
    title: "坏首页",
    imageAssetId: "ast_missing",
    hotspots: [
      {
        id: "hs_settings",
        type: "settings",
        label: "设置",
        enabled: { variableId: "var_missing", op: "gte", value: 1 },
        rect: { x: 0.3, y: 0.5, w: 0.3, h: 0.12 },
      },
    ],
  };
  await openInjected(page, broken);
  await page.getByRole("button", { name: "检查", exact: true }).click();
  await expect(
    page.locator(".issue-row").filter({ hasText: "HOME_NO_START" }),
  ).toHaveCount(1);
  await expect(
    page.locator(".issue-row").filter({ hasText: "HOME_CONDITION" }),
  ).toHaveCount(1);
  await expect(
    page.locator(".issue-row").filter({ hasText: "HOME_ASSET_MISSING" }),
  ).toHaveCount(1);
  // 警告级不阻断：试玩仍能进入首页外壳。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("home-screen")).toBeVisible();
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  // 定位：整行点击（issue-row 即定位按钮）跳「首页」工作区。
  await page
    .locator(".issue-row")
    .filter({ hasText: "HOME_NO_START" })
    .click();
  await expect(page.getByLabel("首页工作区")).toHaveClass(/active/);
  await expect(page.getByTestId("home-editor")).toBeVisible();
});

test("continue 热区无存档渲染为置灰（数据可用性独立于门控）", async ({
  page,
}) => {
  // 渲染层：注入含 continue 热区的 home——本项目无存档时置灰不可点。
  const withContinue = homeProject("prj_home_placeholder");
  withContinue.home!.hotspots!.push({
    id: "m_continue",
    type: "continue",
    label: "继续游戏",
    rect: { x: 0.69, y: 0.76, w: 0.26, h: 0.12 },
  });
  await openInjected(page, withContinue);
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("home-screen")).toBeVisible();
  const continueHot = page.getByTestId("home-hotspot-m_continue");
  await expect(continueHot).toHaveCount(1);
  await expect(continueHot).toBeDisabled();
  await expect(continueHot).toHaveAttribute("title", /暂无存档/);
  // 六类型下拉的编辑器侧断言在 home-imagemap.spec（属性面板需真实底图才出现）。
});
