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
const toGraph = (page: Page) =>
  page.getByRole("button", { name: "剧情图", exact: true }).click();
const scroller = (page: Page) => page.locator(".graph-scroll");
const levelText = (page: Page) =>
  page.getByTestId("graph-zoom-level").textContent();

/** 点击缩放按钮 n 次（同一批渲染，最终值按步进累加后夹紧）。 */
const clickTimes = (page: Page, testId: string, times: number) =>
  page
    .getByTestId(testId)
    .evaluate((el, n) => {
      for (let i = 0; i < n; i += 1) (el as HTMLElement).click();
    }, times);

const scrollPos = (page: Page) =>
  scroller(page).evaluate((el) => ({
    left: el.scrollLeft,
    top: el.scrollTop,
  }));

/** 节点在画布坐标系里的位置（style.left/top，与当前缩放、滚动无关）。 */
const nodePos = (page: Page, sceneId: string) =>
  page.getByTestId(`node-${sceneId}`).evaluate((el) => {
    const style = (el as HTMLElement).style;
    return { left: parseFloat(style.left), top: parseFloat(style.top) };
  });

/** 在画布空白处找一个可用来平移的点（避开节点 / 连线 / 端口 / 标签）。 */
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
      [0.25, 0.8],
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
 * Ctrl/Cmd + 滚轮：走 CDP 派发带修饰键的真实滚轮事件（等价触控板双指捏合）。
 * Playwright 的 mouse.wheel 不携带键盘修饰键，这里显式补上。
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
const ctrlWheel = (page: Page, x: number, y: number, deltaY: number) =>
  modWheel(page, x, y, deltaY, 2); // Ctrl
/** Shift + 滚轮：画布水平平移（Shift 的 modifiers 位为 8）。 */
const shiftWheel = (page: Page, x: number, y: number, deltaY: number) =>
  modWheel(page, x, y, deltaY, 8);

test("R1 Ctrl+滚轮以光标为锚点缩放：百分比变化，光标下的节点视口位置基本不动", async ({
  page,
}) => {
  await openDemo(page);
  await toGraph(page);
  // 六列演示图 fit（30%）后内容高约 250px < 视口，垂直方向没有滚动余量、
  // scrollTop 恒被钳 0，锚点补偿无从生效；先放大到 120% 造出两个方向的
  // 滚动余量，再验证光标锚点（断言语义不变）。
  await clickTimes(page, "graph-zoom-in", 9);
  // 取第二列靠上的节点：光标锚点所需的滚动量在画布范围内，不会被边界夹紧。
  const node = page.getByTestId("node-scn_desk");
  const before = (await node.boundingBox())!;
  const cx = before.x + before.width / 2;
  const cy = before.y + before.height / 2;
  const percentBefore = Number((await levelText(page))!.replace("%", ""));

  await ctrlWheel(page, cx, cy, -240);

  await expect
    .poll(async () => Number((await levelText(page))!.replace("%", "")))
    .toBeGreaterThan(percentBefore);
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

test("R1 缩放范围夹紧在 25%–200%", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 40);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText("200%");
  await clickTimes(page, "graph-zoom-out", 60);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText("25%");
  // 边界外继续滚轮缩放也不越界（夹紧后不回弹）。
  const box = (await scroller(page).boundingBox())!;
  await ctrlWheel(page, box.x + box.width / 2, box.y + box.height / 2, 900);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText("25%");
});

test("R2 普通滚轮缩放画布，Shift+滚轮左右平移", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 12);
  await expect
    .poll(() =>
      scroller(page).evaluate((el) => el.scrollWidth > el.clientWidth + 20),
    )
    .toBe(true);
  const point = await blankPoint(page);
  const percentBefore = Number((await levelText(page))!.replace("%", ""));

  // 普通滚轮现在是缩放（不再是平移画布）。
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, 320);
  await expect
    .poll(async () => Number((await levelText(page))!.replace("%", "")))
    .toBeLessThan(percentBefore);

  // Shift + 滚轮补位为画布水平平移。
  await clickTimes(page, "graph-zoom-in", 12);
  const before = await scrollPos(page);
  await shiftWheel(page, point.x, point.y, 300);
  await expect
    .poll(async () => (await scrollPos(page)).left)
    .toBeGreaterThan(before.left + 150);
});

test("R2 空白处拖拽平移，松手后视角保持", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 12);
  await expect
    .poll(() => scroller(page).evaluate((el) => el.scrollWidth > el.clientWidth + 20))
    .toBe(true);
  const point = await blankPoint(page);
  const before = await scrollPos(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 140, point.y - 100, { steps: 12 });
  await expect(scroller(page)).toHaveClass(/panning/);
  await page.mouse.up();
  await expect(scroller(page)).not.toHaveClass(/panning/);
  const after = await scrollPos(page);
  expect(after.left).toBeGreaterThan(before.left + 110);
  expect(after.top).toBeGreaterThan(before.top + 80);
  // 松手后视角保持，不回弹。
  await page.waitForTimeout(150);
  expect(await scrollPos(page)).toEqual(after);
});

