import { test, expect, type Page } from "@playwright/test";
import path from "node:path";

/**
 * 场景列表统一导入入口：视频与音频可混合选择，导入时按类型自动分流——
 * 视频逐个新建场景，音频进当前场景（混合批次的分流细节见 mixed-import.spec.ts）。
 * 与 docs/测试与验收用例.md 的映射：
 * - T-002 素材：场景列表与素材库复用同一套探测与素材记录构造，一次导入恰好一条撤销记录。
 * - T-004 时间轴：导入产出的片段字段与素材库点击添加完全一致。
 * - T-013 保存 / 撤销：视频导入建场景后，一步撤销同时回退场景、素材与片段。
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
/** 新建一个空项目（0 场景，0 条素材：新项目空白起步，不继承演示素材）。 */
const newProject = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill(name);
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
};
const assetCount = (page: Page) => page.locator(".library .panel-heading .muted");
const scenes = (page: Page) => page.locator(".scene-list-item");
const storedProject = (page: Page, name: string) =>
  page.evaluate((wanted) => {
    const projects = JSON.parse(
      localStorage.getItem("storycut.prototype.projects.v1") ?? "[]",
    );
    return projects.find((p: { name: string }) => p.name === wanted) ?? null;
  }, name);

test("R1 场景列表头部为单一「导入媒体」入口，与新增场景同排", async ({
  page,
}) => {
  await openDemo(page);
  const media = page.getByTestId("scene-import-media");
  await expect(media).toBeVisible();
  // 图标按钮：中文 aria-label，悬停提示沿用工具栏的 title 方案。
  await expect(media).toHaveAttribute("aria-label", "导入媒体");
  await expect(media).toHaveAttribute("title", "导入视频 / 图片 / 音频");
  // 入口与「新增场景」在场景列表头部的同一排。
  await expect(
    page.locator(".scene-list-heading .scene-list-actions > button"),
  ).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "新增场景", exact: true }).first(),
  ).toBeVisible();
  // 单一文件选择：视频与音频全格式（与素材库导入同口径），支持多选。
  const input = page.getByLabel("导入媒体文件");
  await expect(input).toHaveAttribute("multiple", "");
  await expect(input).toHaveAttribute(
    "accept",
    /^video\/\*,audio\/\*,\.mp4,/,
  );
});

test("R2 一次导入两个视频 = 两个场景，各含一条片段，素材 +2；一步撤销全回退", async ({
  page,
}) => {
  await openDemo(page);
  await expect(scenes(page)).toHaveCount(18);
  await expect(assetCount(page)).toHaveText("14");

  await page.getByLabel("导入媒体文件").setInputFiles([DOOR_MP4, LEAVE_MP4]);

  // 每个文件建一个场景：名称 = 文件名去扩展名，追加在列表末尾。
  await expect(scenes(page)).toHaveCount(20);
  await expect(assetCount(page)).toHaveText("16");
  const door = scenes(page).filter({ hasText: "ast_door" });
  const leave = scenes(page).filter({ hasText: "ast_leave" });
  await expect(door).toHaveCount(1);
  await expect(leave).toHaveCount(1);
  await expect(scenes(page).last()).toContainText("ast_leave");
  // 导入完成选中新批次第一个场景，previewMs 归零。
  await expect(page.locator(".scene-list-item.active")).toContainText("ast_door");
  await expect(page.getByTestId("preview-time")).toHaveText("00:00.000");
  await expect(door).toContainText("6.0 秒");

  // 新场景都只含一条视频片段，且是导入的素材本身。
  await expect(
    page.getByRole("button", { name: "视频片段 ast_door.mp4", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".timeline-clip.video-clip")).toHaveCount(1);
  await leave.click();
  await expect(
    page.getByRole("button", { name: "视频片段 ast_leave.mp4", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".timeline-clip.video-clip")).toHaveCount(1);

  // 一次导入 = 一条撤销记录：撤销一步，场景、素材、片段一起消失。
  await page.keyboard.press("Control+z");
  await expect(scenes(page)).toHaveCount(18);
  await expect(assetCount(page)).toHaveText("14");
  await expect(
    page.getByRole("button", { name: "视频片段 ast_door.mp4", exact: true }),
  ).toHaveCount(0);
});

test("R2 非媒体文件被跳过并 toast 汇总，不影响场景列表", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("导入媒体文件").setInputFiles([
    { name: "readme.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
  ]);
  const toast = page.locator(".toast");
  await expect(toast).toContainText("跳过 1 个文件");
  await expect(toast).toContainText("readme.txt");
  // 探测失败不建场景、不新增素材。
  await expect(scenes(page)).toHaveCount(18);
  await expect(assetCount(page)).toHaveText("14");
});

test("R1 空态「导入媒体创建第一个场景」触发与 R2 相同的流程", async ({
  page,
}) => {
  await newProject(page, "空态导入");
  await expect(scenes(page)).toHaveCount(0);
  await expect(assetCount(page)).toHaveText("0");

  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: "导入媒体创建第一个场景", exact: true })
    .click();
  await chooser.then((fc) => fc.setFiles(DOOR_MP4));

  await expect(scenes(page)).toHaveCount(1);
  // 原本无场景：入口规则沿用 addScene（唯一场景成为入口）。
  await expect(scenes(page).first()).toContainText("ast_door");
  await expect(scenes(page).first()).toContainText("入口");
  await expect(assetCount(page)).toHaveText("1");
  await expect(
    page.getByRole("button", { name: "视频片段 ast_door.mp4", exact: true }),
  ).toBeVisible();
});

