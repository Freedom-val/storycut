import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
/** 新项目不再继承演示素材，需要片段的用例改为导入本地 fixture。 */
const DOOR_MP4 = path.resolve(
  process.cwd(),
  "fixtures/golden-door/assets/ast_door.mp4",
);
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
/**
 * 选中分支点的首个选择点（cho_rules 在第二场景，需先切换场景）。
 */
const choice = async (page: Page) => {
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await page
    .getByRole(
      "button",
      { name: "选择点 接下来去哪？" },
      { exact: true },
    )
    .click();
};
const fogTarget = (page: Page) =>
  page.getByLabel("第一条：雾散之前，请勿离开旅馆目标场景", { exact: true });
/**
 * 演示项目打开即复原（编辑不落盘）：需要「编辑 → 保存 → 刷新仍保持」的用例
 * 改在演示副本上执行——副本是新 id 项目，持久化行为与普通项目一致。
 */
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
/** 等待试玩推进到指定选择点（真实时钟：第一个选择点约 62s）。 */
const waitChoice = async (page: Page, prompt: string) => {
  await expect(
    page.getByRole("heading", { name: prompt, exact: true }),
  ).toBeVisible({ timeout: 90000 });
};

test("新建、空名称校验、独立项目和最近打开", async ({ page }) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await expect(page.getByText("请输入项目名称", { exact: true })).toBeVisible();
  await page.getByLabel("项目名称", { exact: true }).fill("浏览器新建验收");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await expect(page.getByText("你的故事还没有第一个镜头")).toBeVisible();
  await page
    .getByRole("button", { name: "新增场景", exact: true })
    .last()
    .click();
  // 预授权更新：新项目素材库为空（不再含演示素材），改用导入素材建立片段。
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await page.locator(".asset-row").filter({ hasText: "ast_door.mp4" }).waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "视频片段 ast_door.mp4", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "浏览器新建验收" }).click();
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue(
    "场景 1",
  );
  const records = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("storycut.prototype.projects.v1")!),
  );
  expect(records[0].id).not.toBe("prj_inn_demo");
});
test("字幕、选择、连线、保存刷新及场景同步（演示副本上验证持久化）", async ({
  page,
}) => {
  test.setTimeout(120000);
  await openDemoCopy(page);
  await page
    .getByRole(
      "button",
      {
        name:
          "字幕 这是一段占位开场字幕。",
      },
      { exact: true },
    )
    .click();
  await page
    .getByLabel("字幕文本", { exact: true })
    .fill("来自浏览器的字幕编辑");
  await page.getByLabel("字幕文本", { exact: true }).press("Tab");
  await expect(page.locator(".preview-subtitle")).toHaveText(
    "来自浏览器的字幕编辑",
  );
  await choice(page);
  await page.getByLabel("选择提示", { exact: true }).fill("先记哪一条？");
  await page.getByLabel("选择提示", { exact: true }).press("Tab");
  await fogTarget(page).selectOption("scn_hall");
  await page.getByRole("button", { name: "剧情图", exact: true }).click();
  await expect(page.getByTestId("label-bra_rules_fog")).toContainText(
    "清晨班车",
  );
  // 点分支标签选中分支（多列布局下长边路径会与别的边交叠，标签贴在源卡旁）。
  await page.getByTestId("label-bra_rules_fog").click();
  await expect(fogTarget(page)).toHaveValue("scn_hall");
  await page.getByTestId("node-scn_hall").click();
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue(
    "走廊",
  );
  await page.getByRole("button", { name: "时间轴", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "字幕 走廊尽头有光。",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await page.reload();
  // reload 后回到入口场景；提示已改为「先记哪一条？」，切到分支点再选中。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await page
    .getByRole("button", { name: "选择点 先记哪一条？", exact: true })
    .click();
  await expect(fogTarget(page)).toHaveValue("scn_hall");
  // 字幕编辑在入口场景：切回开场验证刷新后仍在。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "开场" })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "字幕 来自浏览器的字幕编辑", exact: true }),
  ).toBeVisible();
});
test("第一个选择点：等待冻结、双击防重与重启复位", async ({ page }) => {
  test.setTimeout(150000);
  await openDemo(page);
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 开场 28s 播完自动进入分支点，34s 处触发第一个选择点。
  await waitChoice(page, "接下来去哪？");
  await expect(page.getByTestId("run-time")).toHaveText("00:34.000");
  await page.waitForTimeout(30000);
  await expect(page.getByTestId("run-time")).toHaveText("00:34.000");
  // Two native click events within a single browser input sequence; the second must not replay actions.
  await page
    .getByRole("button", { name: "A 第一条：雾散之前，请勿离开旅馆", exact: true })
    .click({ clickCount: 2 });
  await expect(page.getByTestId("run-var_flag")).toHaveText("true");
  await expect(
    page.locator(".debug-event").filter({ hasText: "选择提交" }),
  ).toHaveCount(1);
  // 重新开始（三期起带 confirm 防误触）：确认后运行值复位。
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "重新开始", exact: true })
    .first()
    .click();
  await expect(page.getByTestId("run-var_flag")).toHaveText("false");
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();
  await expect(
    page.getByLabel("已记 · 第一条初值", { exact: true }),
  ).toHaveValue("false");
});
test("播放暂停恢复与第二个选择点", async ({ page }) => {
  test.setTimeout(150000);
  await openDemo(page);
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByRole("button", { name: "暂停试玩", exact: true }).click();
  const t = await page.getByTestId("run-time").innerText();
  await page.waitForTimeout(300);
  await expect(page.getByTestId("run-time")).toHaveText(t);
  await page.getByRole("button", { name: "继续试玩", exact: true }).click();
  await waitChoice(page, "接下来去哪？");
  await page
    .getByRole("button", { name: "B 往右走", exact: true })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("走廊");
  await expect(page.getByTestId("run-var_flag")).toHaveText("true");
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
});
test("变量初值编辑与引用保护", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();
  await page.getByLabel("这一夜的发现初值", { exact: true }).fill("-1");
  await page.getByLabel("这一夜的发现初值", { exact: true }).press("Tab");
  await page
    .getByRole("button", { name: "删除变量 这一夜的发现", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("不能删除");
  await page.getByRole("button", { name: "完成", exact: true }).click();
  // 条件清空与恢复：敲门夜「不应答」的条件走 Inspector 编辑（试玩置灰面
  // 由专用用例覆盖）。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "后半夜的敲门声" })
    .first()
    .click();
  await page
    .getByRole(
      "button",
      { name: "选择点 敲门声又响了一遍。你的手放在门把上。" },
      { exact: true },
    )
    .click();
  const cond = page.getByLabel("往左走条件变量", {
    exact: true,
  });
  await expect(cond).toHaveValue("var_flag");
  await cond.selectOption("");
  await expect(cond).toHaveValue("");
  await cond.selectOption("var_flag");
});
test("失联诊断定位、禁止试玩、修复与真实 JSON 下载", async ({ page }) => {
  await openDemo(page);
  await choice(page);
  await fogTarget(page).selectOption("");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.locator(".play-layout")).toHaveCount(0);
  await expect(
    page.locator(".issue-row").filter({ hasText: "BRANCH_UNCONNECTED" }),
  ).toBeVisible();
  await page
    .locator(".issue-row")
    .filter({ hasText: "BRANCH_UNCONNECTED" })
    .click();
  await expect(fogTarget(page)).toHaveValue("");
  await fogTarget(page).selectOption("scn_hall");
  await expect(page.locator(".check-success")).toBeVisible();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "导出原型 JSON" }).click();
  await expect(page.getByText(/本轮没有生成正式 Web 游戏发布包/)).toBeVisible();
  const wait = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "下载原型项目 JSON", exact: true })
    .click();
  const d = await wait;
  expect(d.suggestedFilename()).toBe("示例影游-原型项目.json");
  const json = JSON.parse(await readFile((await d.path())!, "utf8"));
  expect(json.scenes[1].choices[0].branches[0].target).toBe("scn_hall");
  expect(json.format).toBe("storycut-prototype/1");
});
test("存储写入失败明确反馈，内存编辑保留（演示副本上验证）", async ({ page }) => {
  test.setTimeout(120000);
  await page.evaluate(() => {
    Storage.prototype.setItem = function () {
      throw new DOMException("测试拒绝写入", "QuotaExceededError");
    };
  });
  await openDemoCopy(page);
  await choice(page);
  await page.getByLabel("选择提示", { exact: true }).fill("保存失败仍保留");
  await page.getByLabel("选择提示", { exact: true }).press("Tab");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".save-state")).toHaveText("保存失败");
  await expect(page.getByLabel("选择提示", { exact: true })).toHaveValue(
    "保存失败仍保留",
  );
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  const copy = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" });
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  await expect(page.locator(".save-state")).toHaveText("保存失败");
  // reload/重开后回到入口场景；提示已改为「保存失败仍保留」，切到分支点再选中。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await page
    .getByRole("button", { name: "选择点 保存失败仍保留", exact: true })
    .click();
  await expect(page.getByLabel("选择提示", { exact: true })).toHaveValue(
    "保存失败仍保留",
  );
});
for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
  [1280, 800],
])
  test(`${width}×${height} 关键操作可达且页面无横向溢出`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDemo(page);
    for (const name of ["文件", "检查", "试玩"]) {
      const box = await page
        .getByRole("button", { name, exact: true })
        .boundingBox();
      expect(box).toBeTruthy();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(height);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.getByRole("button", { name: "剧情图", exact: true }).click();
    await page.getByTestId("node-scn_hall").click();
    await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue(
      "走廊",
    );
  });
