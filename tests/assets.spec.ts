import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * 素材库：本地导入、删改、搜索。
 * 与 docs/测试与验收用例.md 的映射：
 * - T-002 素材：导入 → 就绪记录 / 非法媒体不产生就绪记录（本轮为浏览器原型，
 *   只探测真实文件的容器时长与一帧画面，不复制文件、不校验散列）。
 * - T-003 场景：删除引用保护（原型的引用保护在 UI 层即时阻止并说明来源场景）。
 * - T-013 保存重开：改名 / 导入后的持久化。
 * 原型试玩仍是模拟媒体时钟，用例只区分「真实文件探测」与「模拟播放」，
 * 不承诺真实播放。
 */

const ASSETS_DIR = path.resolve(
  process.cwd(),
  "fixtures/golden-door/assets",
);
const DOOR_MP4 = path.join(ASSETS_DIR, "ast_door.mp4");
const AMBIENCE_WAV = path.join(ASSETS_DIR, "ast_ambience.wav");
/** 播放器播放的是模拟时钟；这里读的是真实文件的容器时长（毫秒）。 */
const DOOR_MS = 6000;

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
const row = (page: Page, text: string) =>
  page.locator(".asset-row").filter({ hasText: text });
const storedProjects = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(localStorage.getItem("storycut.prototype.projects.v1") ?? "[]"),
  );
/**
 * 演示项目打开即复原（编辑不落盘）：需要「编辑/导入 → 刷新仍保持」的用例
 * 改在演示副本上执行——副本是新 id 项目，持久化行为与普通项目一致。
 */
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
  await expect(page.locator(".project-name")).toHaveText("示例影游 · 副本");
};

test("R1 导入真实视频与音频：列表出现、时长正确、可搜索、重载后仍在", async ({
  page,
}) => {
  await openDemoCopy(page);
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("14");

  await page
    .getByLabel("导入素材文件")
    .setInputFiles([DOOR_MP4, AMBIENCE_WAV]);

  // 视频落在当前「视频」tab，音频需要切到「音频」tab 才可见。
  await expect(row(page, "ast_door.mp4")).toBeVisible();
  await expect(row(page, "ast_door.mp4")).toContainText("本地导入");
  await expect(row(page, "ast_door.mp4")).toContainText("6.0s");
  await expect(row(page, "ast_ambience.wav")).toHaveCount(0);
  await page.getByRole("button", { name: "音频", exact: true }).click();
  await expect(row(page, "ast_ambience.wav")).toBeVisible();
  await expect(row(page, "ast_ambience.wav")).toContainText("本地导入");
  await expect(row(page, "ast_ambience.wav")).toContainText("6.0s");
  await page.getByRole("button", { name: "视频", exact: true }).click();

  // 计数在导入后立即更新。
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("16");

  // 缩略图是高度受限的 JPEG dataURL，不是原始文件（读自落盘的副本记录）。
  const projects = (await storedProjects(page)) as Array<{
    id: string;
    assets: Array<Record<string, unknown>>;
  }>;
  const copyProject = projects.find(
    (p) => p.id !== "prj_inn_demo",
  )!;
  const imported = copyProject.assets.find(
    (a) => a.name === "ast_door.mp4",
  )!;
  expect(Number.isInteger(imported.durationMs)).toBe(true);
  expect(Math.abs(Number(imported.durationMs) - DOOR_MS)).toBeLessThanOrEqual(
    120,
  );
  expect(imported.source).toBe("ast_door.mp4");
  expect(imported.art).toBeUndefined();
  const thumb = imported.thumb as string;
  expect(thumb.startsWith("data:image/jpeg;base64,")).toBe(true);
  expect(thumb.length).toBeLessThan(120 * 1024);
  // 缩略图是真实的视频帧，且高度受限（源素材是 1920×1080）。
  const size = await page.evaluate(async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  }, thumb);
  expect(size.height).toBe(180);
  expect(size.width).toBe(320);

  // 导入素材能搜索、能添加到场景。
  await page.getByLabel("搜索素材", { exact: true }).fill("ast_door");
  await expect(row(page, "ast_door.mp4")).toHaveCount(1);
  await page.getByLabel("搜索素材", { exact: true }).fill("");
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "视频片段 ast_door.mp4", exact: true }),
  ).toBeVisible();

  // 重载后元数据仍在（导入即写入 localStorage）。
  await page.reload();
  await expect(row(page, "ast_door.mp4")).toBeVisible();
  await expect(row(page, "ast_door.mp4")).toContainText("本地导入");
});

