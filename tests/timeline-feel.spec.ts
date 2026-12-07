import { test, expect, type Page } from "@playwright/test";

/**
 * 时间轴拖动手感包（wb/timeline-feel）。
 * 覆盖：字幕整体拖动与两端裁剪把手、音频整体拖动与裁剪把手、
 * 磁性吸附与参考线、字幕/音频重叠拒绝、双击字幕就地编辑、
 * 音频就地音量把手（拖动 + 键盘）。
 * 对应总监任务书 R1–R5；演示场景基准：road 字幕 2000–9000 等 3 条、
 * 音频 0–28000（音量 30%）、视频 0–28000。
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

const openDemo = async (page: Page) =>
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
const subtitle = (page: Page) => page.locator(".subtitle-clip");
const audio = (page: Page) => page.locator(".audio-clip");

/** 用鼠标完成一次「按下 → 分步移动 → 松开」的拖拽。 */
const drag = async (
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // 分步移动,保证 pointermove 阈值与吸附逻辑被真实触发。
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / steps,
      from.y + ((to.y - from.y) * i) / steps,
    );
  }
  await page.mouse.up();
};

test("R1 字幕整体拖动：位置平移、时长不变，撤销一步复原", async ({
  page,
}) => {
  await openDemo(page);
  const clip = subtitle(page).first();
  const before = (await clip.boundingBox())!;
  // 向左拖 150px（越过 4px 阈值）：第一条字幕左侧有 0–2s 空隙，纯平移不触发
  // 重叠拒绝（右侧紧邻第二条字幕，向右会被弹回）。
  await drag(
    page,
    { x: before.x + before.width / 2, y: before.y + before.height / 2 },
    { x: before.x + before.width / 2 - 150, y: before.y + before.height / 2 },
  );
  const after = (await clip.boundingBox())!;
  expect(after.x).toBeLessThan(before.x - 40);
  expect(after.width).toBeCloseTo(before.width, 0);
  // 撤销一步复原。
  await page.keyboard.press("Control+z");
  const restored = (await clip.boundingBox())!;
  expect(Math.abs(restored.x - before.x)).toBeLessThan(2);
});

test("R1 字幕右缘裁剪：宽度变化且受 100ms 下限钳制", async ({ page }) => {
  await openDemo(page);
  const clip = subtitle(page).first();
  const before = (await clip.boundingBox())!;
  // 右缘向左拖 60px → 宽度收缩（第一条字幕宽约 170px，60px 在 100ms 下限之上）。
  await drag(
    page,
    { x: before.x + before.width - 3, y: before.y + before.height / 2 },
    { x: before.x + before.width - 63, y: before.y + before.height / 2 },
  );
  const after = (await clip.boundingBox())!;
  expect(after.width).toBeLessThan(before.width - 40);
  // 100ms 下限：把右缘拖到越过左缘（目标点钳进轨道内），宽度被钳在
  // ≥ 100ms 对应像素，起点保持不动。
  const trackBox2 = (await page.locator(".video-track").boundingBox())!;
  const midY = before.y + before.height / 2;
  await drag(
    page,
    { x: after.x + after.width - 3, y: midY },
    { x: Math.max(trackBox2.x + 2, after.x - 400), y: midY },
  );
  const clamped = (await clip.boundingBox())!;
  const minPx = (100 / 28000) * trackBox2.width;
  expect(clamped.width).toBeGreaterThanOrEqual(minPx - 2);
  expect(Math.abs(clamped.x - after.x)).toBeLessThan(3);
});

test("R2 音频整体拖动与右缘裁剪：位置/出点变化，撤销复原", async ({
  page,
}) => {
  await openDemo(page);
  const clip = audio(page);
  const before = (await clip.boundingBox())!;
  await drag(
    page,
    { x: before.x + before.width / 2, y: before.y + before.height / 2 },
    { x: before.x + before.width / 2 + 120, y: before.y + before.height / 2 },
  );
  const after = (await clip.boundingBox())!;
  expect(after.x).toBeGreaterThan(before.x + 80);
  await page.keyboard.press("Control+z");
  const restored = (await clip.boundingBox())!;
  expect(Math.abs(restored.x - before.x)).toBeLessThan(2);
  // 右缘向左裁 100px：宽度收缩（outMs 减小）。
  const cur = (await audio(page).boundingBox())!;
  await drag(
    page,
    { x: cur.x + cur.width - 3, y: cur.y + cur.height / 2 },
    { x: cur.x + cur.width - 103, y: cur.y + cur.height / 2 },
  );
  const trimmed = (await audio(page).boundingBox())!;
  expect(trimmed.width).toBeLessThan(cur.width - 60);
});

