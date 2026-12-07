import { test, expect, type Page } from "@playwright/test";

/**
 * 本轮任务（wb/ux-fixes）新增用例，覆盖三项体验修复：
 * - R1 新建项目 / 新建场景彻底「空白起步」（素材库为空、新场景为中性占位插画）；
 * - R2 剧情图普通滚轮以光标为锚点缩放、Shift+滚轮水平平移、图例常驻且不遮挡画布；
 * - R3 时间轴选择点拖拽定位（含冲突回弹、点击零回归、Alt 方向键微调）。
 * 既有 spec 只更新两处预授权断言（普通滚轮平移 → 缩放；新项目素材数 4 → 0），
 * 其余既有 spec 零修改。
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
const toGraph = (page: Page) =>
  page.getByRole("button", { name: "剧情图", exact: true }).click();
const scroller = (page: Page) => page.locator(".graph-scroll");
const zoomPct = async (page: Page) =>
  Number((await page.getByTestId("graph-zoom-level").textContent())!.replace("%", ""));
const clickTimes = (page: Page, testId: string, times: number) =>
  page.getByTestId(testId).evaluate((el, n) => {
    for (let i = 0; i < n; i += 1) (el as HTMLElement).click();
  }, times);
const scrollPos = (page: Page) =>
  scroller(page).evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
  }));

/** 在画布空白处找一个可用来缩放 / 平移的点（避开节点 / 连线 / 端口 / 标签）。 */
const blankPoint = (page: Page) =>
  scroller(page).evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const spots: [number, number][] = [
      [0.5, 0.06],
      [0.06, 0.5],
      [0.94, 0.5],
      [0.5, 0.94],
      [0.06, 0.06],
      [0.94, 0.94],
    ];
    for (const [fx, fy] of spots) {
      const x = rect.left + rect.width * fx;
      const y = rect.top + rect.height * fy;
      const hit = document.elementFromPoint(x, y);
      if (hit && !hit.closest('button, [role="button"], .port-handle'))
        return { x, y };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });

/**
 * CDP 派发带修饰键的真实滚轮事件。Playwright 的 `mouse.wheel` 不携带键盘修饰键，
 * Shift+滚轮因此显式补上（Shift 的 modifiers 位为 8）。
 */
async function modWheel(
  page: Page,
  x: number,
  y: number,
  deltaY: number,
  modifiers: number,
) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
      modifiers,
      pointerType: "mouse",
    });
  } finally {
    await cdp.detach();
  }
}

const choiceMarker = (page: Page, prompt: string) =>
  page.getByRole("button", { name: `选择点 ${prompt}`, exact: true });
const choiceField = (page: Page) =>
  page.getByLabel("触发时间（ms）", { exact: true });
/** 选择点标记在事件轨上的锚点视口坐标（= style.left 百分比对应的位置）。 */
const choiceAnchor = (page: Page, prompt: string) =>
  page.evaluate((wanted) => {
    const btn = Array.from(
      document.querySelectorAll<HTMLElement>(".choice-marker"),
    ).find((el) => el.getAttribute("aria-label") === `选择点 ${wanted}`)!;
    const track = document.querySelector<HTMLElement>(".event-track")!;
    const box = track.getBoundingClientRect();
    const pct = parseFloat(btn.style.left) / 100;
    return { x: box.left + box.width * pct, y: box.top + box.height / 2 };
  }, prompt);
const choiceLeftPct = (page: Page, prompt: string) =>
  choiceMarker(page, prompt).evaluate((el) =>
    parseFloat((el as HTMLElement).style.left),
  );

// ---------------------------------------------------------------- R1 空白起步

test("R1 新建项目素材库为空、无演示素材；新场景为中性占位插画且刷新后仍在", async ({
  page,
}) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("空白起步");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();

  // toast 保留「项目已创建」前缀，后半句改为引导空白起步。
  const toast = page.locator(".toast");
  await expect(toast).toContainText("项目已创建");
  await expect(toast).toContainText("再从素材库导入素材");

  // 素材库彻底为空：0 条记录，没有任何演示素材。
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("0");
  await expect(page.locator(".asset-row")).toHaveCount(0);
  await expect(page.locator(".library")).not.toContainText("开场.mp4");
  await expect(page.locator(".library")).not.toContainText("分支点.mp4");
  await expect(page.locator(".library")).not.toContainText("走廊环境音.wav");

  // 新增场景：中性「本地素材」占位插画，而不是门 / 演示插画。
  await page
    .getByRole("button", { name: "新增场景", exact: true })
    .last()
    .click();
  await expect(page.locator(".scene-list-item")).toHaveCount(1);
  const placeholder = page.locator(".scene-cover-preview .media-art");
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toContainText("本地素材");
  await expect(page.locator(".scene-list-item .media-art")).toHaveCount(1);
  // 演示插画一个都不应出现（新场景 art = "media"）。
  await expect(
    page.locator('svg.scene-art[aria-label*="统一演示场景插画"]'),
  ).toHaveCount(0);

  // 保存 + 刷新：scene.art = "media" 必须能通过存档校验（否则整表被丢弃），
  // 且 sessionStorage 记录的「上次打开」会把编辑器恢复到同一项目。
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("storycut.prototype.projects.v1") ?? "[]"),
  );
  const saved = stored.find((p: { name: string }) => p.name === "空白起步");
  expect(saved.assets).toEqual([]);
  expect(saved.scenes[0].art).toBe("media");

  await page.reload();
  await expect(page.locator(".scene-list-item")).toHaveCount(1);
  await expect(page.locator(".scene-cover-preview .media-art")).toBeVisible();
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("0");
  await expect(
    page.locator('svg.scene-art[aria-label*="统一演示场景插画"]'),
  ).toHaveCount(0);
});