test("R1 跳过非媒体与损坏文件，不影响同批其他文件", async ({ page }) => {
  await openDemo(page);
  const door = await readFile(DOOR_MP4);
  await page.getByLabel("导入素材文件").setInputFiles([
    { name: "readme.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    {
      name: "broken.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("this is not a video file"),
    },
    { name: "ast_door.mp4", mimeType: "video/mp4", buffer: door },
  ]);
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("跳过 2 个文件");
  await expect(alert).toContainText("readme.txt");
  await expect(alert).toContainText("不是支持的视频、音频或图片格式");
  await expect(alert).toContainText("broken.mp4");
  await expect(alert).toContainText("已导入 1 个素材");
  await expect(row(page, "ast_door.mp4")).toBeVisible();
  await expect(row(page, "ast_door.mp4")).toContainText("6.0s");
  // 时间轴仍是模拟播放：预览与试玩不读取真实媒体。
  await expect(page.locator(".preview-mode")).toHaveText("演示播放");
});

test("R1 拖拽文件到素材库面板同样可以导入", async ({ page }) => {
  await openDemo(page);
  const base64 = (await readFile(DOOR_MP4)).toString("base64");
  await page.evaluate((b64) => {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1)
      bytes[i] = binary.charCodeAt(i);
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([bytes], "drop_door.mp4", { type: "video/mp4" }),
    );
    document
      .querySelector(".library")!
      .dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
  }, base64);
  await expect(row(page, "drop_door.mp4")).toBeVisible();
  await expect(row(page, "drop_door.mp4")).toContainText("6.0s");
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("15");
});

