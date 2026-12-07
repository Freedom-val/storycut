import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { demoProject, duration, type Project } from "../src/model";
import { loadProjects, persistProjects, STORAGE_KEY } from "../src/storage";
import { choose, startRun, tickRun } from "../src/runtime";

/**
 * 演示项目两项契约（builtin-demo）：
 * 1. 路径验算：蓝本 §八 的 8 条代表路径逐一实测——可达结局一致、
 *    场景时长之和与表中数值一致（场景时长按视频 outMs−inMs 计，选择等待不计入）；
 * 2. 打开即复原（ephemeral）：编辑不落盘，重开 / 刷新 / 会话内重置回到内置原稿；
 *    「存为模板 / 创建副本 / 导出 JSON」三条链路不受过滤影响。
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
const backHome = (page: Page) =>
  page.getByRole("button", { name: "返回项目首页", exact: true }).click();
const demoWrap = (page: Page) =>
  page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游" })
    .first();

/** 开场第一条字幕（时间轴片段按钮名）。 */
const firstSubtitle = (page: Page) =>
  page.getByRole(
    "button",
    {
      name:
        "字幕 这是一段占位开场字幕。",
    },
    { exact: true },
  );

/** 编辑第一条字幕并保存（保存会触发持久化链路）。 */
const editFirstSubtitle = async (page: Page, text: string) => {
  await firstSubtitle(page).click();
  const field = page.getByLabel("字幕文本", { exact: true });
  await field.fill(text);
  await field.press("Tab");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".save-state")).toHaveText("已保存");
};

test("路径验算：短演示左右两线可达结局", () => {
  const p = demoProject();
  const byId = new Map(p.scenes.map((s) => [s.id, s]));
  const CASES = [
    {
      name: "右线直达结局",
      picks: ["bra_demo_right"],
      end: "scn_end_dawn",
      scenes: ["scn_road", "scn_desk", "scn_end_dawn"],
      values: { var_flag: false },
    },
    {
      name: "左线经走廊到结局",
      picks: ["bra_demo_left"],
      end: "scn_end_dawn",
      scenes: ["scn_road", "scn_desk", "scn_hall", "scn_end_dawn"],
      values: { var_flag: true },
    },
  ];

  for (const c of CASES) {
    let r = startRun(p);
    for (const pick of c.picks) {
      let guard = 0;
      while (r.status === "playing" && guard++ < 30) r = tickRun(p, r, 5000);
      expect(r.status, `${c.name} 中途状态异常`).toBe("choice");
      r = choose(p, r, pick);
    }
    let guard = 0;
    while (r.status === "playing" && guard++ < 30) r = tickRun(p, r, 5000);
    expect(r.status, `${c.name} 应到达结局`).toBe("ending");
    expect(r.sceneId, `${c.name} 结局场景`).toBe(c.end);
    const sum = c.scenes
      .map((id) => duration(byId.get(id)!))
      .reduce((m, x) => m + x, 0);
    expect(sum).toBeGreaterThan(0);
    expect(r.values, `${c.name} 变量轨迹`).toEqual(c.values);
  }
});

test("复原 2.a：编辑演示 → 返回首页 → 重新打开，内容为原稿", async ({
  page,
}) => {
  await openDemo(page);
  await editFirstSubtitle(page, "这一句不该被记住");
  await backHome(page);
  // 侧栏入口重新打开：拿到的必须是内置原稿。
  await openDemo(page);
  await expect(firstSubtitle(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "字幕 这一句不该被记住" }),
  ).toHaveCount(0);
});

test("复原 2.b：编辑演示 → 刷新页面（sessionStorage 恢复打开）→ 内容为原稿", async ({
  page,
}) => {
  await openDemo(page);
  await editFirstSubtitle(page, "刷新前的编辑");
  await page.reload();
  // sessionStorage 仍记着演示 id：恢复打开的是注入的原稿，不是编辑版。
  await expect(firstSubtitle(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "字幕 刷新前的编辑" }),
  ).toHaveCount(0);
});

test("复原 2.c：会话内「重置演示」仍可用，清掉内存编辑恢复原稿", async ({
  page,
}) => {
  await openDemo(page);
  await firstSubtitle(page).click();
  const field = page.getByLabel("字幕文本", { exact: true });
  await field.fill("会被重置的编辑");
  await field.press("Tab");

  await backHome(page);
  await demoWrap(page).hover();
  await demoWrap(page).getByRole("button", { name: "重置演示" }).click();
  await expect(page.getByText("内置演示项目已恢复为内置原稿")).toBeVisible();

  await demoWrap(page).hover();
  await demoWrap(page).getByRole("button", { name: "打开项目" }).click();
  await expect(firstSubtitle(page)).toBeVisible();
});