test("R3 只选音频且无场景：分流时给出引导提示，不建空场景", async ({ page }) => {
  await newProject(page, "音频守卫");
  await expect(scenes(page)).toHaveCount(0);
  await page.getByLabel("导入媒体文件").setInputFiles([AMBIENCE_WAV]);
  await expect(page.locator(".toast")).toContainText(
    "请先新增一个场景，再添加素材。",
  );
  await expect(assetCount(page)).toHaveText("0");
  await expect(scenes(page)).toHaveCount(0);
});

test("R3 音频导入进当前场景，片段字段与素材库路径一致，上限为八条", async ({
  page,
}) => {
  await newProject(page, "音频导入");
  await page
    .getByRole("button", { name: "新增场景", exact: true })
    .last()
    .click();
  await expect(scenes(page)).toHaveCount(1);

  // 场景列表入口：导入音频 → 素材登记 + 片段入轨，一次完成。
  await page.getByLabel("导入媒体文件").setInputFiles([AMBIENCE_WAV]);
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(1);

  // 素材库路径：把同一批导入得到的素材点击添加到当前场景，作为对照。
  await page.getByRole("button", { name: "音频", exact: true }).click();
  await page
    .getByRole("button", { name: "添加素材 ast_ambience.wav", exact: true })
    .click();
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(2);
  // 素材库添加走 edit()（只改内存），保存后才落库，因此先保存再读持久化数据。
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();

  const project = (await storedProject(page, "音频导入")) as {
    assets: Array<{ id: string; name: string }>;
    scenes: Array<{ audios: Array<Record<string, unknown>> }>;
  };
  const audios = project.scenes[0].audios;
  expect(audios).toHaveLength(2);
  // 片段结构（换算与默认音量）必须完全一致：第二条跨泳道落 A2 起点 0，
  // 两条各自引用一条同名素材记录。
  const shape = (a: Record<string, unknown>) => ({
    startMs: a.startMs,
    inMs: a.inMs,
    outMs: a.outMs,
    volume: a.volume,
  });
  expect(shape(audios[0])).toEqual(shape(audios[1]));
  expect(shape(audios[0])).toEqual({
    startMs: 0,
    inMs: 0,
    outMs: 6000,
    volume: 0.25,
  });
  for (const a of audios) {
    const asset = project.assets.find((x) => x.id === a.assetId);
    expect(asset?.name).toBe("ast_ambience.wav");
  }

  // 再一批导入六条到八条（跨泳道自动腾挪），随后第 9 条被上限拦截。
  await page
    .getByLabel("导入媒体文件")
    .setInputFiles([AMBIENCE_WAV, AMBIENCE_WAV, AMBIENCE_WAV, AMBIENCE_WAV, AMBIENCE_WAV, AMBIENCE_WAV]);
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(8);
  await page.getByLabel("导入媒体文件").setInputFiles([AMBIENCE_WAV]);
  await expect(page.locator(".toast")).toContainText(
    "音频未导入：每个场景最多 8 条音频片段。",
  );
  await expect(page.locator(".timeline-clip.audio-clip")).toHaveCount(8);
});

test("R1 导入进行中入口禁用并显示「导入中…」状态", async ({ page }) => {
  // 让媒体探测一直挂起：稳定观察导入中的按钮状态，而不是碰运气抓时间窗。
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
  await page.getByLabel("导入媒体文件").setInputFiles([DOOR_MP4]);
  await expect(media).toBeDisabled();
  await expect(media).toHaveAttribute("title", "导入中…");
  await expect(media).toHaveAttribute("aria-busy", "true");

  // 探测超时（10s）后导入结束，按钮恢复可用（导入失败不影响后续使用）。
  await expect(media).toBeEnabled({ timeout: 20000 });
  await expect(media).toHaveAttribute("title", "导入视频 / 图片 / 音频");
});