test("R2 被引用的素材阻止删除并说明来源；未引用素材确认后删除", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole("button", { name: "音频", exact: true }).click();
  const ambience = row(page, "环境音.wav");
  await ambience.hover();
  await page
    .getByRole("button", { name: "删除素材 环境音.wav", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("不能删除");
  await expect(page.getByRole("alert")).toContainText("仍被 13 个场景引用");
  await expect(page.getByRole("alert")).toContainText("分支点");
  // 未被确认删除：条目仍在，且没有弹出确认框。
  await expect(row(page, "环境音.wav")).toBeVisible();
  await expect(page.locator(".modal")).toHaveCount(0);

  await page.getByRole("button", { name: "视频", exact: true }).click();
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  const imported = row(page, "ast_door.mp4");
  await expect(imported).toBeVisible();
  // 演示项目打开即复原：整个列表落盘，但 ephemeral 的演示本体不进入存储。
  const stored = (await storedProjects(page)) as Array<{ id: string }>;
  expect(stored.some((p) => p.id === "prj_inn_demo")).toBe(false);
  await imported.hover();
  await page
    .getByRole("button", { name: "删除素材 ast_door.mp4", exact: true })
    .click();
  await expect(page.locator(".modal")).toContainText("将从素材库移除");
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(imported).toHaveCount(0);
  await expect(page.locator(".library .panel-heading .muted")).toHaveText("14");
  // 删除只影响当前会话的演示内存态；落盘列表里本就没有演示条目。
  const afterDelete = (await storedProjects(page)) as Array<{ id: string }>;
  expect(afterDelete.some((p) => p.id === "prj_inn_demo")).toBe(false);
});

test("R2 重命名 trim 后非空才生效，并即时持久化", async ({ page }) => {
  await openDemoCopy(page);
  await row(page, "分支点.mp4").hover();
  await page
    .getByRole("button", { name: "重命名素材 分支点.mp4", exact: true })
    .click();
  const input = page.getByLabel("素材新名称", { exact: true });
  await expect(input).toHaveValue("分支点.mp4");
  await input.fill("   ");
  await page.getByRole("button", { name: "确认重命名", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("不能为空");
  await expect(input).toBeVisible();

  await input.fill("  前台空镜.mp4  ");
  await page.getByRole("button", { name: "确认重命名", exact: true }).click();
  await expect(row(page, "前台空镜.mp4")).toBeVisible();
  await expect(row(page, "分支点.mp4")).toHaveCount(0);
  // 片段按素材 ID 关联：改名后切换到引用它的场景，片段标签同步更新。
  await page
    .locator(".scene-list-item")
    .filter({ hasText: "分支点" })
    .click();
  await expect(
    page.getByRole("button", { name: "视频片段 前台空镜.mp4", exact: true }),
  ).toBeVisible();
  const copy = (await storedProjects(page)) as Array<{
    id: string;
    assets: Array<Record<string, unknown>>;
  }>;
  const copyProject = copy.find(
    (p) => p.id !== "prj_inn_demo",
  )!;
  expect(
    (copyProject.assets.find((a) => a.id === "ast_desk") as { name: string })
      .name,
  ).toBe("前台空镜.mp4");

  await page.reload();
  await expect(row(page, "前台空镜.mp4")).toBeVisible();
});

test("R3 搜索按名称子串并 trim，与 tab 叠加，无结果保留空态", async ({
  page,
}) => {
  await openDemo(page);
  const search = page.getByLabel("搜索素材", { exact: true });
  await search.fill("雾夜");
  await expect(row(page, "开场.mp4")).toHaveCount(1);
  await expect(row(page, "分支点.mp4")).toHaveCount(0);
  // trim：前后空白不影响匹配。
  await search.fill("   无人   ");
  await expect(row(page, "分支点.mp4")).toHaveCount(1);
  // 与类型 tab 叠加：音频 tab 下没有视频素材。
  await page.getByRole("button", { name: "音频", exact: true }).click();
  await expect(page.locator(".asset-row")).toHaveCount(0);
  await expect(page.getByText("没有找到匹配素材")).toBeVisible();
  await page.getByRole("button", { name: "视频", exact: true }).click();
  await search.fill("不存在的素材");
  await expect(page.locator(".asset-row")).toHaveCount(0);
  await expect(page.getByText("没有找到匹配素材")).toBeVisible();
});

test("R1 导入视频添加到场景后，预览与时间轴显示该素材画面而非演示插画", async ({
  page,
}) => {
  await openDemo(page);
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await row(page, "ast_door.mp4").waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  // 演示片段区间（开场 0–28000ms）+ 导入片段追加其后。
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  const screen = page.locator(".preview-screen > .scene-art");

  // 演示片段区间：仍然是演示插画，文案不回归。
  await ruler.click({ position: { x: box.width * 0.25, y: 10 } });
  await expect(screen).toHaveAttribute(
    "aria-label",
    "开场，统一演示场景插画",
  );
  await expect(page.locator(".preview-screen > .screen-label")).toHaveText(
    "演示素材",
  );
  await expect(page.locator(".preview-mode")).toHaveText("演示播放");

  // 导入片段区间：显示导入素材自己的画面，并如实标注是真实播放。
  await ruler.click({ position: { x: box.width * 0.85, y: 10 } });
  await expect(screen).toHaveJSProperty("tagName", "VIDEO");
  await expect(screen).toHaveAttribute("src", /^blob:/);
  await expect(page.locator(".preview-screen > .screen-label")).toHaveText(
    "本地导入素材 · 真实播放",
  );
  await expect(page.locator(".preview-mode")).toHaveText("真实媒体播放");
  // 时间轴帧仍是导入时截取的静态缩略图，不额外解码视频。
  await expect(
    page
      .locator('.timeline-clip[aria-label="视频片段 ast_door.mp4"] .film-frames img')
      .first(),
  ).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
});

test("R1 预览播放导入素材时画面真实推进，暂停后停住", async ({ page }) => {
  await openDemo(page);
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await row(page, "ast_door.mp4").waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.85, y: 10 } });
  const screen = page.locator(".preview-screen > .scene-art");
  await expect(screen).toHaveJSProperty("tagName", "VIDEO");

  /** 把当前视频帧画到小 canvas 上，用来证明画面真的在变而不是静态图。 */
  const frame = () =>
    page.evaluate(() => {
      const video = document.querySelector(
        ".preview-screen > video",
      ) as HTMLVideoElement;
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 18;
      canvas
        .getContext("2d")!
        .drawImage(video, 0, 0, canvas.width, canvas.height);
      return {
        pixels: canvas.toDataURL("image/jpeg", 0.5),
        currentTime: Number(video.currentTime.toFixed(3)),
        paused: video.paused,
        readyState: video.readyState,
      };
    });

  const before = await frame();
  expect(before.paused).toBe(true);
  // 等到至少拿到一帧数据再取基准画面。
  await page.waitForFunction(() => {
    const video = document.querySelector(
      ".preview-screen > video",
    ) as HTMLVideoElement | null;
    return !!video && video.readyState >= 2;
  });

  await page.getByRole("button", { name: "播放预览", exact: true }).click();
  await expect(screen).toHaveJSProperty("paused", false);
  await page.waitForTimeout(1000);
  const during = await frame();
  expect(during.currentTime).toBeGreaterThan(before.currentTime + 0.5);
  expect(during.pixels).not.toBe(before.pixels);

  await page.getByRole("button", { name: "暂停预览", exact: true }).click();
  await expect(screen).toHaveJSProperty("paused", true);
  const paused = await frame();
  await page.waitForTimeout(500);
  expect((await frame()).currentTime).toBeCloseTo(paused.currentTime, 2);
});

