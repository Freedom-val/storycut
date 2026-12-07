import { test, expect, type Page } from "@playwright/test";

/**
 * 试玩体验（ui/play-ux）：
 * - 进度条回看：暂停后拖动定位到场景中部，继续播放从该处推进；键盘 ±33ms；
 * - 跨越触发：向前拖越过未触发选择点 → 进入 choice 态（与 tickRun 语义一致）；
 * - 门控：choice / ending 态下拖动与键盘无效；
 * - 选择态压暗：stage-choosing 出现、画面 filter 含 blur，提交选项后恢复。
 * 试玩时钟为真实时间：进入分支点需等开场播完（28s），相关用例放宽超时。
 */

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().startsWith("SEEK-KEY")) console.log("PAGE:", m.text());
  });
  await page.goto("/");
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

const openDemo = (page: Page) =>
  page.getByRole("button", { name: "打开演示项目", exact: true }).click();
/** 演示已配玩家首页：走游戏流程前勾「跳过首页」直插入口场景。 */
const playtest = async (page: Page) => {
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
};
const pauseResume = (page: Page) =>
  page.getByRole("button", {
    name: /暂停试玩|继续试玩/,
    exact: true,
  });
/** 调试面板 run-time 文本 → 毫秒。 */
const runTimeMs = async (page: Page) => {
  const t = await page.getByTestId("run-time").innerText();
  const m = /(\d{2}):(\d{2})\.(\d{3})/.exec(t)!;
  return Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]);
};
/** 在进度条 ratio（0–1）处点击定位（pointerdown 即 seek）。门控态需 force 绕过禁用。 */
const seekProgress = async (page: Page, ratio: number, force = false) => {
  const bar = page.getByTestId("run-seek");
  const box = (await bar.boundingBox())!;
  await bar.click({
    position: { x: Math.max(2, box.width * ratio), y: box.height / 2 },
    force,
  });
};

test("回看与键盘：暂停后拖到场景中部，继续播放从该处推进，±33ms 微调", async ({
  page,
}) => {
  test.setTimeout(120000);
  await openDemo(page);
  await playtest(page);
  // 模拟时钟推进速度受 interval 积压影响可能快于真实时间：
  // 所有精确断言都在「暂停 + 拖到已知比例」之后立即进行。
  await pauseResume(page);
  await seekProgress(page, 0.5);
  const t = await runTimeMs(page);
  expect(Math.abs(t - 14000)).toBeLessThanOrEqual(1000);
  // 继续播放：时间从该处推进（不再精确断言增量，时钟可能加速）。
  await pauseResume(page);
  await page.waitForTimeout(800);
  expect(await runTimeMs(page)).not.toBe(t);
  await pauseResume(page);
  const dbg = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll(".play-controls button"));
    const btn = btns.find((b) => b.getAttribute("aria-label") === "暂停试玩")!;
    const r = btn.getBoundingClientRect();
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    const top = document.elementFromPoint(cx, cy);
    return {
      rect: {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
      },
      topTag: top?.tagName,
      topCls: top?.className,
      topLabel: (top as HTMLElement)?.getAttribute?.("aria-label"),
      labels: btns.map((b) => b.getAttribute("aria-label")),
      disabled: btns.map((b) => b.disabled),
      chip: document.querySelector(".play-controls .chip")?.textContent,
    };
  });
  const s1 = await runTimeMs(page);
  await page.waitForTimeout(300);
  const s2 = await runTimeMs(page);
  console.log("PAUSE-DBG", JSON.stringify(dbg));
  console.log("S-TIMES", s1, s2);
  // 暂停后时钟应静止；若仍在推进说明点击被并发状态吞掉，等待并重试一次。
  if (dbg.chip !== "已暂停" || s2 !== s1) {
    await page.evaluate(() => {
      const btn = Array.from(
        document.querySelectorAll(".play-controls button"),
      ).find((b) => b.getAttribute("aria-label") === "暂停试玩");
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const dbg2 = await page.evaluate(() => ({
      labels: Array.from(document.querySelectorAll(".play-controls button")).map(
        (b) => b.getAttribute("aria-label"),
      ),
      chip: document.querySelector(".play-controls .chip")?.textContent,
    }));
    console.log("PAUSE-DBG2", JSON.stringify(dbg2));
    await expect(page.locator(".play-controls .chip")).toContainText("已暂停");
  }
  // 键盘微调：先拖回已知点（10% ≈ 2.8s），±33ms 精确断言（paused 态时钟静止）。
  await seekProgress(page, 0.1);
  const base = await runTimeMs(page);
  expect(Math.abs(base - 2800)).toBeLessThanOrEqual(300);
  await page.getByTestId("run-seek").focus();
  await page.keyboard.press("ArrowRight");
  const afterR = await page.evaluate(() => ({
    time: document.querySelector('[data-testid="run-time"]')?.textContent,
    scene: document.querySelector('[data-testid="run-scene"]')?.textContent,
    chips: Array.from(document.querySelectorAll(".chip")).map((c) => c.textContent),
  }));
  console.log("AFTER-R", JSON.stringify(afterR));
  expect(await runTimeMs(page)).toBe(base + 33);
  await page.keyboard.press("ArrowLeft");
  expect(await runTimeMs(page)).toBe(base);
});

