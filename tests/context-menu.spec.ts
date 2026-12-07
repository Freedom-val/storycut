import { test, expect, type Page } from "@playwright/test";
/**
 * 右键菜单（ContextMenu）验收：时间轴视频片段与素材库缩略图两处入口。
 * 与 browser.spec.ts 相同，逐用例监测未处理的页面运行错误。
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
const clip = (page: Page, name: string) =>
  page.getByRole("button", { name: `视频片段 ${name}`, exact: true });
/** 把 00:06.000 之类的毫秒时间文本解析成整数毫秒。 */
const msOf = (text: string) => {
  const m = /^(\d+):(\d+)\.(\d+)$/.exec(text.trim())!;
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};

test("右键视频片段弹出菜单；Esc 与点击菜单外都能关闭；左键仍是选中", async ({
  page,
}) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  await target.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  await expect(menu).toBeVisible();
  // 剪贴板任务后菜单扩展为 10 项：粘贴到播放头 + 原四项 + 复制 / 剪切 +
  // 复制属性 / 粘贴属性（禁用预留）+ 波纹删除。
  // 停用片段(track-switches)插入后:粘贴 + 停用 + 原四项 + 复制 / 剪切 +
  // 复制属性 / 粘贴属性(禁用预留)+ 波纹删除 = 11 项。
  // 分离音频(audio-detach)插入后：演示素材上禁用预留，共 12 项。
  await expect(menu.getByRole("menuitem")).toHaveCount(12);
  for (const label of [
    "从此处播放",
    "裁剪入点到播放头",
    "裁剪出点到播放头",
    "分离音频",
    "删除片段",
  ])
    await expect(
      menu.getByRole("menuitem", { name: label, exact: true }),
    ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  // 再次打开后用「点击菜单外」关闭。
  await target.click({ button: "right" });
  await expect(menu).toBeVisible();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(menu).toHaveCount(0);

  // 左键行为零回归：单击仍然是选中。
  await target.click();
  await expect(target).toHaveClass(/selected/);
});

test("从此处播放：定位到片段时间轴起点并恢复播放", async ({ page }) => {
  await openDemo(page);
  await page.getByRole("button", { name: "添加素材 分支点.mp4", exact: true }).click();
  const footer = page.locator(".timeline-footer");
  await expect(footer).toContainText("00:00.000");

  // 第二段素材起点 = 第一段时长 6000ms。
  await clip(page, "分支点.mp4").click({ button: "right" });
  await page.getByRole("menuitem", { name: "从此处播放", exact: true }).click();

  // 播放已恢复；立即暂停后读取定位结果，避免断言与播放推进竞态。
  await page.getByRole("button", { name: "暂停预览", exact: true }).click();
  expect(msOf(await page.getByTestId("preview-time").innerText())).toBeGreaterThanOrEqual(
    6000,
  );
  await expect(footer).not.toContainText("00:00.000");
});

test("播放头位于片段中点时裁剪出点，片段宽度变短且属性同步", async ({
  page,
}) => {
  await openDemo(page);
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click();
  // 总时长 28s + 80s = 108s，定位到第一段（0–28000ms）中点附近 14000ms。
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.13, y: 10 } });
  expect(msOf(await page.getByTestId("preview-time").innerText())).toBeGreaterThan(
    2000,
  );

  const target = clip(page, "开场.mp4");
  const before = (await target.boundingBox())!.width;
  // 播放头此刻正停在片段中点（且命中区比视觉线更宽），从片段左上角打开菜单避开它。
  await target.click({ button: "right", position: { x: 18, y: 10 } });
  await page
    .getByRole("menuitem", { name: "裁剪出点到播放头", exact: true })
    .click();

  const after = (await target.boundingBox())!.width;
  expect(after).toBeLessThan(before);
  // 操作后选中该片段，属性面板出点随裁剪同步。
  await expect(target).toHaveClass(/selected/);
  const outMs = Number(
    await page.getByLabel("源出点（ms）", { exact: true }).inputValue(),
  );
  expect(outMs).toBeGreaterThan(2000);
  expect(outMs).toBeLessThan(28000);
});

