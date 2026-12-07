import { test, expect, type Page } from "@playwright/test";
import { RgbaCanvas } from "./helpers/png";

/**
 * 首页图像映射模式端到端（feat/home-imagemap，三期 §3.2①③）：
 * - 编辑器：拖入自制底图 → 魔棒自动框选四色块 → 热区 rect 断言；手动框选、
 *   手柄调整、删除；热区 type / 条件 / 动作 → 保存刷新 roundtrip；
 * - 运行时：map 首页渲染底图与热区（几何相对图像显示区），start 走前导链，
 *   visible 隐藏 / enabled 置灰，Tab 序与 aria-label；
 * - 可设计面板：读档 / 设置皮肤的槽位 / 音量 / 开关 / 返回 / 预留部件，
 *   Esc 回首页；校验 HOME_* 与面板不完整提示（底图丢失走提示兜底）。
 */

const W = 800;
const H = 450;
/** 深底四色块测试图（坐标写死，与断言一致）。 */
function fourBlockPng(): Buffer {
  const canvas = new RgbaCanvas(W, H);
  canvas.rect(60, 60, 160, 120, [220, 40, 40, 255]);
  canvas.rect(320, 80, 140, 140, [40, 200, 60, 255]);
  canvas.rect(560, 60, 180, 100, [50, 90, 240, 255]);
  canvas.rect(200, 280, 400, 110, [230, 210, 40, 255]);
  return canvas.toPng();
}
/** 面板皮肤图：五色块（读档 back + 三槽 + 检查点）。 */
function panelSkinPng(): Buffer {
  const canvas = new RgbaCanvas(W, H);
  canvas.rect(40, 40, 150, 80, [200, 60, 60, 255]);
  canvas.rect(300, 60, 200, 60, [60, 180, 90, 255]);
  canvas.rect(300, 160, 200, 60, [60, 120, 200, 255]);
  canvas.rect(300, 260, 200, 60, [180, 120, 60, 255]);
  canvas.rect(300, 360, 200, 60, [140, 80, 180, 255]);
  return canvas.toPng();
}

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

/** 演示副本（自带图像映射首页、底图无真实文件）→ 首页工作区 → 上传真实底图。
 *  演示底图 ast_fog 只有元数据引用，上传会触发「更换底图」confirm，统一接受。 */
async function openHomeMapWithImage(page: Page, png: Buffer) {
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
  await page.getByLabel("首页工作区").click();
  // 演示副本自带首页（图像映射唯一形态，底图指向无真实文件的 ast_fog）：
  // 首页画布直接落在上传区，上传真实图片即可开始框选。
  page.on("dialog", (d) => d.accept());
  await expect(page.getByTestId("home-image-drop")).toBeVisible();
  await page
    .locator('[data-testid="home-image-drop"] input[type="file"]')
    .setInputFiles([
      { name: "home.png", mimeType: "image/png", buffer: png },
    ]);
  await expect(page.getByTestId("home-map-canvas")).toBeVisible();
  // 演示副本自带五个演示热区（迁移预配置）：上传新底图后先清场，
  // 让每个用例从零开始框选（删除工具点击框选区即删，撤销可还原）。
  await page.getByTestId("home-tool-delete").click();
  while (await page.locator(".home-hotspot-box").count()) {
    await page.locator(".home-hotspot-box").first().click();
  }
  await page.getByTestId("home-tool-select").click();
}

/** 魔棒依次点四个色块中心（画布像素坐标 → 页面坐标）。 */
async function wandBlocks(page: Page) {
  // 等底图位图解码完成（headless 下 drawImage 可能早于解码就绪）。
  await page
    .locator(".home-map-image")
    .evaluate((img) => (img as HTMLImageElement).decode());
  await page.getByTestId("home-tool-wand").click();
  const box = (await page.getByTestId("home-map-canvas").boundingBox())!;
  for (const [px, py] of [
    [140, 120],
    [390, 150],
    [650, 110],
    [400, 335],
  ]) {
    await page.mouse.click(
      box.x + (px / W) * box.width,
      box.y + (py / H) * box.height,
    );
    // 点击间留缓冲：魔棒处理是异步（IndexedDB 读取 + 解码），给 React 提交时间。
    await page.waitForTimeout(300);
  }
}

async function saveProject(page: Page) {
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("已保存");
}