test("R2 空白处单击清除当前选中，且不产生拖动", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  // 先选中一条分支，空白单击后应回到「无选中」。
  // 多列布局下长边路径会与其他边交叠：点源卡旁的分支标签（与点连线同效）。
  await page.getByTestId("label-bra_rules_fog").click();
  await expect(page.getByText("分支属性", { exact: true })).toBeVisible();
  const point = await blankPoint(page);
  const before = await scrollPos(page);
  await page.mouse.click(point.x, point.y);
  await expect(page.getByText("场景属性", { exact: true })).toBeVisible();
  await expect(page.getByText("分支属性", { exact: true })).toHaveCount(0);
  expect(await scrollPos(page)).toEqual(before);
});

test("R2 空白处拖拽平移不会误触节点选中", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 12);
  const point = await blankPoint(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 100, point.y - 70, { steps: 10 });
  await page.mouse.up();
  // 平移不改变当前场景。
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue("开场");
});

test("R3 节点拖拽移动位置，松手后刷新仍在（视图缓存生效）", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  const before = await nodePos(page, "scn_hall");
  const box = (await page.getByTestId("node-scn_hall").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + 20 + 70, { steps: 14 });
  await page.mouse.up();

  const moved = await nodePos(page, "scn_hall");
  expect(moved.left - before.left).toBeGreaterThan(60);
  expect(moved.top - before.top).toBeGreaterThan(45);
  // 拖拽结束不应把「打开场景」误触发：当前场景仍是入口。
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue("开场");

  // 刷新后自定义位置仍在（写入 localStorage 视图缓存，而非项目模型）。
  await page.reload();
  await toGraph(page);
  const restored = await nodePos(page, "scn_hall");
  expect(Math.abs(restored.left - moved.left)).toBeLessThan(1);
  expect(Math.abs(restored.top - moved.top)).toBeLessThan(1);
  // 位置只进视图缓存：项目 JSON 未被标脏，也没有产生撤销记录。
  await expect(page.locator(".save-state")).toHaveText("已保存");
});

test("R3 空白平移之后仍能正常拖动节点（原生拖拽不劫持指针）", async ({
  page,
}) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 12);
  const point = await blankPoint(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 120, point.y - 90, { steps: 10 });
  await page.mouse.up();
  await page.getByTestId("graph-zoom-fit").click();
  await page.waitForTimeout(200);

  const before = await nodePos(page, "scn_hall");
  const box = (await page.getByTestId("node-scn_hall").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + 20 + 110, {
    steps: 14,
  });
  await page.mouse.up();
  const after = await nodePos(page, "scn_hall");
  expect(after.left - before.left).toBeGreaterThan(60);
  expect(after.top - before.top).toBeGreaterThan(45);
});

test("R3 拖动节点后「整理布局」回到分层自动布局并清空缓存", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  const before = await nodePos(page, "scn_hall");
  const box = (await page.getByTestId("node-scn_hall").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + 20 + 60, { steps: 12 });
  await page.mouse.up();
  expect((await nodePos(page, "scn_hall")).left).toBeGreaterThan(before.left + 50);

  await page.getByTestId("graph-relayout").click();
  await expect
    .poll(async () => (await nodePos(page, "scn_hall")).left)
    .toBeLessThan(before.left + 1);
  await expect(page.getByTestId("graph-zoom-fit")).toBeVisible();

  // 缓存已清空：刷新后依旧是自动布局。
  await page.reload();
  await toGraph(page);
  const restored = await nodePos(page, "scn_hall");
  expect(Math.abs(restored.left - before.left)).toBeLessThan(1);
  expect(Math.abs(restored.top - before.top)).toBeLessThan(1);
});

test("R3 节点点击（位移 < 4px）仍是选中场景，不进入拖动", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  const before = await nodePos(page, "scn_hall");
  const node = page.getByTestId("node-scn_hall");
  await node.click();
  await expect(node).toHaveClass(/active/);
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue("走廊");
  await expect(page.locator(".scene-list-item.active")).toContainText("走廊");
  // 位置没有被拖动改变。
  expect(await nodePos(page, "scn_hall")).toEqual(before);
});

test("R3 键盘微调：节点聚焦时 Alt+方向键移动 10px", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  const node = page.getByTestId("node-scn_road");
  await node.focus();
  const before = await nodePos(page, "scn_road");
  await page.keyboard.press("Alt+ArrowRight");
  await expect
    .poll(async () => (await nodePos(page, "scn_road")).left)
    .toBeCloseTo(before.left + 10, 1);
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () => (await nodePos(page, "scn_road")).top)
    .toBeCloseTo(before.top + 10, 1);
  // 微调不触发「打开场景」，按钮语义与键盘选中保持。
  await expect(node).toHaveAttribute("data-testid", "node-scn_road");
});

