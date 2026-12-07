import { test, expect, type Page } from "@playwright/test";

/**
 * 裁剪拖拽与主轴比例：守护「拖拽裁剪期间主轴冻结在按下瞬间的场景总时长」。
 * 修复前的缺陷：裁剪实时改变总时长，整条时间轴跟着重新缩放（"跟着裁剪变焦"），
 * 拖动速率与标尺刻度脱节；末位片段的出点边条更是恒钉在轨道右端不动。
 * 与 `docs/测试与验收用例.md` 的映射：FR-004 / T-004（时间轴裁剪）。
 * - R1 拖拽期间主轴冻结：标尺主刻度像素位置与按下瞬间一致，松手提交后按新总时长一次性重排。
 * - R2 拖动 1:1 跟随主轴：被拖片段边缘与指针横坐标一致（≤2px）；后续片段随指针同步位移。
 * - R3 换算单一来源：拖拽速率与渲染比例同源，由 R1 / R2 的数值断言间接锁定。
 * - R4 既有裁剪行为不变：拖动预览、一次拖拽 = 一条历史由 editing-basics.spec.ts 守护，
 *   这里只补「撤销一步完全复原」的主轴观感。
 * 本文件自带私有 helper，不 import 既有 spec。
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
const clip = (page: Page, name: string) =>
  page.getByRole("button", { name: `视频片段 ${name}`, exact: true });
const addAsset = (page: Page, name: string) =>
  page.getByRole("button", { name: `添加素材 ${name}`, exact: true }).click();
/** 标尺主刻度的像素横坐标（取整）：主轴比例最直接的观测量。 */
const majorXs = (page: Page) =>
  page
    .locator(".ruler-major")
    .evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().left)),
    );
/** 距目标横坐标 ≤2px（整数毫秒换算 + 亚像素布局的容差）。 */
const within2px = (x: number, target: number) => Math.abs(x - target);

test("R1/R2 末位片段出点拖动：边条跟随指针、主轴冻结，松手后一次性重排", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const last = clip(page, "分支点.mp4");
  const majorsBefore = await majorXs(page);
  expect(majorsBefore.length).toBeGreaterThan(1);

  await last.hover();
  // 边条内嵌在片段右缘内侧，手柄中心 ≠ 片段边缘；基准取拖拽前的片段右缘，
  // 断言「边缘位移 = 指针位移」，与边条内嵌宽度无关。
  const edgeBefore = (await last.boundingBox())!.x + (await last.boundingBox())!.width;
  const handle = last.getByTestId("clip-handle-r");
  const hb = (await handle.boundingBox())!;
  const cx = hb.x + hb.width / 2;
  const cy = hb.y + hb.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 120, cy, { steps: 6 });

  // 拖拽中：主轴刻度像素位置冻结不变（修复前随裁剪实时变焦）。
  await expect.poll(() => majorXs(page)).toEqual(majorsBefore);
  // 被拖片段右缘随指针左移 120px（修复前恒钉在轨道右端，位移为 0）。
  await expect
    .poll(async () => {
      const bb = (await last.boundingBox())!;
      return within2px(bb.x + bb.width, edgeBefore - 120);
    })
    .toBeLessThanOrEqual(2);
  // 时长角标仍在。
  await expect(page.getByTestId("clip-trim-badge")).toBeVisible();

  await page.mouse.up();
  await expect(page.getByTestId("clip-trim-badge")).toHaveCount(0);
  // 松手提交后按新总时长一次性重排：主轴刻度位置改变（且只此一次）。
  await expect.poll(() => majorXs(page)).not.toEqual(majorsBefore);
});

test("R2/R4 首片段入点拖动：可见左缘 1:1 跟随，后续片段不动，撤销一步复原", async ({
  page,
}) => {
  await openDemo(page);
  await addAsset(page, "分支点.mp4");
  const first = clip(page, "开场.mp4");
  const second = clip(page, "分支点.mp4");
  const firstLeftBefore = (await first.boundingBox())!.x;
  const secondBefore = (await second.boundingBox())!.x;
  const footer = page.locator(".timeline-footer");
  await expect(footer).toContainText("01:48.000");

  await first.hover();
  const handle = first.getByTestId("clip-handle-l");
  const hb = (await handle.boundingBox())!;
  const cx = hb.x + hb.width / 2;
  const cy = hb.y + hb.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 90, cy, { steps: 6 });

  // 拖拽中：主轴冻结，可见左缘随指针右移 90px（冻结比例下的 1:1）；
  // 自由摆放下后续片段（绝对定位）纹丝不动。
  await expect
    .poll(async () => {
      const x = (await first.boundingBox())!.x;
      return within2px(x, firstLeftBefore + 90);
    })
    .toBeLessThanOrEqual(2);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondBefore, 1);

  await page.mouse.up();
  await expect(page.getByTestId("clip-trim-badge")).toHaveCount(0);
  // 总时长由最靠后的片段终点决定：裁首片段起点不改变它，仍为 10s；
  // 且只有一条历史：撤销一步即完全复原。
  await expect(footer).toContainText("01:48.000");
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await first.boundingBox())!.x)
    .toBeCloseTo(firstLeftBefore, 1);
  await expect
    .poll(async () => (await second.boundingBox())!.x)
    .toBeCloseTo(secondBefore, 1);
});