test("编辑器：魔棒自动框选四色块 → 四热区 rect 与色块一致", async ({
  page,
}) => {
  await openHomeMapWithImage(page, fourBlockPng());
  await wandBlocks(page);
  await expect(page.locator(".home-hotspot-box")).toHaveCount(4);
  await saveProject(page);
  const hotspots = await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{
      name: string;
      home?: {
        hotspots?: Array<{ rect: { x: number; y: number; w: number; h: number } }>;
      };
    }>;
    return all.find((p) => p.name === "示例影游 · 副本")?.home?.hotspots ?? [];
  });
  expect(hotspots).toHaveLength(4);
  const expected = [
    { x: 58, y: 58, w: 164, h: 124 },
    { x: 318, y: 78, w: 144, h: 144 },
    { x: 558, y: 58, w: 184, h: 104 },
    { x: 198, y: 278, w: 404, h: 114 },
  ];
  hotspots.forEach((h, i) => {
    expect(Math.abs(h.rect.x - expected[i].x / W)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(h.rect.y - expected[i].y / H)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(h.rect.w - expected[i].w / W)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(h.rect.h - expected[i].h / H)).toBeLessThanOrEqual(0.02);
  });
});

test("工具栏图标化 + 悬停浮层：按钮含 svg 图标与用途提示，无原生 title 双提示", async ({
  page,
}) => {
  await openHomeMapWithImage(page, fourBlockPng());
  // 四工具按钮：各含一个 svg 图标、data-tip 用途文案、无原生 title（避免双提示）。
  for (const key of ["select", "wand", "rect", "delete"]) {
    const btn = page.getByTestId(`home-tool-${key}`);
    await expect(btn.locator("svg")).toHaveCount(1);
    await expect(btn).not.toHaveAttribute("title");
    const tip = await btn.getAttribute("data-tip");
    expect(tip).toBeTruthy();
    expect(tip!.length).toBeGreaterThan(8);
  }
  // 魔棒容差滑杆前有 Contrast 图标；更换底图按钮含图标 + tooltip。
  await page.getByTestId("home-tool-wand").click();
  await expect(page.locator(".home-tolerance-line svg")).toHaveCount(1);
  const change = page.getByTestId("home-image-change");
  await expect(change.locator("svg")).toHaveCount(1);
  await expect(change).toHaveAttribute("data-tip", /更换底图/);
  // 三画布 tab 各含图标；「首页」tab 图标为 svg（Home），文案 tooltip 就绪。
  const tabs = page.getByTestId("home-canvas-tab").locator("button");
  await expect(tabs).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    await expect(tabs.nth(i).locator("svg")).toHaveCount(1);
    await expect(tabs.nth(i)).toHaveAttribute("data-tip", /·/);
  }
  // 悬停浮层实际渲染（纯 CSS ::after 的 content 即 data-tip 文案）。
  await page.getByTestId("home-tool-rect").click();
  const rectBtn = page.getByTestId("home-tool-rect");
  await rectBtn.hover();
  const tipText = await rectBtn.evaluate((el) =>
    getComputedStyle(el, "::after").content,
  );
  expect(tipText).toContain("手动框选");
  expect(tipText).toContain("矩形");
});