test("R1 演示项目 / 模板不受影响：仍为 14 条演示素材、18 个场景", async ({
  page,
}) => {
  await openDemo(page);
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("14");
  await expect(page.locator(".scene-list-item")).toHaveCount(18);
  await expect(page.locator(".asset-row").filter({ hasText: "开场.mp4" })).toHaveCount(1);
});

// ------------------------------------------------------------ R2 滚轮与图例

test("R2 普通滚轮以光标为锚点缩放：百分比变化，光标下节点视口位置基本不动", async ({
  page,
}) => {
  await openDemo(page);
  await toGraph(page);
  // 六列演示图 fit（30%）后内容高约 250px < 视口，垂直方向没有滚动余量、
  // scrollTop 恒被钳 0，锚点补偿无从生效；先放大到 120% 造出两个方向的
  // 滚动余量，再验证光标锚点（断言语义不变）。
  await clickTimes(page, "graph-zoom-in", 9);
  const node = page.getByTestId("node-scn_desk");
  const before = (await node.boundingBox())!;
  const cx = before.x + before.width / 2;
  const cy = before.y + before.height / 2;
  const percentBefore = await zoomPct(page);

  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -240);

  await expect.poll(() => zoomPct(page)).toBeGreaterThan(percentBefore);
  // 光标下的世界坐标在缩放前后应停在原处（节点中心允许 6px 误差）。
  await expect
    .poll(async () => {
      const box = await node.boundingBox();
      if (!box) return Number.POSITIVE_INFINITY;
      return Math.max(
        Math.abs(box.x + box.width / 2 - cx),
        Math.abs(box.y + box.height / 2 - cy),
      );
    })
    .toBeLessThan(6);
  const after = (await node.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width * 1.05);
});

test("R2 Shift+滚轮水平平移画布，且不改变缩放百分比", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 12);
  await expect
    .poll(() =>
      scroller(page).evaluate((el) => el.scrollWidth > el.clientWidth + 20),
    )
    .toBe(true);
  const point = await blankPoint(page);
  const levelBefore = await page.getByTestId("graph-zoom-level").textContent();
  const before = await scrollPos(page);
  await modWheel(page, point.x, point.y, 300, 8);
  await expect
    .poll(async () => (await scrollPos(page)).left)
    .toBeGreaterThan(before.left + 150);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText(levelBefore!);
});

test("R2 图例常驻：放大后仍完整可见、尺寸不随缩放变化、不拦截画布操作", async ({
  page,
}) => {
  await openDemo(page);
  await toGraph(page);
  const legend = page.getByTestId("graph-legend");
  await expect(legend).toBeVisible();
  // 内容不变。
  await expect(legend).toContainText("选择分支");
  await expect(legend).toContainText("未连接分支");
  await expect(legend).toContainText("播放完成跳转（虚线）");
  await expect(legend).toContainText("点击连线编辑目标");
  // 不遮挡画布操作：整块图例不接收指针事件。
  await expect(legend).toHaveCSS("pointer-events", "none");

  const sizeOf = () =>
    legend.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height) };
    });
  const sizeBefore = await sizeOf();
  const pctBefore = await zoomPct(page);
  await clickTimes(page, "graph-zoom-in", 14);
  await expect.poll(() => zoomPct(page)).toBeGreaterThan(pctBefore);
  // 图例不参与缩放：尺寸保持不变。
  expect(await sizeOf()).toEqual(sizeBefore);

  // 放大后图例仍完整落在剧情图面板视口内。
  const panel = (await page.locator(".graph-workspace").boundingBox())!;
  const box = (await legend.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(panel.x - 1);
  expect(box.y).toBeGreaterThanOrEqual(panel.y - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
  await expect(legend).toBeVisible();
});

// -------------------------------------------------------- R3 选择点拖拽定位