test("R1 只用导入素材的新项目，试玩画面同样真实播放", async ({ page }) => {
  await page.getByRole("button", { name: "新建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("导入素材试玩");
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await page
    .getByRole("button", { name: "新增场景", exact: true })
    .last()
    .click();
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await row(page, "ast_door.mp4").waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const screen = page.locator(".game-screen > .scene-art");
  await expect(screen).toHaveJSProperty("tagName", "VIDEO");
  await expect(screen).toHaveAttribute("src", /^blob:/);
  await expect(page.locator(".game-screen > .screen-label")).toHaveText(
    "本地导入素材 / 真实播放",
  );
  // 试玩时钟推进时视频同步前进。
  await expect(screen).toHaveJSProperty("paused", false);
  const first = await screen.evaluate(
    (n) => (n as HTMLVideoElement).currentTime,
  );
  await page.waitForTimeout(900);
  const second = await screen.evaluate(
    (n) => (n as HTMLVideoElement).currentTime,
  );
  expect(second).toBeGreaterThan(first + 0.5);
});

test("R1 导入的素材刷新后仍可真实播放（IndexedDB 持久化）", async ({
  page,
}) => {
  // 演示本体不落盘：持久化断言改在演示副本上验证。
  await openDemoCopy(page);
  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  await row(page, "ast_door.mp4").waitFor();
  await page
    .getByRole("button", { name: "添加素材 ast_door.mp4", exact: true })
    .click();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();

  await page.reload();
  await page.waitForTimeout(600);
  const ruler = page.getByTestId("timeline-ruler");
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width * 0.85, y: 10 } });
  // 刷新会丢掉内存里的 File，画面靠 IndexedDB 里的文件重新建立可播地址。
  const screen = page.locator(".preview-screen > .scene-art");
  await expect(screen).toHaveJSProperty("tagName", "VIDEO");
  await expect(page.locator(".preview-screen > .screen-label")).toHaveText(
    "本地导入素材 · 真实播放",
  );
  await expect(screen).toHaveJSProperty("paused", true);
  await page.getByRole("button", { name: "播放预览", exact: true }).click();
  const first = await screen.evaluate(
    (n) => (n as HTMLVideoElement).currentTime,
  );
  await page.waitForTimeout(900);
  const second = await screen.evaluate(
    (n) => (n as HTMLVideoElement).currentTime,
  );
  expect(second).toBeGreaterThan(first + 0.5);
});

test("R2 删除素材时一并清理本地二进制（IndexedDB）", async ({ page }) => {
  await openDemo(page);
  /** 直接读 IndexedDB 的键，确认二进制确实写入 / 清理。 */
  const keys = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const request = indexedDB.open("storycut.prototype.media");
          request.onerror = () => resolve(-1);
          request.onsuccess = () => {
            const db = request.result;
            const all = db
              .transaction("files", "readonly")
              .objectStore("files")
              .getAllKeys();
            all.onsuccess = () => {
              db.close();
              resolve(all.result.length);
            };
            all.onerror = () => {
              db.close();
              resolve(-1);
            };
          };
        }),
    );

  await page.getByLabel("导入素材文件").setInputFiles([DOOR_MP4]);
  const imported = row(page, "ast_door.mp4");
  await expect(imported).toBeVisible();
  expect(await keys()).toBe(1);

  await imported.hover();
  await page
    .getByRole("button", { name: "删除素材 ast_door.mp4", exact: true })
    .click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(imported).toHaveCount(0);
  await expect.poll(keys).toBe(0);
});

test("R2 删除 / 改名入口键盘可达，且有确认边界", async ({ page }) => {
  await openDemo(page);
  const search = page.getByLabel("搜索素材", { exact: true });
  await search.focus();
  await page.keyboard.press("Tab"); // 导入按钮
  await expect(
    page.getByRole("button", { name: "导入视频 / 音频", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab"); // 首个素材条目
  await page.keyboard.press("Tab"); // 重命名
  await expect(
    page.getByRole("button", { name: "重命名素材 开场.mp4", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab"); // 删除
  const remove = page.getByRole("button", {
    name: "删除素材 开场.mp4",
    exact: true,
  });
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  // 开场.mp4 被 scn_road 引用：阻止删除并给出引用来源。
  await expect(page.getByRole("alert")).toContainText("仍被 2 个场景引用");
});