test("编辑器：手动框选、手柄调整与删除；属性面板 type/条件/动作 roundtrip", async ({
  page,
}) => {
  await openHomeMapWithImage(page, fourBlockPng());
  // 手动框选：从 (60,60) 拖到 (220,180)。
  await page.getByTestId("home-tool-rect").click();
  const box = (await page.getByTestId("home-map-canvas").boundingBox())!;
  const fx = box.x + (60 / W) * box.width;
  const fy = box.y + (60 / H) * box.height;
  const tx = box.x + (220 / W) * box.width;
  const ty = box.y + (180 / H) * box.height;
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId("hotspot-panel")).toBeVisible();
  // 属性面板：类型下拉六种行为（start/continue/load/settings/credits/gallery）。
  const typeSelect = page.getByTestId("hotspot-type");
  await expect(typeSelect.locator("option")).toHaveCount(6);
  // 属性面板：类型 continue、标识、显示文字开关（关）、可见条件、一条动作。
  await page.getByTestId("hotspot-type").selectOption("continue");
  await page.getByLabel("热区标识").fill("开始按钮");
  await page.getByTestId("hotspot-show-label").uncheck();
  await page.getByLabel("可见条件变量").selectOption({ index: 1 });
  await page.getByTestId(/home-add-action-hs_/).click();
  // 切回「选择 / 调整」工具后 SE 手柄才渲染：拖向右下 20px。
  await page.getByTestId("home-tool-select").click();
  const handle = page.getByTestId("hotspot-handle-se");
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2 + 20, hb.y + hb.height / 2 + 20, {
    steps: 3,
  });
  await page.mouse.up();
  await saveProject(page);
  await page.reload();
  const hotspots = await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{
      name: string;
      home?: { hotspots?: Array<Record<string, unknown>> };
    }>;
    return all.find((p) => p.name === "示例影游 · 副本")?.home?.hotspots ?? [];
  });
  expect(hotspots).toHaveLength(1);
  expect(hotspots[0].type).toBe("continue");
  expect(hotspots[0].label).toBe("开始按钮");
  // 「显示文字」关闭已持久化（showLabel: false）。
  expect(hotspots[0].showLabel).toBe(false);
  expect(hotspots[0].visible).toBeTruthy();
  expect(hotspots[0].actions).toHaveLength(1);
  // 删除工具：刷新后 workspace 复位，重新进首页工作区；点击热区即删（撤销可还原）。
  await page.getByLabel("首页工作区").click();
  await page.getByTestId("home-tool-delete").click();
  await page.locator(".home-hotspot-box").first().click();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const after = await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{ name: string; home?: { hotspots?: unknown[] } }>;
    return all.find((p) => p.name === "示例影游 · 副本")?.home?.hotspots ?? [];
  });
  expect(after).toHaveLength(0);
});

/** 上传底图并保存后，把首页热区改写为固定 id 的注入集合（保留底图引用）。 */
async function stageRuntimeHotspots(page: Page) {
  await wandBlocks(page);
  await saveProject(page);
  await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{
      name: string;
      home?: { imageAssetId?: string; hotspots?: unknown[] };
    }>;
    const copy = all.find((p) => p.name === "示例影游 · 副本")!;
    copy.home!.hotspots = [
      {
        id: "h_start",
        type: "start",
        label: "开始游戏",
        // showLabel 关闭：热区回归纯透明（无文字）。
        showLabel: false,
        rect: { x: 0, y: 0, w: 0.2, h: 0.12 },
      },
      {
        id: "h_gallery",
        type: "gallery",
        label: "结局图鉴",
        // 缺省（不写 showLabel）= 显示文字。
        rect: { x: 0.25, y: 0, w: 0.2, h: 0.12 },
      },
      {
        id: "h_hidden",
        type: "load",
        label: "隐藏项",
        rect: { x: 0.5, y: 0, w: 0.2, h: 0.12 },
        visible: { variableId: "var_flag", op: "gte", value: 9 },
      },
      {
        id: "h_locked",
        type: "settings",
        label: "锁定的设置",
        rect: { x: 0, y: 0.2, w: 0.2, h: 0.12 },
        enabled: { variableId: "var_flag", op: "gte", value: 9 },
      },
    ];
    localStorage.setItem("storycut.prototype.projects.v1", JSON.stringify(all));
  });
  await page.reload();
  // 刷新后 workspace 复位为时间轴：重新进首页工作区查看画布。
  await page.getByLabel("首页工作区").click();
  await expect(page.getByTestId("home-map-canvas")).toBeVisible();
}

test("运行时：map 首页渲染底图与热区，几何相对图像显示区且 Tab 序正确", async ({
  page,
}) => {
  await openHomeMapWithImage(page, fourBlockPng());
  await stageRuntimeHotspots(page);
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const stage = page.locator(".home-map-stage");
  await expect(stage).toBeVisible();
  await expect(page.getByTestId("home-hotspot-h_hidden")).toHaveCount(0);
  // showLabel：缺省显示 label 文字；关闭后热区无文字。
  await expect(page.getByTestId("home-hotspot-h_gallery")).toContainText(
    "结局图鉴",
  );
  await expect(
    page.getByTestId("home-hotspot-h_start").locator(".home-hotspot-label"),
  ).toHaveCount(0);
  const stageBox = (await stage.boundingBox())!;
  const hot = page.getByTestId("home-hotspot-h_start");
  const hb = (await hot.boundingBox())!;
  expect(Math.abs(hb.x - stageBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(hb.width - stageBox.width * 0.2)).toBeLessThanOrEqual(3);
  // Tab 序 = 配置序：start → gallery（locked 已置灰被 Tab 跳过）。
  await hot.focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("home-hotspot-h_gallery")).toBeFocused();
  await expect(page.getByTestId("home-hotspot-h_locked")).toBeDisabled();
});