test("R3 拖拽选择点改时刻：拖动中有气泡与高亮，属性面板同步，撤销一步复原", async ({
  page,
}) => {
  await openDemo(page);
  // 选择点在第二场景（分支点），先切换。
  await page.locator(".scene-list-item").filter({ hasText: "分支点" }).first().click();
  const src = choiceMarker(page, "接下来去哪？");
  // 先点击选中，属性面板才渲染该选择点的字段（位移 0 即纯选中）。
  await src.click();
  await expect(choiceField(page)).toHaveValue("34000");
  const beforePct = await choiceLeftPct(page, "接下来去哪？");
  const start = await choiceAnchor(page, "接下来去哪？");
  const box = (await src.boundingBox())!;

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 200, start.y, { steps: 14 });
  // 拖动中：原标记高亮 + 小型时间气泡（复用播放头气泡样式）。
  await expect(src).toHaveClass(/dragging/);
  await expect(page.getByTestId("choice-drag-time")).toBeVisible();
  await page.mouse.up();
  // 拖动结束：气泡消失、高亮解除。
  await expect(page.getByTestId("choice-drag-time")).toHaveCount(0);
  await expect(src).not.toHaveClass(/dragging/);

  // 属性面板「触发时间（ms）」与时间轴标记读同一份 state，自然同步。
  const ms = Number(await choiceField(page).inputValue());
  expect(Number.isInteger(ms)).toBe(true);
  expect(ms).toBeLessThan(34000);
  expect(ms).toBeGreaterThanOrEqual(1);
  expect(await choiceLeftPct(page, "接下来去哪？")).toBeLessThan(beforePct);

  // 一次拖拽 = 一条撤销记录：撤销一步即复原。
  await page.keyboard.press("Control+z");
  await expect(choiceField(page)).toHaveValue("34000");
  expect(await choiceLeftPct(page, "接下来去哪？")).toBeCloseTo(beforePct, 3);
});

test("R3 拖到已被占用的时刻：toast 提示、位置回弹且不产生修改", async ({
  page,
}) => {
  await openDemo(page);
  // 选择点在第二场景（分支点），先切换。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .first()
    .click();
  // 先在 2000ms 处添加第二个选择点。
  const ruler = page.getByTestId("timeline-ruler");
  const rb = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: rb.width / 3, y: 10 } });
  await page.getByRole("button", { name: "添加选择点", exact: true }).click();
  const second = choiceMarker(page, "接下来怎么做？");
  await expect(second).toBeVisible();

  const firstPct = await choiceLeftPct(page, "接下来去哪？");
  const from = await choiceAnchor(page, "接下来去哪？");
  const to = await choiceAnchor(page, "接下来怎么做？");

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 16 });
  await page.mouse.up();

  await expect(page.locator(".toast")).toContainText("该时刻已有选择点");
  // 回弹：位置与时刻都未改变。
  expect(await choiceLeftPct(page, "接下来去哪？")).toBeCloseTo(firstPct, 3);
  // 不产生修改：撤销一步只撤销「添加选择点」，被拖的标记仍在原位。
  await page.keyboard.press("Control+z");
  await expect(second).toHaveCount(0);
  expect(await choiceLeftPct(page, "接下来去哪？")).toBeCloseTo(firstPct, 3);
  // 被拖的选择点时刻原封不动。
  await choiceMarker(page, "接下来去哪？").click();
  await expect(choiceField(page)).toHaveValue("34000");
});

test("R3 点击 ◆（位移 < 4px）仍是选中，位置不变，并声明可拖拽语义", async ({
  page,
}) => {
  await openDemo(page);
  // 选择点在第二场景（分支点），先切换。
  await page.locator(".scene-list-item").filter({ hasText: "分支点" }).first().click();
  const src = choiceMarker(page, "接下来去哪？");
  const beforePct = await choiceLeftPct(page, "接下来去哪？");
  await src.click();
  await expect(page.getByText("选择点属性", { exact: true })).toBeVisible();
  await expect(choiceField(page)).toHaveValue("34000");
  expect(await choiceLeftPct(page, "接下来去哪？")).toBeCloseTo(beforePct, 3);
  // 无障碍语义：按钮名称保持稳定，可拖拽 / 键盘微调通过描述与 title 暴露。
  await expect(src).toHaveAttribute("aria-label", "选择点 接下来去哪？");
  await expect(src).toHaveAttribute("title", /拖动/);
  await expect(src).toHaveAttribute("aria-description", /拖拽/);
  await expect(src).toHaveAttribute(
    "aria-keyshortcuts",
    "Alt+ArrowLeft Alt+ArrowRight",
  );
});

test("R3 Alt+←/→ 微调 ±100ms，一次微调 = 一条撤销记录", async ({ page }) => {
  await openDemo(page);
  // 选择点在第二场景（分支点），先切换。
  await page.locator(".scene-list-item").filter({ hasText: "分支点" }).first().click();
  const src = choiceMarker(page, "接下来去哪？");
  await src.click();
  await expect(choiceField(page)).toHaveValue("34000");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(choiceField(page)).toHaveValue("33900");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(choiceField(page)).toHaveValue("34000");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(choiceField(page)).toHaveValue("34100");
  // 时间轴标记与属性面板同一 state：微调后位置前移。
  await page.keyboard.press("Control+z");
  await expect(choiceField(page)).toHaveValue("34000");
});