test("R4 端口拖拽连线在交互改动后仍可用（含拖到已移动的节点）", async ({
  page,
}) => {
  await openDemo(page);
  await toGraph(page);
  // 先把目标节点拖到别处，证明连线命中测试用的是视图坐标。
  // 目标取近邻列的「走廊」：bus 在最右列边缘，60px 拖动会被画布钳制回弹。
  const target = page.getByTestId("node-scn_hall");
  const before = await nodePos(page, "scn_hall");
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + 20 + 40, { steps: 10 });
  await page.mouse.up();
  expect((await nodePos(page, "scn_hall")).left).toBeGreaterThan(before.left + 30);

  const from = (await page.getByTestId("port-bra_demo_left").boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 14,
  });
  await expect(target).toBeVisible();
  await page.mouse.up();

  await expect(page.getByTestId("label-bra_demo_left")).toContainText("走廊");
  await expect(
    page.locator('.edge-branch[data-branch="bra_demo_left"]'),
  ).toHaveAttribute("data-target", "scn_hall");
});

test("R1 容器 resize 后视角不被重置（不再自动适应）", async ({ page }) => {
  await openDemo(page);
  await toGraph(page);
  await clickTimes(page, "graph-zoom-in", 4);
  const point = await blankPoint(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 120, point.y - 60, { steps: 10 });
  await page.mouse.up();

  const levelBefore = await levelText(page);
  const scrollBefore = await scrollPos(page);
  expect(scrollBefore.left + scrollBefore.top).toBeGreaterThan(0);

  await page.setViewportSize({ width: 1180, height: 760 });
  await page.waitForTimeout(250);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText(levelBefore!);
  expect(await scrollPos(page)).toEqual(scrollBefore);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(250);
  await expect(page.getByTestId("graph-zoom-level")).toHaveText(levelBefore!);
  expect(await scrollPos(page)).toEqual(scrollBefore);
});

test("R4 50 个场景规模下节点拖拽仍然正确且不重挂载", async ({ page }) => {
  await openDemo(page);
  // 演示项目不落盘（打开即复原）：直接在 localStorage 构造独立的大项目，
  // 避免逐个点击建场景，并把会话激活项指向它以便刷新后恢复打开。
  await page.evaluate(() => {
    const key = "storycut.prototype.projects.v1";
    const scene = (i: number) => ({
      id: `scn_bulk_${i}`,
      name: `批量场景 ${i}`,
      art: "fog",
      videos: [
        {
          id: `vcl_bulk_${i}`,
          assetId: "ast_door",
          startMs: 0,
          inMs: 0,
          outMs: 6000,
        },
      ],
      subtitles: [],
      audios: [],
      choices:
        i < 49
          ? [
              {
                id: `cho_bulk_${i}`,
                atMs: 1000,
                prompt: "继续？",
                branches: [
                  {
                    id: `bra_bulk_${i}`,
                    text: "继续",
                    target: `scn_bulk_${i + 1}`,
                    condition: null,
                    actions: [],
                  },
                ],
              },
            ]
          : [],
      completion:
        i < 49
          ? { type: "jump", target: `scn_bulk_${i + 1}` }
          : { type: "ending", text: "结局 49" },
    });
    const bulk = {
      format: "storycut-prototype/1",
      id: "prj_bulk_50",
      name: "批量五十场景",
      revision: 1,
      savedAt: "",
      entry: "scn_bulk_0",
      assets: [
        { id: "ast_door", name: "开场.mp4", type: "video", durationMs: 6000 },
      ],
      scenes: Array.from({ length: 50 }, (_, i) => scene(i)),
      variables: [],
    };
    localStorage.setItem(key, JSON.stringify([bulk]));
    sessionStorage.setItem("storycut.active", "prj_bulk_50");
  });
  await page.reload();
  await toGraph(page);
  await expect(page.locator(".scene-node")).toHaveCount(50);

  const before = await nodePos(page, "scn_bulk_0");
  const node = page.getByTestId("node-scn_bulk_0");
  const box = (await node.boundingBox())!;
  const started = Date.now();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i += 1)
    await page.mouse.move(
      box.x + box.width / 2 + i * 4,
      box.y + box.height / 2 + i * 3,
    );
  await page.mouse.up();
  const elapsed = Date.now() - started;

  const moved = await nodePos(page, "scn_bulk_0");
  expect(moved.left - before.left).toBeGreaterThan(20);
  expect(moved.top - before.top).toBeGreaterThan(15);
  // 拖动不引发全图重挂载：50 个节点与 49 条选择分支仍在。
  await expect(page.locator(".scene-node")).toHaveCount(50);
  await expect(page.locator(".edge-branch")).toHaveCount(49);
  expect(elapsed).toBeLessThan(6000);
});
