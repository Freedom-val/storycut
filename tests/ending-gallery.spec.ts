import { test, expect, type Page } from "@playwright/test";
import { type Project } from "../src/model";

/**
 * 结局图鉴与达成记录（feat/ending-gallery，首页板块二期，蓝本 §3.2③）：
 * - 结局 completion 增可选 gallery 三字段（标题/简介/提示，未登记不进图鉴）；
 * - 达成记录存独立键 storycut.prototype.endings.v1（按项目+场景去重、保留最早
 *   hitAt，坏记录丢弃不炸）；
 * - 首页「结局图鉴」浮层：已达成显示标题+简介、未达成显示 ???+提示，页眉
 *   「已解锁 X / N」；结局页角标「图鉴已解锁 X / N」（本次到达计入）；
 * - 图鉴菜单项支持 visible/enabled 条件门控。
 *
 * 推进用 page.clock 虚拟时钟（试玩时钟为 setInterval+performance.now 真实时钟）。
 */

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

const ENDINGS_KEY = "storycut.prototype.endings.v1";

/**
 * 图鉴测试项目：岔路（选择点二选一）→ 东西两个登记结局 + 一个未登记结局。
 * A 全字段登记；B 字段不全（只有 hint）；C 未登记（不进图鉴）。
 */
const galleryProject = (id: string): Project => ({
  format: "storycut-prototype/1",
  id,
  name: "图鉴测试",
  revision: 0,
  savedAt: "2026-10-26T00:00:00.000Z",
  entry: "scn_start",
  assets: [
    {
      id: "ast_main",
      name: "主视频.mp4",
      type: "video",
      durationMs: 60000,
      // 带插画键、无真实文件：首页底图走 SceneArt 插画回退。
      art: "hall",
    },
  ],
  variables: [{ id: "var_gate", name: "门禁", type: "number", initial: 0 }],
  scenes: [
    {
      id: "scn_start",
      name: "岔路",
      art: "hall",
      videos: [
        { id: "vcl_start", assetId: "ast_main", startMs: 0, inMs: 0, outMs: 8000 },
      ],
      subtitles: [],
      audios: [],
      choices: [
        {
          id: "cho_fork",
          atMs: 6000,
          prompt: "两条走廊。你走——",
          branches: [
            {
              id: "bra_a",
              text: "东翼",
              target: "scn_end_a",
              condition: null,
              actions: [],
            },
            {
              id: "bra_b",
              text: "西翼",
              target: "scn_end_b",
              condition: null,
              actions: [],
            },
          ],
        },
      ],
      completion: { type: "jump", target: "scn_end_a" },
    },
    {
      id: "scn_end_a",
      name: "东翼终点",
      art: "room",
      videos: [
        { id: "vcl_a", assetId: "ast_main", startMs: 0, inMs: 0, outMs: 5000 },
      ],
      subtitles: [],
      audios: [],
      choices: [],
      completion: {
        type: "ending",
        text: "终 · 东翼",
        gallery: { title: "雾散之终", desc: "你选择了东翼", hint: "试试西翼" },
      },
    },
    {
      id: "scn_end_b",
      name: "西翼终点",
      art: "room",
      videos: [
        { id: "vcl_b", assetId: "ast_main", startMs: 0, inMs: 0, outMs: 5000 },
      ],
      subtitles: [],
      audios: [],
      choices: [],
      completion: {
        type: "ending",
        text: "终 · 西翼",
        gallery: { hint: "另一条路还没走过" },
      },
    },
    {
      id: "scn_end_c",
      name: "隐藏终点",
      art: "night",
      videos: [
        { id: "vcl_c", assetId: "ast_main", startMs: 0, inMs: 0, outMs: 4000 },
      ],
      subtitles: [],
      audios: [],
      choices: [],
      completion: { type: "ending", text: "终 · 隐藏" },
    },
  ],
  home: {
    imageAssetId: "ast_main",
    hotspots: [
      {
        id: "m_start",
        type: "start",
        label: "开始游戏",
        rect: { x: 0.05, y: 0.58, w: 0.26, h: 0.12 },
      },
      {
        id: "m_gallery",
        type: "gallery",
        label: "结局图鉴",
        rect: { x: 0.37, y: 0.58, w: 0.26, h: 0.12 },
      },
      {
        id: "m_gallery_locked",
        type: "gallery",
        label: "封印的图鉴",
        enabled: { variableId: "var_gate", op: "gte", value: 9 },
        rect: { x: 0.69, y: 0.58, w: 0.26, h: 0.12 },
      },
    ],
  },
});

async function openInjected(page: Page, project: Project) {
  await page.addInitScript(
    (data: { project: string; id: string }) => {
      localStorage.setItem("storycut.prototype.projects.v1", data.project);
      sessionStorage.setItem("storycut.active", data.id);
    },
    { project: JSON.stringify([project]), id: project.id },
  );
  await page.clock.install();
  await page.goto("/");
  await expect(page.locator(".project-name")).toHaveText(project.name);
}

/** 试玩并走到指定结局（岔路选择点 6s：东翼 / 西翼），推进到结局浮层。 */
async function reachEnding(page: Page, branch: "东翼" | "西翼") {
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_start").click();
  await page.clock.runFor(7000);
  await page
    .locator(".game-options button")
    .filter({ hasText: branch })
    .click();
  await page.clock.runFor(6000);
  await expect(page.getByTestId("ending-title")).toBeVisible();
}

