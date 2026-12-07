import { test, expect, type Page } from "@playwright/test";

/**
 * 试玩区间循环（wb/preview-range）：设入点（I）/ 出点（O），试玩在区间内
 * 自动循环，用于反复调试选择点 / 结局触发。区间是调试视图状态：不进模型、
 * 不入导出、不产生撤销，项目切换即清空。
 * 与 docs/原型说明.md 的「试玩区间循环」一节对应。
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

const openDemo = (page: Page) =>
  page.getByRole("button", { name: "打开演示项目", exact: true }).click();
/** 把播放头定位到标尺 ratio 处（单击定位）。 */
const seekRatio = async (page: Page, ratio: number) => {
  const ruler = page.getByTestId("timeline-ruler");
  const width = (await ruler.boundingBox())!.width;
  const clamped = Math.max(0, Math.min(0.995, ratio));
  await ruler.click({ position: { x: width * clamped, y: 10 } });
};
const rangeIn = (page: Page) => page.getByTestId("range-in").click();
const rangeOut = (page: Page) => page.getByTestId("range-out").click();
const rangeClear = (page: Page) => page.getByTestId("range-clear").click();
/** 播放头 Home：精确回到 0（入点 = 0；避开播放头滑块对标尺 0 点的点击拦截）。 */
const seekHome = async (page: Page) => {
  await page.getByRole("slider", { name: "播放位置" }).focus();
  await page.keyboard.press("Home");
};
/** 播放头 End：精确跳到场景时长（出点 = 时长用于结局触发用例）。 */
const seekEnd = async (page: Page) => {
  await page.getByRole("slider", { name: "播放位置" }).focus();
  await page.keyboard.press("End");
};
/** 演示已配玩家首页：走游戏流程前勾「跳过首页」直插入口场景。 */
const playtest = async (page: Page) => {
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
};
/** 调试面板的当前逻辑时刻（毫秒）。 */
const runTime = async (page: Page) =>
  Number(
    (await page.getByTestId("run-time-ms").textContent())!.replace(/[^0-9]/g, ""),
  );

test("R1 设入 / 出点后，标尺出现高亮带与两端旗标", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.2);
  await rangeIn(page);
  await expect(page.getByTestId("range-band")).toBeVisible();
  await expect(page.getByTestId("range-in-flag")).toBeVisible();
  // 此时出点默认场景时长，旗标钉在标尺右端。
  await expect(page.getByTestId("range-out-flag")).toBeVisible();
  await seekRatio(page, 0.6);
  await rangeOut(page);
  // 高亮带宽度 ≈ 40% 标尺宽（0.2 → 0.6）。
  const ruler = (await page.getByTestId("timeline-ruler").boundingBox())!;
  const band = (await page.getByTestId("range-band").boundingBox())!;
  expect(band.x - ruler.x).toBeGreaterThanOrEqual(ruler.width * 0.2 - 3);
  expect(band.x + band.width).toBeLessThanOrEqual(
    ruler.x + ruler.width * 0.6 + 3,
  );
  await expect(page.getByTestId("range-in-flag")).toBeVisible();
  await expect(page.getByTestId("range-out-flag")).toBeVisible();
});

test("R2 试玩播放到出点回绕入点：区间内循环且不越过出点", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.2);
  await rangeIn(page);
  await seekRatio(page, 0.6);
  await rangeOut(page);
  await playtest(page);

  // 采样逻辑时刻：回绕发生后不会再越过出点（0.6 × 28000 = 16800）。
  // 真实时钟推进：先等播放从 0 越过入点（0.2 × 28000 = 5600，留 1s 缓冲），
  // 再用 ≥ 区间长度（11.2s）+ 一个回绕的采样窗观察完整循环。
  await page.waitForTimeout(6600);
  const samples: number[] = [];
  for (let i = 0; i < 26; i++) {
    samples.push(await runTime(page));
    await page.waitForTimeout(500);
  }
  // 整段采样里必然出现过接近出点的值，回绕后出现过小于入点 + 700 的值；
  // 任何采样都不得 ≥ 出点。
  expect(Math.max(...samples)).toBeLessThan(16800);
  expect(Math.max(...samples)).toBeGreaterThan(15000);
  expect(Math.min(...samples)).toBeLessThan(6300);
  // 状态始终是播放中（区间内没有选择点 / 结局）：时间采样持续循环即证明。
});