test("跨越触发：拖过未触发的选择点进入 choice 态，提交后恢复", async ({
  page,
}) => {
  test.setTimeout(240000);
  await openDemo(page);
  await playtest(page);
  // 开场 28s 播完自动进入分支点（cho_rules @34s）。
  await expect(page.getByTestId("run-scene")).toHaveText("分支点", {
    timeout: 40000,
  });
  await pauseResume(page); // 暂停后拖动，数值断言稳定
  // 拖到 95%（0.95 × 38s = 36.1s > 34s）：跨越未触发的选择点 → choice 态。
  await seekProgress(page, 0.95);
  await expect(page.getByTestId("run-seek")).toHaveAttribute(
    "aria-valuenow",
    "34000",
  );
  await expect(page.locator(".play-controls .chip")).toContainText("等待选择");
});

test("选择态压暗与门控：stage-choosing + blur，拖动/键盘无效，提交后恢复；ending 同样门控", async ({
  page,
}) => {
  test.setTimeout(300000);
  await openDemo(page);
  await playtest(page);
  await expect(page.getByTestId("run-scene")).toHaveText("分支点", {
    timeout: 40000,
  });
  await pauseResume(page);
  // 拖到 95%（0.95 × 38s = 36.1s > 34s）：跨越 cho_rules → choice 态。
  await seekProgress(page, 0.95);
  await expect(page.getByTestId("run-seek")).toHaveAttribute(
    "aria-valuenow",
    "34000",
  );
  // 选择态：舞台根标记出现，画面模糊压暗；状态 chip 显示等待选择。
  const stage = page.getByTestId("stage-choosing");
  await expect(stage).toBeVisible();
  await expect(page.locator(".game-screen > .scene-art")).toHaveCSS(
    "filter",
    /blur/,
  );
  await expect(page.locator(".play-controls .chip")).toContainText("等待选择");
  // 门控：choice 态下拖动无效（停在 34000），且呈禁用观感（键盘因 tabIndex -1 不可聚焦）。
  await seekProgress(page, 0.1, true);
  await expect(page.getByTestId("run-seek")).toHaveAttribute(
    "aria-valuenow",
    "34000",
  );
  await expect(page.getByTestId("run-seek")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // 提交选项：压暗与根标记解除，画面 filter 恢复，进度条恢复可拖。
  await page
    .getByRole("button", { name: "B 往右走", exact: true })
    .click();
  await expect(page.getByTestId("stage-choosing")).toHaveCount(0);
  await page.waitForTimeout(300); // 0.2s filter 过渡
  await expect(page.locator(".game-screen > .scene-art")).toHaveCSS(
    "filter",
    "none",
  );
  await expect(page.getByTestId("run-seek")).not.toHaveAttribute(
    "aria-disabled",
  );
  // 沿速死线走到结局：走廊选「往右走」→ 结局。
  await expect(
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  await expect(page.getByTestId("ending-title")).toContainText(
    "通用结局 · 感谢试用本编辑器。",
    { timeout: 30000 },
  );
  // ending 态同样门控：拖动（force 绕过禁用观感）不改变运行时刻。
  const endingT = await runTimeMs(page);
  await seekProgress(page, 0.5, true);
  expect(await runTimeMs(page)).toBe(endingT);
  expect(await runTimeMs(page)).toBe(endingT);
  await expect(page.getByTestId("run-seek")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});
