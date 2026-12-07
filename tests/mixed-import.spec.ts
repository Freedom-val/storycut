import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * 场景列表混合导入：单一「导入媒体」入口一次可选视频 + 音频，按类型自动分流——
 * 视频逐个新建场景、音频进当前场景（守卫在分流时校验，不整批失败）。
 * 与 docs/测试与验收用例.md 的映射：
 * - T-002 素材：混合批共用一次探测与一次 commitAssets，一次导入恰好一条撤销记录。
 * - T-013 保存 / 撤销：一步撤销同时回退混合批建出的场景、素材与音频片段。
 * 素材为 fixtures/golden-door/assets/ 下的真实媒体（与 assets.spec.ts 相同）。
 */

const ASSETS_DIR = path.resolve(
  process.cwd(),
  "fixtures/golden-door/assets",
);
const DOOR_MP4 = path.join(ASSETS_DIR, "ast_door.mp4");
const LEAVE_MP4 = path.join(ASSETS_DIR, "ast_leave.mp4");
const AMBIENCE_WAV = path.join(ASSETS_DIR, "ast_ambience.wav");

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
const newProject = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill(name);
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
};
const assetCount = (page: Page) => page.locator(".library .panel-heading .muted");
const scenes = (page: Page) => page.locator(".scene-list-item");
const mediaInput = (page: Page) => page.getByLabel("导入媒体文件");
const doorScene = (page: Page) => scenes(page).filter({ hasText: "开场" });

test("混合批 2 视频 + 1 音频：两个新场景、原场景音频轨 +1、素材 +3，一次撤销全回退", async ({
  page,
}) => {
  await openDemo(page);
  // 当前场景固定为「开场」：演示项目中它自带 1 条音频片段。
  await doorScene(page).first().click();
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(1);

  await mediaInput(page).setInputFiles([DOOR_MP4, LEAVE_MP4, AMBIENCE_WAV]);

  await expect(scenes(page)).toHaveCount(20);
  await expect(assetCount(page)).toHaveText("17");
  const toast = page.locator(".toast");
  await expect(toast).toContainText("已导入 2 个视频（各建一个场景）、1 段音频");
  // 导入完成选中新批次第一个场景。
  await expect(page.locator(".scene-list-item.active")).toContainText("ast_door");
  // 音频落在导入前的当前场景（开场）：切回确认音频轨 1 → 2。
  await doorScene(page).first().click();
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(2);

  // 一次导入 = 一条撤销记录：混合批整体回退（场景、素材、音频片段一起消失）。
  await page.keyboard.press("Control+z");
  await expect(scenes(page)).toHaveCount(18);
  await expect(assetCount(page)).toHaveText("14");
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(1);
});

test("只选音频且无场景：toast 引导且不建空场景", async ({ page }) => {
  await newProject(page, "混合音频守卫");
  await expect(scenes(page)).toHaveCount(0);
  await mediaInput(page).setInputFiles([AMBIENCE_WAV]);
  await expect(page.locator(".toast")).toContainText(
    "请先新增一个场景，再添加素材。",
  );
  await expect(scenes(page)).toHaveCount(0);
  await expect(assetCount(page)).toHaveText("0");
});

test("音频达八条上限的混合批：视频照常导入，音频被分流拦截并说明", async ({
  page,
}) => {
  await openDemo(page);
  await doorScene(page).first().click();
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(1);
  // 从素材库再补七条音频，把当前场景推到八条上限（演示音频素材有两个，循环添加；
  // 泳道版式下 first-fit 落位自动腾挪到各条泳道与空隙）。
  await page.getByRole("button", { name: "音频", exact: true }).click();
  for (let i = 0; i < 7; i++) {
    await page
      .getByRole("button", { name: "添加素材 环境音.wav", exact: true })
      .click();
    await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(2 + i);
  }

  await mediaInput(page).setInputFiles([LEAVE_MP4, AMBIENCE_WAV]);
  await expect(scenes(page)).toHaveCount(19);
  // 音频被守卫拦截：不登记素材、不入轨，只有视频落地。
  await expect(assetCount(page)).toHaveText("15");
  const toast = page.locator(".toast");
  await expect(toast).toContainText("已导入 1 个视频并新建 1 个场景");
  await expect(toast).toContainText(
    "音频未导入：每个场景最多 8 条音频片段。",
  );
  // 导入后选中的是新场景（无音频轨）；切回「开场」确认音频片段数仍为八条。
  await doorScene(page).first().click();
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(8);
});

test("空态新入口「导入媒体创建第一个场景」可用", async ({ page }) => {
  await newProject(page, "混合空态");
  await expect(scenes(page)).toHaveCount(0);
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("scene-import-media-empty").click();
  await chooser.then((fc) => fc.setFiles(DOOR_MP4));
  await expect(scenes(page)).toHaveCount(1);
  await expect(scenes(page).first()).toContainText("ast_door");
  await expect(scenes(page).first()).toContainText("入口");
  await expect(assetCount(page)).toHaveText("1");
});

test("假扩展文件被跳过并汇总 toast，同批真实媒体照常导入", async ({ page }) => {
  await openDemo(page);
  // setInputFiles 不允许路径与 buffer 混用：真实媒体同样读为 buffer 保持一批。
  await mediaInput(page).setInputFiles([
    {
      name: "ast_door.mp4",
      mimeType: "video/mp4",
      buffer: readFileSync(DOOR_MP4),
    },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
  ]);
  await expect(scenes(page)).toHaveCount(19);
  await expect(assetCount(page)).toHaveText("15");
  const toast = page.locator(".toast");
  await expect(toast).toContainText("已导入 1 个视频并新建 1 个场景");
  await expect(toast).toContainText("跳过 1 个文件");
  await expect(toast).toContainText("notes.txt");
});

test("导入进行中入口禁用并标记 aria-busy", async ({ page }) => {
  // 让媒体探测一直挂起：稳定观察导入中的按钮状态（完整恢复流程见 scene-import.spec）。
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src",
    );
    const getter = descriptor?.get;
    if (!getter) return;
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      configurable: true,
      get: getter,
      set: () => {
        /* 吞掉赋值：既不触发 loadedmetadata，也不触发 error */
      },
    });
  });
  await page.reload();
  await openDemo(page);

  const media = page.getByTestId("scene-import-media");
  await expect(media).toBeEnabled();
  await mediaInput(page).setInputFiles([DOOR_MP4]);
  await expect(media).toBeDisabled();
  await expect(media).toHaveAttribute("aria-busy", "true");
  await expect(media).toHaveAttribute("title", "导入中…");
});