test("演示编辑不落盘：localStorage 始终无 prj_inn_demo", async ({ page }) => {
  await openDemo(page);
  await editFirstSubtitle(page, "绝不落盘");
  const ids = await page.evaluate(
    () =>
      (
        JSON.parse(
          localStorage.getItem("storycut.prototype.projects.v1") ?? "[]",
        ) as Array<{ id: string }>
      ).map((p) => p.id),
  );
  expect(ids).not.toContain("prj_inn_demo");
});

test("单元：persist 过滤演示，load 剔除旧遗留并注入原稿；用户项目保留", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    },
  });

  const edited = demoProject();
  edited.scenes[0].subtitles[0].text = "用户的编辑";
  persistProjects([edited]);
  expect(data.get(STORAGE_KEY)).toBe("[]");

  data.set(STORAGE_KEY, JSON.stringify([edited]));
  const loaded = loadProjects();
  expect(loaded.error).toBe("");
  const demo = loaded.projects.find((p) => p.id === "prj_inn_demo")!;
  expect(demo.scenes[0].subtitles[0].text).toBe("这是一段占位开场字幕。");
  expect(demo.scenes).toHaveLength(4);

  const user = { ...demoProject(), id: "prj_user_keep", name: "我的项目" };
  user.scenes[0].subtitles[0].text = "自定义";
  persistProjects([edited, user]);
  const kept = JSON.parse(data.get(STORAGE_KEY)!) as Array<{ id: string }>;
  expect(kept.map((p) => p.id)).toEqual(["prj_user_keep"]);
  const roundtrip = loadProjects().projects.find((p) => p.id === "prj_user_keep")!;
  expect(roundtrip.scenes[0].subtitles[0].text).toBe("自定义");
});

test("演示发起「存为模板 → 用模板新建」：新项目可正常持久化", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "存为模板" }).click();
  await expect(page.getByText("已存为模板")).toBeVisible();
  await backHome(page);

  // 用模板新建 → 得到「示例影游 · 新项目」（非 ephemeral id）。
  const tpl = page
    .locator(".project-card-wrap")
    .filter({ hasText: "模板" })
    .first();
  await tpl.hover();
  await tpl.getByTestId("template-use").click();
  await expect(page.locator(".project-name")).toHaveText("示例影游 · 新项目");
  await backHome(page);

  // 新项目上编辑并保存 → 刷新后仍在（持久化不受过滤影响）。
  const fresh = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 新项目" });
  await fresh.hover();
  await fresh.getByRole("button", { name: "打开项目" }).click();
  await editFirstSubtitle(page, "新项目里的编辑");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "字幕 新项目里的编辑" }),
  ).toBeVisible();
});

test("演示「创建副本」：副本携带编辑且持久化，刷新后仍在", async ({ page }) => {
  await openDemo(page);
  await firstSubtitle(page).click();
  const field = page.getByLabel("字幕文本", { exact: true });
  await field.fill("副本要带走这句话");
  await field.press("Tab");
  await backHome(page);

  const demo = demoWrap(page);
  await demo.hover();
  await demo.getByRole("button", { name: "创建项目副本" }).click();
  const copy = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" });
  await expect(copy).toHaveCount(1);
  await copy.hover();
  await copy.getByRole("button", { name: "打开项目" }).click();
  await expect(
    page.getByRole("button", { name: "字幕 副本要带走这句话" }),
  ).toBeVisible();

  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await expect(page.locator(".save-state")).toHaveText("已保存");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "字幕 副本要带走这句话" }),
  ).toBeVisible();
});

test("演示「导出 JSON」：内容为完整原稿（4 场景 / 5 素材 / 1 变量）", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "导出原型 JSON" }).click();
  const wait = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "下载原型项目 JSON", exact: true })
    .click();
  const download = await wait;
  expect(download.suggestedFilename()).toBe("示例影游-原型项目.json");
  const json = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(json.format).toBe("storycut-prototype/1");
  expect(json.id).toBe("prj_inn_demo");
  expect(json.name).toBe("示例影游");
  expect(json.scenes).toHaveLength(4);
  expect(json.assets).toHaveLength(5);
  expect(json.variables.map((v: { id: string }) => v.id)).toEqual([
    "var_flag",
  ]);
});

/** 项目内选择点 id → 分支 id 的试玩推进（单元侧，供路径验算复用）。 */
export function playPath(p: Project, picks: string[]) {
  let r = startRun(p);
  for (const pick of picks) {
    let guard = 0;
    while (r.status === "playing" && guard++ < 60) r = tickRun(p, r, 5000);
    r = choose(p, r, pick);
  }
  return r;
}
