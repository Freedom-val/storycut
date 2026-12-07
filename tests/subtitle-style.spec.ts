import { test, expect, type Page } from "@playwright/test";
import { demoProject } from "../src/model";
import { splitSubtitle } from "../src/clipOps";
import { loadProjects, persistProjects, STORAGE_KEY } from "../src/storage";

/**
 * 字幕基础字体与样式编辑（feat/subtitle-style，参照剪映字幕面板的子集）。
 * - 模型：Subtitle.style 全字段可选，缺省=现状默认外观；存储往返保留，损坏形状整表拒绝；
 * - 分割沿用：splitSubtitle 两段继承样式（复制/裁剪为整对象 spread，天然沿用）；
 * - 渲染：预览 .preview-subtitle 与试玩 .game-subtitle 共用 subtitleTextStyle，
 *   字号/加粗/颜色/描边/垂直位置即改即见；vpos 以容器类实现；
 * - 持久化：演示副本上保存 → 刷新后样式仍在（Inspector 回填 + 预览同渲染）。
 * - 版权红线断言：字体仅系统字体栈名，无外链（font-family 均为本地字体名）。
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
};

/** 选中入口场景第一条字幕（这是一段占位开场字幕…）。 */
const selectFirstSubtitle = async (page: Page) => {
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "开场" })
    .first()
    .click();
  await page
    .getByRole("button", {
      name: "字幕 这是一段占位开场字幕。",
      exact: true,
    })
    .click();
};

/** input[type=color] 不走 fill：用原型链 value setter 绕过 React 值跟踪去重，
 * 再派发 input 让 React onChange 生效（直接赋值会被值跟踪判定「无变化」吞掉）。 */
const setColor = async (page: Page, label: string, hex: string) => {
  await page
    .getByLabel(label, { exact: true })
    .evaluate((el, v) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, hex);
};

/** 把预览播放头落到第一条字幕区间内部（20% ≈ 5600ms，避开停在 2000ms 的播放头）。 */
const seekIntoFirstSubtitle = async (page: Page) => {
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.2, y: 10 } });
};

test("单元：字幕样式随项目存储往返保留，损坏形状整表拒绝", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
    },
  });
  const p = { ...structuredClone(demoProject()), id: "prj_sub_style" };
  const style = {
    fontFamily: "kai",
    size: 32,
    color: "#ff8800",
    strokeColor: "#000000",
    bold: true,
    italic: true,
    underline: true,
    align: "left",
    vpos: "top",
  } as const;
  p.scenes[0].subtitles[0].style = { ...style };
  persistProjects([p]);
  const back = loadProjects().projects.find((x) => x.id === p.id);
  expect(back?.scenes[0].subtitles[0].style).toEqual({ ...style });

  // 损坏形状（size 非数值）：整表拒绝并给出原因。
  const broken = structuredClone(p);
  (broken.scenes[0].subtitles[0].style as Record<string, unknown>).size = "大号";
  data.set(STORAGE_KEY, JSON.stringify([broken]));
  expect(loadProjects().error).toContain("格式无效");
  // 还原好记录后正常加载（加载路径只读，不破坏性改写存储）。
  data.set(STORAGE_KEY, JSON.stringify([p]));
  const again = loadProjects();
  expect(again.error).toBe("");
  expect(again.projects.find((x) => x.id === p.id)?.scenes[0].subtitles[0].style)
    .toEqual({ ...style });
});

test("单元：字幕分割后两段沿用样式", () => {
  const sub = {
    id: "sub_a",
    text: "一二三四五六七八",
    startMs: 0,
    endMs: 10000,
    style: { size: 40, bold: true },
  };
  const [a, b] = splitSubtitle(sub, 5000, "sub_b")!;
  expect(a.style).toEqual({ size: 40, bold: true });
  expect(b.style).toEqual({ size: 40, bold: true });
  expect(b.id).toBe("sub_b");
});

test("UI：样式即改即见于预览与试玩（同一套渲染），可重置回默认", async ({
  page,
}) => {
  await page.clock.install();
  await openDemo(page);
  await selectFirstSubtitle(page);

  // 编辑样式：字号 32 + 加粗 + 文字颜色 + 描边 + 垂直顶部
  await page.getByLabel("字号（px）").fill("32");
  await page.getByLabel("字号（px）").press("Tab");
  await page.getByLabel("加粗").click();
  await setColor(page, "文字颜色", "#ff8800");
  // 描边色不能取选择器初始值 #000000（受控值相同会被 React 值跟踪去重），用 #123456。
  await setColor(page, "描边颜色", "#123456");
  await page.getByLabel("垂直顶部").click();

  // 预览：选中字幕已把播放头带到 2000ms（区间起点），字幕直接可见；
  // span 内联样式生效，容器带 vpos-top 类。
  const span = page.locator(".preview-subtitle span");
  await expect(span).toBeVisible();
  await expect(span).toHaveCSS("font-size", "32px");
  await expect(span).toHaveCSS("font-weight", "700");
  await expect(span).toHaveCSS("color", "rgb(255, 136, 0)");
  // 描边 = 八向 text-shadow（默认只有单向软阴影 0 1px 8px）
  await expect(span).toHaveCSS("text-shadow", /1px 0px 0px/);
  await expect(page.locator(".preview-subtitle")).toHaveClass(/vpos-top/);

  // 试玩：同一套渲染；虚拟时钟推进 3s 进入 2000–9000ms 字幕区间
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.clock.runFor(3000);
  const game = page.locator(".game-subtitle span");
  await expect(game).toBeVisible();
  await expect(game).toHaveCSS("font-size", "32px");
  await expect(game).toHaveCSS("font-weight", "700");
  await expect(game).toHaveCSS("color", "rgb(255, 136, 0)");
  await expect(game).toHaveCSS("text-shadow", /1px 0px 0px/);
  await expect(page.locator(".game-subtitle")).toHaveClass(/vpos-top/);

  // 重置样式：回到现状默认外观（无内联样式、无 vpos 类）
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page
    .getByRole("button", {
      name: "字幕 这是一段占位开场字幕。",
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "重置样式" }).click();
  await expect(page.locator(".preview-subtitle span")).toHaveCSS(
    "font-size",
    "15px",
  );
  await expect(page.locator(".preview-subtitle")).not.toHaveClass(/vpos-/);
});

test("UI：演示副本上保存 → 刷新后样式保留（Inspector 回填 + 预览同渲染）", async ({
  page,
}) => {
  await openDemoCopy(page);
  await selectFirstSubtitle(page);
  await page.getByLabel("字体").selectOption("kai");
  await page.getByLabel("字号（px）").fill("40");
  await page.getByLabel("字号（px）").press("Tab");
  await page.getByLabel("下划线").click();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();

  await page.reload();
  await selectFirstSubtitle(page);
  await expect(page.getByLabel("字号（px）")).toHaveValue("40");
  await expect(page.getByLabel("字体")).toHaveValue("kai");
  await expect(page.getByLabel("下划线")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // 预览同渲染仍生效：楷体栈 + 下划线
  await seekIntoFirstSubtitle(page);
  const span = page.locator(".preview-subtitle span");
  await expect(span).toBeVisible();
  await expect(span).toHaveCSS("font-family", /KaiTi/);
  await expect(span).toHaveCSS("text-decoration-line", "underline");
});