test("图鉴只列登记结局；未达成显示 ??? + 提示；门控置灰生效", async ({
  page,
}) => {
  await openInjected(page, galleryProject("prj_gallery_view"));
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 首页阶段：图鉴热区条件门控（恒不满足 → 置灰，原因进原生提示）。
  await expect(page.getByTestId("home-hotspot-m_gallery_locked")).toBeDisabled();
  await expect(page.getByTestId("home-hotspot-m_gallery_locked")).toHaveAttribute(
    "title",
    /条件未满足/,
  );
  await page.getByTestId("home-hotspot-m_gallery").click();
  const gallery = page.getByTestId("home-gallery");
  await expect(gallery).toBeVisible();
  // 页眉计数：两个登记结局，均未达成。
  await expect(page.getByTestId("home-gallery-count")).toHaveText(
    "已解锁 0 / 2",
  );
  // 只列登记的：隐藏结局（未登记）不出现；字段不全的 B 也列出。
  await expect(page.getByTestId("gallery-card-scn_end_a")).toBeVisible();
  await expect(page.getByTestId("gallery-card-scn_end_b")).toBeVisible();
  await expect(page.getByTestId("gallery-card-scn_end_c")).toHaveCount(0);
  // 未达成：??? + hint（A 全字段、B 字段不全各有提示）。
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText("???");
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText(
    "试试西翼",
  );
  await expect(page.getByTestId("gallery-card-scn_end_b")).toContainText("???");
  await expect(page.getByTestId("gallery-card-scn_end_b")).toContainText(
    "另一条路还没走过",
  );
  await page.getByTestId("home-gallery-back").click();
  await expect(page.getByTestId("home-screen")).toBeVisible();
});

test("达成计数：到 A 记 1/2，到 B 记 2/2，重复到达 A 不重复计数", async ({
  page,
}) => {
  await openInjected(page, galleryProject("prj_gallery_count"));
  // 到达结局 A：角标 1 / 2（本次到达计入）。
  await reachEnding(page, "东翼");
  await expect(page.getByTestId("ending-title")).toContainText("终 · 东翼");
  await expect(page.getByTestId("ending-gallery-badge")).toHaveText(
    "图鉴已解锁 1 / 2",
  );
  // 图鉴浮层：A 已解锁（标题 + 简介）。
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_gallery").click();
  await expect(page.getByTestId("home-gallery-count")).toHaveText(
    "已解锁 1 / 2",
  );
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText(
    "雾散之终",
  );
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText(
    "你选择了东翼",
  );
  await page.getByTestId("home-gallery-back").click();
  // 到达结局 B：角标 2 / 2。
  await page.getByTestId("home-hotspot-m_start").click();
  await page.clock.runFor(7000);
  await page.locator(".game-options button").filter({ hasText: "西翼" }).click();
  await page.clock.runFor(6000);
  await expect(page.getByTestId("ending-gallery-badge")).toHaveText(
    "图鉴已解锁 2 / 2",
  );
  // 再次到达 A（结局 B 上直接「重新开始」再走东翼）：不重复计数（仍 2 / 2，
  // 达成记录保持两条且场景集合不变）。三期起「重新开始」有防误触 confirm。
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "重新开始", exact: true }).first().click();
  await page.clock.runFor(7000);
  await page.locator(".game-options button").filter({ hasText: "东翼" }).click();
  await page.clock.runFor(6000);
  await expect(page.getByTestId("ending-gallery-badge")).toHaveText(
    "图鉴已解锁 2 / 2",
  );
  const records = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)!),
    ENDINGS_KEY,
  );
  expect(records).toHaveLength(2);
  expect(new Set(records.map((r: { sceneId: string }) => r.sceneId))).toEqual(
    new Set(["scn_end_a", "scn_end_b"]),
  );
});

test("刷新后达成记录仍在（localStorage 持久）", async ({ page }) => {
  await openInjected(page, galleryProject("prj_gallery_persist"));
  await reachEnding(page, "东翼");
  await expect(page.getByTestId("ending-gallery-badge")).toHaveText(
    "图鉴已解锁 1 / 2",
  );
  await page.reload();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_gallery").click();
  await expect(page.getByTestId("home-gallery-count")).toHaveText(
    "已解锁 1 / 2",
  );
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText(
    "雾散之终",
  );
});

test("达成记录坏 JSON：不炸全局，合法记录照常可用", async ({ page }) => {
  // 混入一条非法记录（缺 hitAt）+ 一条合法的 A 记录：坏记录丢弃，好的生效。
  await page.addInitScript(
    ([key, raw, project, id]) => {
      localStorage.setItem("storycut.prototype.projects.v1", project!);
      sessionStorage.setItem("storycut.active", id!);
      localStorage.setItem(key!, raw!);
    },
    [
      ENDINGS_KEY,
      JSON.stringify([
        {
          projectId: "prj_gallery_bad",
          sceneId: "scn_end_a",
          hitAt: "2026-10-26T08:00:00.000Z",
        },
        { projectId: "prj_gallery_bad", sceneId: "scn_end_b" },
      ]),
      JSON.stringify([galleryProject("prj_gallery_bad")]),
      "prj_gallery_bad",
    ] as unknown as [string, string, string, string],
  );
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("home-hotspot-m_gallery").click();
  await expect(page.getByTestId("home-gallery-count")).toHaveText(
    "已解锁 1 / 2",
  );
  await expect(page.getByTestId("gallery-card-scn_end_a")).toContainText(
    "雾散之终",
  );
  await expect(page.getByTestId("gallery-card-scn_end_b")).toContainText("???");
});