test("修改目标后试玩流向随之改变", async ({ page }) => {
  test.setTimeout(150000);
  await openDemo(page);
  await choice(page);
  await fogTarget(page).selectOption("scn_hall");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await waitChoice(page, "接下来去哪？");
  await page
    .getByRole("button", { name: "A 第一条：雾散之前，请勿离开旅馆", exact: true })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("清晨班车");
  await expect(page.getByTestId("run-var_flag")).toHaveText("true");
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
});
test("素材搜索、裁剪、音量及添加选择点产生可检查数据", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("搜索素材", { exact: true }).fill("雾夜");
  await expect(
    page.getByRole("button", { name: "添加素材 开场.mp4", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "添加素材 分支点.mp4", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("搜索素材", { exact: true }).fill("");
  await page
    .getByRole("button", { name: "视频片段 开场.mp4", exact: true })
    .click();
  await page.getByLabel("源出点（ms）", { exact: true }).fill("3000");
  await page.getByLabel("源出点（ms）", { exact: true }).press("Tab");
  await page.getByRole("button", { name: "检查", exact: true }).click();
  // 出点缩到 3s：场景时长为全轨最大终点（字幕/音频仍在其后），字幕不再被
  // 「推出场景时长」——零阻断是裁剪不跨轨牵动的直接体现。
  await expect(
    page.locator(".issue-row").filter({ hasText: "TIME_RANGE" }),
  ).toHaveCount(0);
  await page.getByLabel("源出点（ms）", { exact: true }).fill("28000");
  await page.getByLabel("源出点（ms）", { exact: true }).press("Tab");
  await page
    .getByRole("button", { name: "音频片段 acl_scn_road", exact: true })
    .click();
  await page.getByLabel("音频音量（0～1）", { exact: true }).fill("0.5");
  await page.getByLabel("音频音量（0～1）", { exact: true }).press("Tab");
  await expect(page.locator(".audio-clip")).toContainText("50%");
  await page
    .getByTestId("timeline-ruler")
    .click({ position: { x: 200, y: 12 } });
  const ms = await page.getByTestId("preview-time").innerText();
  expect(ms).not.toBe("00:00.000");
  await page.getByRole("button", { name: "添加选择点", exact: true }).click();
  await expect(page.getByLabel("选择提示", { exact: true })).toHaveValue(
    "接下来怎么做？",
  );
  await expect(page.getByLabel("选项文本", { exact: true })).toHaveCount(2);
  await expect(
    page.locator(".issue-row").filter({ hasText: "BRANCH_UNCONNECTED" }),
  ).toHaveCount(2);
});
test("变量新增、改名、兼容输入及解除引用后删除", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "打开变量面板", exact: true }).click();
  await page.getByLabel("这一夜的发现初值", { exact: true }).fill("");
  await page.getByLabel("这一夜的发现初值", { exact: true }).press("Tab");
  await expect(
    page.getByText("请输入有限数值，原值未修改", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("这一夜的发现初值", { exact: true }).fill("0");
  await page.getByLabel("这一夜的发现初值", { exact: true }).press("Tab");
  await page.getByLabel("新增变量名称", { exact: true }).fill("信任度");
  await page.getByRole("button", { name: "新增变量", exact: true }).click();
  await page.getByLabel("信任度变量名称", { exact: true }).fill("信任");
  await page.getByLabel("信任度变量名称", { exact: true }).press("Tab");
  await expect(page.getByLabel("信任初值", { exact: true })).toHaveValue("0");
  await page
    .getByRole("button", { name: "删除变量 信任", exact: true })
    .click();
  await expect(page.getByLabel("信任初值", { exact: true })).toHaveCount(0);
  await page.getByLabel("新增变量名称", { exact: true }).fill("收到信");
  await page.getByLabel("变量类型", { exact: true }).selectOption("boolean");
  await page.getByRole("button", { name: "新增变量", exact: true }).click();
  await page.getByLabel("收到信初值", { exact: true }).selectOption("true");
  await expect(page.getByLabel("收到信初值", { exact: true })).toHaveValue(
    "true",
  );
});
test("同场景双片段的预览定位与试玩读取同一个当前素材", async ({ page }) => {
  await openDemo(page);
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  await expect(page.locator(".preview-screen > .scene-art")).toHaveAttribute(
    "aria-label",
    "分支点，统一演示场景插画",
  );
  // 刮擦过 19s 拼接点：前台画面切换为木牌（S2 双片段 showcase）。
  const ruler = page.getByTestId("timeline-ruler");
  const box = await ruler.boundingBox();
  await ruler.click({ position: { x: box!.width * 0.6, y: 10 } });
  await expect(page.locator(".preview-screen > .scene-art")).toHaveAttribute(
    "aria-label",
    "提示牌，统一演示场景插画",
  );
  // 试玩永远从入口（开场）起步，读取入口场景的第一个素材。
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await expect(page.locator(".game-screen > .scene-art")).toHaveAttribute(
    "aria-label",
    "开场，统一演示场景插画",
  );
});
