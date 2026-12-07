import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

/**
 * 编辑体验四项整合升级（任务 wb/editor-polish）：
 * R1 场景描述与自定义封面、R2 剧情图搜索、R3 试玩选项叠加、R4 变量面板增强。
 * 本文件为新增用例，不修改任何既有 spec。
 */
const ASSETS_DIR = path.resolve(
  process.cwd(),
  "fixtures/golden-door/assets",
);
const DOOR_MP4 = path.join(ASSETS_DIR, "ast_door.mp4");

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

// ---------------------------------------------------------------- R1 场景封面

test("R1 场景描述：trim 提交，重载后仍在", async ({ page }) => {
  // 演示项目打开即复原（编辑不落盘）：持久化断言改在演示副本上验证。
  await openDemoCopy(page);
  const desc = page.getByLabel("场景描述", { exact: true });
  await expect(desc).toHaveValue("");
  await desc.fill("  门外传来脚步声。  ");
  await desc.press("Tab");
  await expect(desc).toHaveValue("门外传来脚步声。");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await page.reload();
  await expect(page.getByLabel("场景描述", { exact: true })).toHaveValue(
    "门外传来脚步声。",
  );
});

test("R1 封面：无视频禁用 → 导入视频后可截取 → 节点显示封面 → 清除回落", async ({
  page,
}) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("封面验收");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page
    .getByRole("button", { name: "新增场景", exact: true })
    .last()
    .click();

  const capture = page.getByRole("button", {
    name: "从视频截取封面",
    exact: true,
  });
  const clear = page.getByRole("button", { name: "清除封面", exact: true });
  await expect(capture).toBeDisabled();
  await expect(clear).toBeDisabled();

  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await page.locator(".asset-row").filter({ hasText: "ast_door.mp4" }).waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  // addAsset 会把选中切到新片段，回到场景属性才能看到封面区。
  await page.locator(".scene-list-item").first().click();

  await expect(capture).toBeEnabled();
  await capture.click();
  await expect(page.locator(".scene-cover-preview img")).toHaveAttribute(
    "src",
    /^data:image\/jpeg;base64,/,
  );

  // 剧情图节点同步显示同一封面。
  await page.getByRole("button", { name: "剧情图", exact: true }).click();
  await expect(page.locator(".scene-node img.scene-art")).toHaveAttribute(
    "src",
    /^data:image\/jpeg;base64,/,
  );

  // 清除封面：封面区与剧情图节点都回落到内置插画。
  // 预授权更新（R1-2 语义）：新建场景默认插画已从演示门插画改为中性「本地素材」
  // 占位图（`.media-art`），此处断言随之改为回落到该占位图。
  await clear.click();
  await expect(page.locator(".scene-cover-preview img")).toHaveCount(0);
  await expect(page.locator(".scene-node img.scene-art")).toHaveCount(0);
  await expect(page.locator(".scene-cover-preview .media-art")).toHaveCount(1);
});

// ---------------------------------------------------------------- R2 剧情图搜索

const scrollPos = (page: Page) =>
  page
    .locator(".graph-scroll")
    .evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));

test("R2 搜索：子串匹配、高亮降透明、计数与空态", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "剧情图", exact: true }).click();
  const search = page.getByTestId("graph-search");

  await search.fill("走廊");
  await expect(page.getByTestId("graph-match-count")).toHaveText("1 处匹配");
  await expect(page.locator(".scene-node.search-match")).toHaveCount(1);
  await expect(page.locator(".scene-node.search-match")).toContainText(
    "走廊",
  );
  await expect(page.locator(".scene-node.search-dim")).toHaveCount(3);

  // 忽略大小写与首尾空格。
  await search.fill("  开场  ");
  await expect(page.getByTestId("graph-match-count")).toHaveText("1 处匹配");
  await expect(page.locator(".scene-node.search-match")).toHaveCount(1);

  await search.fill("不存在的场景");
  await expect(page.getByTestId("graph-match-count")).toHaveText(
    "没有匹配的场景",
  );
  await expect(page.locator(".scene-node.search-match")).toHaveCount(0);
  await expect(page.locator(".scene-node.search-dim")).toHaveCount(4);
});

test("R2 Enter 定位与 Esc 还原", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "剧情图", exact: true }).click();
  for (let i = 0; i < 8; i += 1)
    await page.getByRole("button", { name: "放大剧情图", exact: true }).click();
  const scroller = page.locator(".graph-scroll");
  const overflow = await scroller.evaluate(
    (el) => el.scrollWidth > el.clientWidth,
  );
  expect(overflow).toBe(true);

  const search = page.getByTestId("graph-search");
  const start = await scrollPos(page);
  expect(start).toEqual({ left: 0, top: 0 });

  await search.fill("结局");
  await search.press("Enter");
  const first = await scrollPos(page);
  expect(first.left + first.top).toBeGreaterThan(0);

  await search.press("Escape");
  await expect(page.getByTestId("graph-match-count")).toHaveCount(0);
  await expect(page.locator(".scene-node.search-match")).toHaveCount(0);
  await expect(page.locator(".scene-node.search-dim")).toHaveCount(0);
});


// ---------------------------------------------------------------- R3 试玩叠加