test("运行时：start 热区走前导链进入口；enabled 置灰不可点", async ({
  page,
}) => {
  await openHomeMapWithImage(page, fourBlockPng());
  await stageRuntimeHotspots(page);
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("home-hotspot-h_locked")).toBeDisabled();
  await page.getByTestId("home-hotspot-h_start").click();
  // start 走前导链：演示已配内容警告页（无 logo）→ 警告页 → 入口场景。
  await page.getByTestId("home-warning-continue").click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
});

test("读档 / 设置皮肤面板：部件渲染正确、Esc 回首页", async ({ page }) => {
  await openHomeMapWithImage(page, panelSkinPng());
  // 读档面板画布：切 tab → 上传皮肤 → 魔棒逐块框选 → 指派部件类型。
  await page
    .getByTestId("home-canvas-tab")
    .getByRole("button", { name: "读档面板" })
    .click();
  await page
    .locator('[data-testid="panel-image-drop"] input[type="file"]')
    .setInputFiles([
      { name: "load.png", mimeType: "image/png", buffer: panelSkinPng() },
    ]);
  await expect(page.getByTestId("home-map-canvas")).toBeVisible();
  await page.getByTestId("home-tool-wand").click();
  const skinBox = (await page.getByTestId("home-map-canvas").boundingBox())!;
  const kinds = [
    "back",
    "slot-0",
    "slot-1",
    "slot-2",
    "slot-auto",
    "reserved",
  ];
  const spots = [
    [115, 80],
    [400, 90],
    [400, 190],
    [400, 290],
    [400, 390],
    [660, 190],
  ];
  for (let i = 0; i < kinds.length; i++) {
    await page.mouse.click(
      skinBox.x + (spots[i][0] / W) * skinBox.width,
      skinBox.y + (spots[i][1] / H) * skinBox.height,
    );
    await page.getByTestId("panel-region-kind").selectOption(kinds[i]);
    await page
      .getByTestId("panel-region-panel")
      .getByRole("button", { name: "取消选择" })
      .click();
  }
  // 设置面板画布：上传皮肤 + 三个部件区（音量 / 字幕开关 / 返回）。
  await page
    .getByTestId("home-canvas-tab")
    .getByRole("button", { name: "设置面板" })
    .click();
  await page
    .locator('[data-testid="panel-image-drop"] input[type="file"]')
    .setInputFiles([
      { name: "settings.png", mimeType: "image/png", buffer: panelSkinPng() },
    ]);
  await expect(page.getByTestId("home-map-canvas")).toBeVisible();
  const kinds2 = ["volume", "toggle-subtitles", "back"];
  const spots2 = [
    [115, 80],
    [400, 90],
    [650, 110],
  ];
  for (let i = 0; i < kinds2.length; i++) {
    await page.mouse.click(
      skinBox.x + (spots2[i][0] / W) * skinBox.width,
      skinBox.y + (spots2[i][1] / H) * skinBox.height,
    );
    await page.getByTestId("panel-region-kind").selectOption(kinds2[i]);
    await page
      .getByTestId("panel-region-panel")
      .getByRole("button", { name: "取消选择" })
      .click();
  }
  await saveProject(page);
  // 注入两个热区（load / settings），保留面板皮肤与底图引用。
  await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{ name: string; home?: { hotspots?: unknown[] } }>;
    const copy = all.find((p) => p.name === "示例影游 · 副本")!;
    if (copy.home) {
      copy.home.hotspots = [
        {
          id: "h_load",
          type: "load",
          label: "读取存档",
          rect: { x: 0, y: 0.02, w: 0.16, h: 0.08 },
        },
        {
          id: "h_settings",
          type: "settings",
          label: "设置",
          rect: { x: 0.2, y: 0.02, w: 0.16, h: 0.08 },
        },
      ];
    }
    localStorage.setItem("storycut.prototype.projects.v1", JSON.stringify(all));
  });
  await page.reload();
  // 试玩：load 热区 → 读档面板（空槽 / 检查点 / 预留）→ back 回首页。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-h_load").click();
  const panel = page.getByTestId("home-panel-load");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".panel-slot").first()).toContainText("— 空 —");
  await expect(panel.locator(".panel-slot").nth(1)).toContainText("— 空 —");
  await expect(panel.locator(".panel-slot").nth(2)).toContainText("— 空 —");
  await expect(panel.locator(".panel-slot").nth(3)).toContainText("暂无检查点");
  await expect(panel.locator(".panel-reserved").first()).toContainText(
    "即将推出",
  );
  // 等皮肤位图解码完成再交互（避免元素稳定性抖动）。
  await panel
    .locator(".home-map-image")
    .evaluate((img) => (img as HTMLImageElement).decode());
  await page.waitForTimeout(200);
  // back 按钮是透明覆盖层（视觉即皮肤图色块），用 DOM click 触发。
  await panel
    .locator(".panel-region-btn")
    .first()
    .evaluate((el) => (el as HTMLButtonElement).click());
  await expect(page.getByTestId("home-screen")).toBeVisible();
  // settings 热区 → 设置面板：音量滑杆与会话态联动，字幕开关可切换，Esc 回首页。
  await page.getByTestId("home-hotspot-h_settings").click();
  const spanel = page.getByTestId("home-panel-settings");
  await expect(spanel).toBeVisible();
  await spanel.getByLabel("主音量").fill("40");
  await expect(spanel.getByLabel("主音量")).toHaveValue("40");
  // 字幕开关：label 包裹 checkbox 的双触发会让普通 click 抖动，改用 DOM click。
  await spanel
    .getByLabel("显示字幕")
    .evaluate((el) => (el as HTMLInputElement).click());
  await expect(spanel.getByLabel("显示字幕")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("home-screen")).toBeVisible();
});

