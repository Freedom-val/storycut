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

/** 演示项目入口「开场」场景时长固定 28000ms。 */
const DOOR_DURATION = 28000;
/** 毫秒时间文本 "00:00.000" → 数字毫秒。 */
const parseMs = (text: string) => {
  const m = /(\d{2}):(\d{2})\.(\d{3})/.exec(text);
  if (!m) throw new Error(`无法解析时间文本：${text}`);
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};
const previewMs = async (page: Page) =>
  parseMs(await page.getByTestId("preview-time").innerText());

const playhead = (page: Page) => page.getByRole("slider", { name: "播放位置" });
const ruler = (page: Page) => page.getByTestId("timeline-ruler");

/** 用 Playwright 指针把某个元素拖到标尺内容区的横向比例位置。 */
async function dragToRatio(
  page: Page,
  from: { x: number; y: number },
  ratio: number,
) {
  const box = (await ruler(page).boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // 分步移动，命中连续的 pointermove。
  const target = box.x + box.width * ratio;
  await page.mouse.move(target, from.y, { steps: 12 });
  await page.mouse.up();
  return target;
}

test("拖播放头到轨道中点，时间文本约为一半时长，松手后保持", async ({
  page,
}) => {
  await openDemo(page);
  const head = playhead(page);
  await expect(head).toBeVisible();
  const hb = (await head.boundingBox())!;
  const rb = (await ruler(page).boundingBox())!;
  // 拖到内容区中点。
  await dragToRatio(
    page,
    { x: hb.x + hb.width / 2, y: rb.y + rb.height - 6 },
    0.5,
  );
  const ms = await previewMs(page);
  expect(Math.abs(ms - DOOR_DURATION / 2)).toBeLessThan(DOOR_DURATION * 0.06);
  // 松手后位置保持：等待若干帧后数值不变。
  await page.waitForTimeout(300);
  expect(await previewMs(page)).toBe(ms);
});

test("播放中拖拽：拖拽期间位置不被播放循环回跳，松手后继续播放", async ({
  page,
}) => {
  await openDemo(page);
  // 通过预览控制条启动播放。
  await page.getByRole("button", { name: "播放预览", exact: true }).click();
  // 确认确实在推进。
  const t0 = await previewMs(page);
  await page.waitForTimeout(250);
  expect(await previewMs(page)).toBeGreaterThan(t0);

  const head = playhead(page);
  const hb = (await head.boundingBox())!;
  const rb = (await ruler(page).boundingBox())!;
  // 拖到约 80% 处并保持按下，观察是否被播放循环回跳。
  await page.mouse.move(hb.x + hb.width / 2, rb.y + rb.height - 6);
  await page.mouse.down();
  await page.mouse.move(rb.x + rb.width * 0.8, rb.y + rb.height - 6, {
    steps: 8,
  });
  const during = await previewMs(page);
  expect(Math.abs(during - DOOR_DURATION * 0.8)).toBeLessThan(
    DOOR_DURATION * 0.08,
  );
  // 按住不放等待，位置不应被播放循环拖走。
  await page.waitForTimeout(400);
  const still = await previewMs(page);
  expect(Math.abs(still - during)).toBeLessThan(DOOR_DURATION * 0.05);

  await page.mouse.up();
  // 松手后恢复播放：时间应重新开始推进。
  const afterRelease = await previewMs(page);
  await page.waitForTimeout(350);
  const resumed = await previewMs(page);
  expect(resumed).toBeGreaterThan(afterRelease);
});

test("键盘：←/→ ±33ms(一帧)、Shift 加速 ±1000ms、Home/End 跳首尾", async ({
  page,
}) => {
  await openDemo(page);
  const head = playhead(page);
  // 先用标尺单击定位到 3000ms 附近，作为键盘起点。
  const rb = (await ruler(page).boundingBox())!;
  await ruler(page).click({ position: { x: rb.width * 0.5, y: 10 } });
  const base = await previewMs(page);
  expect(base).toBeGreaterThan(0);

  await head.focus();
  await head.press("ArrowRight");
  expect(await previewMs(page)).toBe(base + 33);
  await head.press("ArrowLeft");
  expect(await previewMs(page)).toBe(base);

  await head.press("Shift+ArrowRight");
  expect(await previewMs(page)).toBe(base + 1000);
  await head.press("Shift+ArrowLeft");
  expect(await previewMs(page)).toBe(base);

  await head.press("Home");
  expect(await previewMs(page)).toBe(0);
  await head.press("End");
  expect(await previewMs(page)).toBe(DOOR_DURATION);
});

test("标尺按住拖动连续更新定位", async ({ page }) => {
  await openDemo(page);
  const rb = (await ruler(page).boundingBox())!;
  const y = rb.y + rb.height - 6;
  await page.mouse.move(rb.x + rb.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(rb.x + rb.width * 0.4, y, { steps: 6 });
  const mid = await previewMs(page);
  expect(Math.abs(mid - DOOR_DURATION * 0.4)).toBeLessThan(
    DOOR_DURATION * 0.08,
  );
  // 继续向更右拖动，数值应随之增大（连续更新）。
  await page.mouse.move(rb.x + rb.width * 0.7, y, { steps: 6 });
  const far = await previewMs(page);
  expect(far).toBeGreaterThan(mid);
  expect(Math.abs(far - DOOR_DURATION * 0.7)).toBeLessThan(
    DOOR_DURATION * 0.08,
  );
  await page.mouse.up();
});

test("拖出右边界 clamp 到场景时长", async ({ page }) => {
  await openDemo(page);
  const head = playhead(page);
  const hb = (await head.boundingBox())!;
  const rb = (await ruler(page).boundingBox())!;
  const y = rb.y + rb.height - 6;
  await page.mouse.move(hb.x + hb.width / 2, y);
  await page.mouse.down();
  // 拖到远超右边界的位置。
  await page.mouse.move(rb.x + rb.width + 400, y, { steps: 10 });
  expect(await previewMs(page)).toBe(DOOR_DURATION);
  await page.mouse.up();
  // 左越界同理收敛到 0。
  await page.mouse.move(hb.x + hb.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(rb.x - 400, y, { steps: 10 });
  expect(await previewMs(page)).toBe(0);
  await page.mouse.up();
});

test("播放头具备 slider 语义与可聚焦", async ({ page }) => {
  await openDemo(page);
  const head = playhead(page);
  await expect(head).toHaveAttribute("role", "slider");
  await expect(head).toHaveAttribute("aria-valuemin", "0");
  await expect(head).toHaveAttribute("aria-valuemax", String(DOOR_DURATION));
  await expect(head).toHaveAttribute("aria-valuetext", "00:00.000");
  await head.focus();
  await expect(head).toBeFocused();
});
