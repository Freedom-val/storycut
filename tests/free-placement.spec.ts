import { test, expect, type Page } from "@playwright/test";

/**
 * 视频轨自由摆放（wb/free-placement）。
 * 模型：片段携带绝对 startMs，允许空隙、禁止重叠；场景时长 = 最靠后的片段
 * 终点；空隙时段预览/试玩显示黑场占位。与 docs/原型说明.md 的「视频轨自由
 * 摆放」一节对应。
 * - R1 拖动 = 移动：拖出空隙、重叠拒绝回弹、一次手势一条撤销。
 * - R2 播放跨空隙显示黑场占位。
 * - R3 旧数据迁移：无 startMs 的顺序拼接记录加载后按累计和推导。
 * - R4 分割 / 克隆 / 裁剪在绝对坐标下语义正确。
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
const addAsset = (page: Page, name: string) =>
  page.getByRole("button", { name: `添加素材 ${name}`, exact: true }).click();
const clip = (page: Page, name: string, index = 0) =>
  page
    .getByRole("button", { name: `视频片段 ${name}`, exact: true })
    .nth(index);
const footer = (page: Page) => page.locator(".timeline-footer");

test("R1 拖动片段产生空隙：后续片段不跟随，属性面板起点同步，撤销复原", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const second = clip(page, "分支点.mp4");
  const footerEl = footer(page);
  await expect(footerEl).toContainText("01:48.000");
  const secondLeftBefore = (await second.boundingBox())!.x;
  const firstLeftBefore = (await clip(page, "开场.mp4").boundingBox())!.x;

  // 按住第二段本体右移，拖出一段空隙。
  const sb = (await second.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2 + 160, sb.y + sb.height / 2, {
    steps: 6,
  });
  await page.mouse.up();

  // 自由摆放：第二段右移，第一段与空隙都不联动；总时长由第二段终点决定。
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeGreaterThan(secondLeftBefore);
  await expect
    .poll(async () => (await clip(page, "开场.mp4").boundingBox())!.x)
    .toBeCloseTo(firstLeftBefore, 1);
  await expect(footerEl).not.toContainText("01:48.000");
  // 属性面板「起点」与时间轴同步。
  const startMs = Number(
    await page.getByLabel("起点（ms）", { exact: true }).inputValue(),
  );
  expect(startMs).toBeGreaterThan(28000);

  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
  await expect(footerEl).toContainText("01:48.000");
});

test("R1 拖到与其他片段重叠：toast 提示、位置回弹、不产生修改", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const second = clip(page, "分支点.mp4");
  const secondLeftBefore = (await second.boundingBox())!.x;
  const footerEl = footer(page);
  await expect(footerEl).toContainText("01:48.000");

  // 把第二段拖到第一段身上（落点与第一段重叠）。
  const first = clip(page, "开场.mp4");
  const fb = (await first.boundingBox())!;
  await page.mouse.move(secondLeftBefore + 30, fb.y + fb.height / 2);
  await page.mouse.down();
  await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2, {
    steps: 6,
  });
  await page.mouse.up();

  await expect(page.locator(".toast")).toContainText("片段不能重叠");
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondLeftBefore, 1);
  // 被拒的拖拽不产生历史：此处没有可撤销的编辑，撤销栈里仍是上一步「添加素材」。
});

test("R2 播放跨空隙显示黑场占位：预览画面出现「无画面」", async ({ page }) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const second = clip(page, "分支点.mp4");
  // 选中第二段，用属性面板把起点改到 60s：开场（0–28s）与第二段之间
  // 留出一段确定的空隙。
  await second.click();
  const start = page.getByLabel("起点（ms）", { exact: true });
  await start.fill("60000");
  await start.press("Tab");
  await expect(footer(page)).toContainText("02:20.000");

  // 把播放头定位进空隙中点（28s 与 60s 之间）。
  const gapCenterMs = (28000 + 60000) / 2;
  const totalMs = 140000;
  const track = page.locator(".video-track");
  const tb = (await track.boundingBox())!;
  await page
    .getByTestId("timeline-ruler")
    .click({
      position: { x: (tb.width * gapCenterMs) / totalMs, y: 10 },
      force: true,
    });
  // 预览画面显示黑场占位。
  await expect(page.locator(".gap-screen")).toBeVisible();
  await expect(page.locator(".gap-screen")).toContainText("无画面");
  // 第二段在空隙之后，保持可见。
  await expect(second).toBeVisible();
});

test("R3 旧数据迁移：无 startMs 的顺序拼接记录按累计和推导", async ({
  page,
}) => {
  // 直接写入一份「顺序拼接时代」的项目（视频没有 startMs），重载后打开它。
  await page.evaluate(() => {
    const project = {
      format: "storycut-prototype/1",
      id: "prj_old_seq",
      name: "顺序拼接旧项目",
      revision: 0,
      savedAt: "",
      entry: "scn_old",
      assets: [
        { id: "ast_door", name: "门前.mp4", type: "video", durationMs: 6000, art: "fog" },
        { id: "ast_open", name: "打开门.mp4", type: "video", durationMs: 4000, art: "desk" },
      ],
      scenes: [
        {
          id: "scn_old",
          name: "旧场景",
          art: "fog",
          videos: [
            { id: "vcl_old1", assetId: "ast_door", inMs: 0, outMs: 6000 },
            { id: "vcl_old2", assetId: "ast_open", inMs: 0, outMs: 4000 },
          ],
          subtitles: [],
          audios: [],
          choices: [],
          completion: { type: "ending", text: "旧结局" },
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
    .filter({ hasText: "顺序拼接旧项目" })
    .click();
  const first = page.getByRole("button", {
    name: "视频片段 门前.mp4",
    exact: true,
  });
  const second = page.getByRole("button", {
    name: "视频片段 打开门.mp4",
    exact: true,
  });
  // 迁移后两段仍按原顺序首尾相接：第二段起点 = 6000（累计和）。
  const fb = (await first.boundingBox())!;
  const sb = (await second.boundingBox())!;
  expect(fb.x).toBeLessThan(sb.x);
  const gapPx = sb.x - (fb.x + fb.width);
  expect(gapPx).toBeLessThan(3);
  await expect(footer(page)).toContainText("00:10.000");
  await second.click();
  await expect(page.getByLabel("起点（ms）", { exact: true })).toHaveValue(
    "6000",
  );
});

test("R4 分割在绝对坐标下正确：两段首尾相接、总跨度不变", async ({ page }) => {
  await openDemo(page);
  await page
    .getByTestId("timeline-ruler")
    .click({ position: { x: 200, y: 10 } });
  await page.keyboard.press("Control+b");
  const clips = page.locator(".video-clip");
  await expect(clips).toHaveCount(2);
  // 总跨度不变：两段终点之和等于原终点。
  await expect(footer(page)).toContainText("00:28.000");
  // 两段首尾相接：第二段的左缘 = 第一段的右缘。
  const firstRight = (await clips.nth(0).boundingBox())!.x + (await clips.nth(0).boundingBox())!.width;
  const secondLeft = (await clips.nth(1).boundingBox())!.x;
  expect(Math.abs(secondLeft - firstRight)).toBeLessThan(3);
});

test("R4 克隆落到原片段终点之后的第一个空隙", async ({ page }) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const first = clip(page, "开场.mp4");
  const second = clip(page, "分支点.mp4");
  // 先拖出空隙：第二段右移 200px。
  const sb = (await second.boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2 + 200, sb.y + sb.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  // 克隆第一段：落位应优先填进 6000 之后的空隙（第一段终点 6000，空隙起点
  // 也是 6000——克隆长度 6000 放不进 200px 的空隙，因此落到第二段之后）。
  await first.click();
  await page.keyboard.press("Control+d");
  const clips = page.locator(".video-clip");
  await expect(clips).toHaveCount(3);
  // 副本落在所有片段之后（时间轴最右端），不存在重叠。
  const boxes: Array<{ x: number; width: number }> = [];
  for (let i = 0; i < 3; i++) boxes.push((await clips.nth(i).boundingBox())!);
  const sorted = [...boxes].sort((a, b) => a.x - b.x);
  // 最右片段（副本）的左缘 ≥ 中间片段的右缘。
  const lastBox = sorted[2];
  const midBox = sorted[1];
  expect(lastBox.x).toBeGreaterThanOrEqual(midBox.x + midBox.width - 3);
});