test("R3 磁性吸附：字幕边缘靠近选择点时刻被吸附，参考线出现", async ({
  page,
}) => {
  await openDemo(page);
  // 选择点在第二场景（分支点）：cho_rules @34000，场景 38000ms。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  const clip = subtitle(page).nth(3); // 第四条字幕（31000–37000）
  const track = page.locator(".video-track");
  const trackBox = (await track.boundingBox())!;
  // 选择点 atMs = 34000，场景 38000ms → 内容区比例 34/38。
  const choiceX = trackBox.x + (trackBox.width * 34) / 38;
  // 从第四条字幕右缘出发，把右缘拖到距选择点约 5px 处（< 8px 吸附阈值）。
  // 右缘向左收缩是合法操作（终点 ≥ 起点 + 100ms），吸附应精确落到 34000ms。
  const box = (await clip.boundingBox())!;
  const from = { x: box.x + box.width - 3, y: box.y + box.height / 2 };
  const to = { x: choiceX + 5, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y);
  await page.mouse.move(to.x, to.y);
  // 吸附中：参考线出现。
  await expect(page.getByTestId("snap-guide")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId("snap-guide")).toHaveCount(0);
  // 松手后字幕右缘精确落在选择点时刻（吸附生效），起点不动。
  const after = (await clip.boundingBox())!;
  expect(Math.abs(after.x + after.width - choiceX)).toBeLessThan(4);
  expect(Math.abs(after.x - box.x)).toBeLessThan(3);
});

test("R3 字幕/音频重叠拒绝：落点相交时 toast 且位置回弹", async ({ page }) => {
  await openDemo(page);
  // 先把播放头移到 11.2s（第一条 2000–9000 之后的空位 9000–13000），添加新字幕。
  const ruler = page.getByTestId("timeline-ruler");
  const rb = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: rb.width * 0.4, y: 5 } });
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(subtitle(page)).toHaveCount(4);
  // 把第一条字幕（2000–9000）整体拖到新字幕（≈11.2s 起）之上 → toast + 回弹。
  const first = subtitle(page).filter({ hasText: "这是一段占位开场字幕。" });
  const fb = (await first.boundingBox())!;
  const target = subtitle(page).filter({ hasText: /新/ }).first();
  const tb = (await target.boundingBox())!;
  await drag(
    page,
    { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 },
    { x: tb.x + 30, y: fb.y + fb.height / 2 },
  );
  await expect(page.locator(".toast")).toContainText("字幕不能重叠");
  const after = (await first.boundingBox())!;
  expect(Math.abs(after.x - fb.x)).toBeLessThan(3);
});

test("R4 双击字幕就地编辑：Enter 提交并持久化，空内容被拒", async ({
  page,
}) => {
  await openDemoCopy(page);
  const clip = subtitle(page).first();
  await clip.dblclick();
  const input = page.getByTestId("subtitle-inline-edit");
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("这是一段占位开场字幕。");
  // 空内容被拒：toast 且输入框仍在。
  await input.fill("   ");
  await input.press("Enter");
  await expect(page.locator(".toast")).toContainText("字幕内容不能为空");
  // 正常提交。
  await input.fill("新的台词");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(subtitle(page).filter({ hasText: "新的台词" })).toContainText(
    "新的台词",
  );
  // 显式保存（原型持久化模型：脏状态由用户保存），重载后会话恢复回编辑器。
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".save-state")).toContainText("已保存");
  await page.reload();
  await expect(subtitle(page).first()).toContainText("新的台词");
});

test("R5 音频就地音量把手：拖动按 5% 步进、键盘微调、撤销复原", async ({
  page,
}) => {
  await openDemo(page);
  await expect(audio(page)).toContainText("30%");
  const handle = page.getByTestId("audio-volume-handle");
  const hb = (await handle.boundingBox())!;
  // 向上拖 40px ≈ +15%，落到 5% 步进（30% → 45%）。
  await drag(page, { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, {
    x: hb.x + hb.width / 2,
    y: hb.y + hb.height / 2 - 40,
  });
  await expect(audio(page)).toContainText("45%");
  // 键盘 ↑ +5%。
  await handle.focus();
  await page.keyboard.press("ArrowUp");
  await expect(audio(page)).toContainText("50%");
  // 撤销两步回到 30%。
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(audio(page)).toContainText("30%");
});