test("校验：map 语义的 HOME_* 警告与底图丢失兜底", async ({ page }) => {
  await openHomeMapWithImage(page, fourBlockPng());
  // 删除全部热区（HOME_NO_START）+ 底图指向缺失素材 + 读档皮肤只有 back 区。
  await page.getByTestId("home-tool-delete").click();
  while ((await page.locator(".home-hotspot-box").count()) > 0) {
    await page.locator(".home-hotspot-box").first().click();
  }
  await page.evaluate(() => {
    const all = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1")!,
    ) as Array<{ name: string; home?: Record<string, unknown> }>;
    const copy = all.find((p) => p.name === "示例影游 · 副本")!;
    if (copy.home) {
      // 直接写入缺失素材引用与不完整读档皮肤（首页已是图像映射形态）；
      // 热区只留一个非 start 项（HOME_NO_START 仍触发，且运行时走「有热区
      // 但底图丢失」的提示兜底，而非空热态引导——两条路径各自有断言）。
      copy.home.imageAssetId = "ast_missing";
      copy.home.hotspots = [
        {
          id: "h_only_settings",
          type: "settings",
          label: "设置",
          rect: { x: 0.3, y: 0.5, w: 0.2, h: 0.1 },
        },
      ];
      copy.home.panels = {
        load: {
          imageAssetId: "ast_missing",
          regions: [
            { id: "r_back", kind: "back", rect: { x: 0, y: 0, w: 0.1, h: 0.1 } },
          ],
        },
      };
    }
    localStorage.setItem("storycut.prototype.projects.v1", JSON.stringify(all));
  });
  await page.reload();
  await page.getByRole("button", { name: "检查", exact: true }).click();
  for (const code of [
    "HOME_NO_START",
    "HOME_ASSET_MISSING",
    "HOME_PANEL_INCOMPLETE",
  ]) {
    await expect(
      page.locator(".issue-row").filter({ hasText: code }).first(),
    ).toBeVisible();
  }
  // 警告级不阻断：试玩仍能进入 map 首页外壳（底图丢失走提示兜底）。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("home-map-missing")).toBeVisible();
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page
    .locator(".issue-row")
    .filter({ hasText: "HOME_NO_START" })
    .first()
    .click();
  await expect(page.getByLabel("首页工作区")).toHaveClass(/active/);
});