test("播放头不在片段范围内时，裁剪项禁用并给出说明", async ({ page }) => {
  await openDemo(page);
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click();
  // 播放头在 0ms：位于第一段内，落在第二段（6000–10000ms）范围外。
  await clip(page, "分支点.mp4").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  const cropIn = menu.getByRole("menuitem", {
    name: "裁剪入点到播放头",
    exact: true,
  });
  const cropOut = menu.getByRole("menuitem", {
    name: "裁剪出点到播放头",
    exact: true,
  });
  await expect(cropIn).toHaveAttribute("aria-disabled", "true");
  await expect(cropOut).toHaveAttribute("aria-disabled", "true");
  await expect(cropIn).toHaveAttribute("title", "播放头不在该片段范围内");
  // 禁用项可聚焦，但执行无效且菜单不关闭。
  await cropIn.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "从此处播放", exact: true }),
  ).not.toHaveAttribute("aria-disabled", "true");
});

test("删除片段：confirm 确认后片段消失", async ({ page }) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  await expect(target).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await target.click({ button: "right" });
  await page.getByRole("menuitem", { name: "删除片段", exact: true }).click();
  await expect(target).toHaveCount(0);
});

test("键盘操作：焦点入菜单、↑/↓/Home/End 移动、Enter 执行、焦点归还", async ({
  page,
}) => {
  await openDemo(page);
  const target = clip(page, "开场.mp4");
  await target.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  const item = (name: string) =>
    menu.getByRole("menuitem", { name, exact: true });
  // 菜单顶部是「粘贴到播放头」：剪贴板为空时禁用但仍可聚焦（读屏可获知原因）。
  await expect(item("粘贴到播放头")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("停用片段")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("从此处播放")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("波纹删除")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(item("粘贴到播放头")).toBeFocused();
  // 下移两项到「从此处播放」后 Enter 执行。
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "暂停预览", exact: true }),
  ).toBeVisible();
  // 关闭后焦点归还触发元素。
  await expect(target).toBeFocused();
});

test("素材库缩略图右键「添加到当前场景」生效", async ({ page }) => {
  await openDemo(page);
  await expect(clip(page, "分支点.mp4")).toHaveCount(0);
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click({ button: "right" });
  await page
    .getByRole("menu", { name: "素材操作" })
    .getByRole("menuitem", { name: "添加到当前场景", exact: true })
    .click();
  await expect(clip(page, "分支点.mp4")).toBeVisible();
});

test("素材库「重命名 / 删除素材」按处理器是否就绪动态启用", async ({
  page,
}) => {
  await openDemo(page);
  await page
    .getByRole("button", { name: "添加素材 开场.mp4", exact: true })
    .click({ button: "right" });
  const menu = page.getByRole("menu", { name: "素材操作" });
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  const rename = menu.getByRole("menuitem", { name: "重命名素材", exact: true });
  const remove = menu.getByRole("menuitem", { name: "删除素材", exact: true });
  await expect(rename).toHaveAttribute("aria-disabled", "true");
  await expect(remove).toHaveAttribute("aria-disabled", "true");
  await expect(rename).toHaveAttribute("title", "对应功能尚未就绪");
  await expect(remove).toHaveAttribute("title", "对应功能尚未就绪");
  // 禁用项可聚焦，但键盘执行无效、菜单不关闭。
  await remove.focus();
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(
    page.getByRole("button", { name: "添加素材 开场.mp4", exact: true }),
  ).toBeVisible();
});

test("小视口下菜单自动翻转且不溢出视口", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await openDemo(page);
  await page
    .getByRole("button", { name: "添加素材 分支点.mp4", exact: true })
    .click();
  const target = clip(page, "分支点.mp4");
  const b = (await target.boundingBox())!;
  // 从片段靠右的位置打开，逼近视口右边缘，触发横向翻转。
  await target.click({
    button: "right",
    position: { x: b.width - 10, y: b.height / 2 },
  });
  const menu = page.getByRole("menu", { name: "视频片段操作" });
  await expect(menu).toBeVisible();
  const m = (await menu.boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.y).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(1024);
  expect(m.y + m.height).toBeLessThanOrEqual(640);
});