test("R3 选项按钮叠加在视频画面容器内，点击分支正常跳转场景", async ({
  page,
}) => {
  test.setTimeout(150000);
  await openDemo(page);
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });

  // DOM 父子关系：三个选项按钮都在 .game-screen（视频画面容器）之内。
  await expect(page.locator(".game-screen .game-options button")).toHaveCount(3);
  const inside = await page
    .getByRole("button", { name: "A 第一条：雾散之前，请勿离开旅馆", exact: true })
    .evaluate((el) => el.closest(".game-screen") !== null);
  expect(inside).toBe(true);
  // 画面容器仍直接承载画面节点，结构未被打包。
  await expect(page.locator(".game-screen > .scene-art")).toHaveCount(1);

  // 文案 / aria-label / 点击逻辑保持原样：既有选择器零修改可点。
  await page
    .getByRole("button", { name: "A 第一条：雾散之前，请勿离开旅馆", exact: true })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("走廊");
});

test("R3 1280 宽：选项在画面内、不溢出，提示角标不遮挡按钮", async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openDemo(page);
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });

  const screen = (await page.locator(".game-screen").boundingBox())!;
  const boxes = await page
    .locator(".game-options button")
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
  expect(boxes).toHaveLength(3);
  for (const b of boxes) {
    expect(b.x).toBeGreaterThanOrEqual(screen.x - 1);
    expect(b.x + b.w).toBeLessThanOrEqual(screen.x + screen.width + 1);
    expect(b.y).toBeGreaterThanOrEqual(screen.y - 1);
    expect(b.y + b.h).toBeLessThanOrEqual(screen.y + screen.height + 1);
  }
  // 提示角标位于按钮下方，二者不重叠。
  const badge = (await page.locator(".game-choice p").boundingBox())!;
  for (const b of boxes)
    expect(badge.y < b.y + b.h && badge.y + badge.height > b.y).toBe(false);
  // 页面无横向溢出。
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    1280,
  );
});

// ---------------------------------------------------------------- R4 变量面板

test("R4 变量新增带分组/描述 → 分组聚合与筛选 → 就地编辑", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();
  // 初始四个变量按演示分组聚合：调查 1 / 已记规则 2 / 已收之物 1。
  await expect(page.getByTestId("var-group-调查")).toContainText("1 个");
  await expect(page.getByTestId("var-group-已记规则")).toContainText("2 个");
  await expect(page.getByTestId("var-group-已收之物")).toContainText("1 个");

  await page.getByLabel("新增变量名称", { exact: true }).fill("信任度");
  await page.getByLabel("新增变量描述", { exact: true }).fill("主角对同伴的信任");
  await page.getByLabel("新增变量分组", { exact: true }).fill("对话");
  await page.getByRole("button", { name: "新增变量", exact: true }).click();

  // 分组聚合：出现「对话」桶，既有分组不受影响；描述就地展示。
  await expect(page.getByTestId("var-group-对话")).toContainText("1 个");
  await expect(page.getByLabel("信任度变量名称", { exact: true })).toHaveValue(
    "信任度",
  );
  await expect(page.getByLabel("信任度描述", { exact: true })).toHaveValue(
    "主角对同伴的信任",
  );

  // 顶部筛选输入：按描述子串过滤。
  const filter = page.getByLabel("筛选变量", { exact: true });
  await filter.fill("同伴");
  await expect(page.locator(".variable-table-row")).toHaveCount(1);
  await expect(page.getByLabel("信任度变量名称", { exact: true })).toBeVisible();
  await filter.fill("");

  // 分组 chips：只看「对话」，再回到全部。
  await page
    .locator(".var-group-chips .chip")
    .filter({ hasText: "对话" })
    .click();
  await expect(page.locator(".variable-table-row")).toHaveCount(1);
  await page
    .locator(".var-group-chips .chip")
    .filter({ hasText: "全部" })
    .click();
  await expect(page.locator(".variable-table-row")).toHaveCount(5);

  // 就地编辑分组：把「已记 · 第一条」移入「对话」。
  await page.getByLabel("已记 · 第一条分组", { exact: true }).fill("对话");
  await page.getByLabel("已记 · 第一条分组", { exact: true }).press("Tab");
  await expect(page.getByTestId("var-group-对话")).toContainText("2 个");
  await expect(page.getByTestId("var-group-已记规则")).toContainText("1 个");
  // 就地编辑描述。
  await page.getByLabel("已记 · 第一条描述", { exact: true }).fill("雾散之前，请勿离开旅馆（就地改写）");
  await page.getByLabel("已记 · 第一条描述", { exact: true }).press("Tab");
  await expect(page.getByLabel("已记 · 第一条描述", { exact: true })).toHaveValue(
    "雾散之前，请勿离开旅馆（就地改写）",
  );

  // 既有校验零回归：空名称仍被拒绝。
  await page.getByRole("button", { name: "新增变量", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("新增变量名称不能为空");
});

test("R4 运行中显示只读「当前值」列，无运行时不显示", async ({ page }) => {
  test.setTimeout(150000);
  await openDemo(page);
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();
  await expect(page.locator(".variable-table-head").first()).not.toContainText(
    "当前值",
  );
  await expect(page.getByTestId("now-var_flag")).toHaveCount(0);
  await page.getByRole("button", { name: "完成", exact: true }).click();

  // 进入试玩到选择点再退出：run 存在且未结束。
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();

  await expect(page.locator(".variable-table-head").first()).toContainText(
    "当前值",
  );
  const now = page.getByTestId("now-var_flag");
  await expect(now).toHaveText("0");
  await expect(now).toHaveJSProperty("tagName", "CODE");
  // 运行值只读且不写回项目初值。
  await expect(page.getByLabel("这一夜的发现初值", { exact: true })).toHaveValue("0");
});
