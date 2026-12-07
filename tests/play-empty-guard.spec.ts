import { test, expect, type Page } from "@playwright/test";
import { demoProject, newProject } from "../src/model";
import { startRun, tickRun, choose, NO_PLAYABLE_SCENE } from "../src/runtime";

/**
 * 空项目试玩守卫（fix/play-empty-guard）。
 * - startRun 对空场景数组 / 入口指向不存在场景返回结构化 error 运行态，
 *   文案固定为 NO_PLAYABLE_SCENE，不抛异常、不改写项目；
 * - 跳转 / 推进遇到悬空场景同样兜底为 error 态（不抛异常）；
 * - 编辑器内试玩入口不再被「入口缺失」阻断：空白新项目点「试玩」直接进入
 *   PLAYBACK ERROR 浮层（pageerror 为 0），「返回编辑器」可退出；
 * - 首页「试玩调试」磁贴行为不变（tile-landing.spec.ts 已覆盖，零回归）。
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

test("单元：空场景数组 startRun 返回 error 态，文案引导先建场景", () => {
  const p = newProject("空项目-A");
  const r = startRun(p);
  expect(r.status).toBe("error");
  expect(r.ending).toBe(NO_PLAYABLE_SCENE);
  expect(r.ending).toBe("项目没有可播放的场景：请先新增场景并设为入口。");
  // 运行错误落入事件流，供时间轴调试面板回放。
  expect(r.events).toHaveLength(1);
  expect(r.events[0]).toMatchObject({ type: "运行错误", detail: r.ending });
});

test("单元：入口指向不存在场景 startRun 返回 error 态，不抛异常", () => {
  const p = structuredClone(demoProject());
  p.entry = "scn_ghost";
  const before = structuredClone(p);
  const r = startRun(p);
  expect(r.status).toBe("error");
  expect(r.ending).toBe(NO_PLAYABLE_SCENE);
  // 不产生部分副作用：项目本身不被改写。
  expect(p).toEqual(before);
});

test("单元：推进遇悬空场景兜底 error 态；选择遇悬空场景整体拒绝", () => {
  const p = structuredClone(demoProject());
  // 跳转目标缺失：S1 播完按 completion.jump 进入不存在的场景 → error。
  const road = p.scenes.find((s) => s.id === "scn_road")!;
  road.completion = { type: "jump", target: "scn_ghost" };
  const t = tickRun(p, startRun(p), 30000);
  expect(t.status).toBe("error");
  expect(t.ending).toBe("场景不存在（SCENE_NOT_FOUND）");
  // 运行态场景悬空：choose 找不到场景时原样返回（no-op），不抛异常。
  const dangling = {
    ...startRun(demoProject()),
    status: "choice" as const,
    choiceId: "chc_ghost",
  };
  expect(choose(p, dangling, "bra_ghost")).toBe(dangling);
});

test("UI：空白项目点「试玩」进 PLAYBACK ERROR 浮层，可返回编辑器", async ({
  page,
}) => {
  await page.locator(".new-project-card").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("项目名称").fill("空项目试玩守卫");
  await dialog.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.locator(".editor-empty")).toBeVisible();
  // 编辑器内试玩入口：入口缺失不弹诊断面板拦截，直接进入试玩。
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByText("PLAYBACK ERROR")).toBeVisible();
  await expect(page.getByTestId("ending-title")).toHaveText(
    "项目没有可播放的场景：请先新增场景并设为入口。",
  );
  // 浮层「返回编辑器」可退出试玩，回到编辑器空态。
  await page.getByRole("button", { name: /返回编辑器/ }).click();
  await expect(page.locator(".editor-empty")).toBeVisible();
});