test("R3 区间内选择点每圈重新武装：自环分支反复触发", async ({ page }) => {
  // 构造自环调试项目：选择点 3000ms，A 分支「原地重走」跳回本场景——
  // 进入本场景会重置 consumed，选择点每一圈都重新武装（配合区间循环调试）。
  await page.evaluate(() => {
    const project = {
      format: "storycut-prototype/1",
      id: "prj_loop_dbg",
      name: "自环调试",
      revision: 0,
      savedAt: "",
      entry: "scn_loop",
      assets: [
        { id: "ast_door", name: "门前.mp4", type: "video", durationMs: 6000, art: "fog" },
      ],
      scenes: [
        {
          id: "scn_loop",
          name: "循环调试",
          art: "fog",
          videos: [
            { id: "vcl_loop", assetId: "ast_door", startMs: 0, inMs: 0, outMs: 6000 },
          ],
          subtitles: [],
          audios: [],
          choices: [
            {
              id: "cho_loop",
              atMs: 3000,
              prompt: "怎么走？",
              branches: [
                { id: "bra_again", text: "原地重走", target: "scn_loop", condition: null, actions: [] },
                { id: "bra_done", text: "收尾", target: "scn_end", condition: null, actions: [] },
              ],
            },
          ],
          completion: { type: "ending", text: "调试结束" },
        },
        {
          id: "scn_end",
          name: "收尾",
          art: "fog",
          videos: [
            { id: "vcl_end", assetId: "ast_door", startMs: 0, inMs: 0, outMs: 2000 },
          ],
          subtitles: [],
          audios: [],
          choices: [],
          completion: { type: "ending", text: "完成" },
        },
      ],
      variables: [],
    };
    localStorage.setItem(
      "storycut.prototype.projects.v1",
      JSON.stringify([project]),
    );
  });
  await page.reload();
  await page
    .locator(".project-card")
    .filter({ hasText: "自环调试" })
    .click();

  // 设区间 [0, 6000]（全片，含选择点）。
  await seekHome(page);
  await rangeIn(page);
  await seekEnd(page);
  await rangeOut(page);
  await playtest(page);

  // 第一圈：选择点 3000ms 触发。
  const choice = page.locator(".game-choice");
  await expect(choice).toBeVisible();
  // 选「原地重走」→ 回到本场景开头，consumed 重置。
  await choice.getByRole("button", { name: /原地重走/ }).click();
  // 第二圈：选择点再次触发（无需从头播放）。
  await expect(choice).toBeVisible({ timeout: 15000 });
  // 调试面板显示当前区间。
  await expect(page.getByTestId("run-range")).toContainText(
    "循环 00:00.000 – 00:06.000",
  );
});
test("R4 结局在区间内照常触发并进入结局态（不循环）", async ({ page }) => {
  test.setTimeout(240000);
  await openDemo(page);
  // 切到「结局」结局场景（时长 18000，区间可全覆）。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "结局" })
    .click();
  await seekHome(page);
  await rangeIn(page);
  await seekEnd(page);
  await rangeOut(page);
  await playtest(page);

  // 试玩从入口出发沿速死线抵达该结局场景（真实时钟约 100s，途中两个选择点）；
  // 区间 [0, 18000] 与该场景时长重合，播放到终点照常进入结局态（不回绕）。
  await expect(
    page.getByRole("heading", { name: "接下来去哪？", exact: true }),
  ).toBeVisible({ timeout: 90000 });
  await page.getByRole("button", { name: "C 往左走。先去房间", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  await expect(page.getByTestId("ending-title")).toContainText(
    "通用结局 · 感谢试用本编辑器。",
    { timeout: 60000 },
  );
  await expect(page.getByText("已到达结局")).toBeVisible();
  await expect(page.locator(".game-choice")).toHaveCount(0);
});

test("R5 清除区间恢复全片：播放不再回绕", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.2);
  await rangeIn(page);
  await seekRatio(page, 0.5);
  await rangeOut(page);
  await rangeClear(page);
  await expect(page.getByTestId("range-band")).toHaveCount(0);
  await expect(page.getByTestId("range-clear")).toBeDisabled();

  await playtest(page);
  // 无区间：播放越过原出点继续推进（朝选择点 5000 前进，不回绕）。
  await expect
    .poll(() => runTime(page), { timeout: 8000 })
    .toBeGreaterThan(4200);
});

test("R6 I / O 设点与越界 toast", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.6);
  await page.keyboard.press("o");
  // 出点先设：区间 = [0, 0.6 × 6000]。
  await expect(page.getByTestId("range-band")).toBeVisible();
  // 入点设在出点之后：toast 拒绝。
  await seekRatio(page, 0.8);
  await page.keyboard.press("i");
  await expect(page.locator(".toast")).toContainText("出点需大于入点");
  // 把播放头移到出点之前再设入点：合法。
  await seekRatio(page, 0.3);
  await page.keyboard.press("i");
  await expect(page.locator(".toast")).not.toContainText("出点需大于入点");
  const band = (await page.getByTestId("range-band").boundingBox())!;
  const ruler = (await page.getByTestId("timeline-ruler").boundingBox())!;
  expect(band.x - ruler.x).toBeGreaterThanOrEqual(ruler.width * 0.3 - 3);
});

test("R7 区间随重载清空（视图态不持久化）", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.2);
  await rangeIn(page);
  await expect(page.getByTestId("range-band")).toBeVisible();
  await page.reload();
  // 当前项目经 sessionStorage 恢复，直接回到编辑器；区间不随之恢复。
  await expect(page.getByTestId("range-band")).toHaveCount(0);
  await expect(page.getByTestId("range-clear")).toBeDisabled();
});

test("R8 刮擦到区间外照常自由查看（不强制回区间）", async ({ page }) => {
  await openDemo(page);
  await seekRatio(page, 0.2);
  await rangeIn(page);
  await seekRatio(page, 0.6);
  await rangeOut(page);
  await expect(page.getByTestId("range-band")).toBeVisible();
  // 刮擦到 90%（超出点之外）：预览照常显示该时刻。
  await seekRatio(page, 0.9);
  await expect(footer(page)).toContainText("00:25.200");
  // 高亮带不受影响。
  await expect(page.getByTestId("range-band")).toBeVisible();
});

/** 底部时间文本（预览播放头时刻）。 */
function footer(page: Page) {
  return page.locator(".timeline-footer");
}
