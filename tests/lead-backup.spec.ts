import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * 完整备份与文件菜单（wb/lead-backup-menu）。
 * 覆盖：导出勾选「包含媒体本体」生成 storycut-backup/1 单文件备份、
 * 首页导入备份恢复项目与媒体、编辑器「文件」菜单（保存/重命名/存为模板/导出）。
 * 与 docs/测试与验收用例.md 的映射：T-013 保存重开（跨浏览器迁移的备份恢复）。
 */

const ASSETS_DIR = path.resolve(
  process.cwd(),
  "fixtures/golden-door/assets",
);
const DOOR_MP4 = path.join(ASSETS_DIR, "ast_door.mp4");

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
const parseDownload = async (dl: { path: () => Promise<string> }) =>
  JSON.parse(readFileSync(await dl.path(), "utf8"));

test("导出完整备份：勾选媒体后下载 storycut-backup/1，媒体为 dataURL", async ({
  page,
}) => {
  await openDemo(page);
  // 导入一个真实媒体，保证 IndexedDB 里有可打包的本体。
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await expect(page.locator(".toast")).toContainText("已导入 1 个素材");

  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "导出原型 JSON" }).click();
  const toggle = page.getByTestId("backup-media-toggle");
  await expect(toggle).toBeVisible();
  // 未勾选：轻量 JSON（现有语义不回归）。
  const lightPromise = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "下载原型项目 JSON", exact: true })
    .click();
  const lightJson = await parseDownload(await lightPromise);
  expect(lightJson.scenes).toBeTruthy();
  expect(lightJson.media).toBeUndefined();

  // 勾选完整备份：按钮文案与文件结构变化，媒体为 dataURL。
  await toggle.check();
  await expect(
    page.getByRole("button", { name: "下载完整备份", exact: true }),
  ).toBeVisible();
  const fullPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载完整备份", exact: true }).click();
  const backup = await parseDownload(await fullPromise);
  expect(backup.format).toBe("storycut-backup/1");
  expect(backup.project.name).toBeTruthy();
  const mediaIds = Object.keys(backup.media ?? {});
  expect(mediaIds.length).toBeGreaterThan(0);
  expect(backup.media[mediaIds[0]].startsWith("data:")).toBe(true);
});

test("导入备份：项目与媒体恢复，落入最近项目首位", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await expect(page.locator(".toast")).toContainText("已导入 1 个素材");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "导出原型 JSON" }).click();
  await page.getByTestId("backup-media-toggle").check();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载完整备份", exact: true }).click();
  const download = await downloadPromise;
  const filePath = await download.path();

  // 关闭导出弹窗后回首页，导入刚下载的备份。
  await page.getByRole("button", { name: "返回编辑" }).click();
  await page.getByLabel("返回项目首页", { exact: true }).click();
  const before = await page.locator(".project-card").count();
  await page.getByTestId("import-backup-input").setInputFiles([filePath!]);
  await expect(page.locator(".toast")).toContainText("导入完成");
  const after = await page.locator(".project-card").count();
  expect(after).toBe(before + 1);
  const importedCard = page
    .locator(".project-card")
    .filter({ hasText: "· 导入" })
    .first();
  await expect(importedCard).toBeVisible();

  // 打开导入的项目：素材库包含备份里的素材（媒体经 IndexedDB 恢复）。
  await importedCard.click();
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("15");
});

test("文件菜单：重命名项目即时生效，菜单包含保存/存为模板/导出", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByTestId("file-menu").click();
  await expect(page.getByRole("menuitem", { name: "保存" })).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "重命名与描述" }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "存为模板" })).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "导出原型 JSON" }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "重命名与描述" }).click();
  const dialog = page.getByRole("dialog", { name: "重命名与描述" });
  const nameInput = dialog.getByLabel("项目名称", { exact: true });
  await expect(nameInput).not.toHaveValue("");
  await nameInput.fill("示例影游 · 改名版");
  await dialog.getByRole("button", { name: "保存名称" }).click();
  await expect(page.locator(".project-name")).toHaveText("示例影游 · 改名版");
  await expect(page.locator(".toast")).toContainText("项目已重命名");
});
