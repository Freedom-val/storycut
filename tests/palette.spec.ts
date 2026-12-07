import { test, expect, type Page } from "@playwright/test";

/**
 * 全站配色收敛（剪映式基础色板，feat/jianying-palette）。
 *
 * - :root 设计变量层齐备，核心取值锁定为新色板（防止回归旧海军蓝杂色）；
 * - 页面底 / 面板 / 主题色 accent 的 computed 值等于新变量；
 * - 按钮激活态（磁性吸附 toggle 默认开启）前景色用 accent；
 * - LIVE 徽标收敛为 accent 描边灰底（.chip.purple 类名保留，仅视觉变化）。
 */

/** :root 必须齐备的设计变量（背景层级 / 边框 / 文字 / 主题色 / 语义色）。 */
const TOKENS = [
  "--bg-deepest",
  "--bg-input",
  "--bg-panel",
  "--bg-raised",
  "--bg-active",
  "--bg-screen",
  "--border",
  "--border-strong",
  "--text-primary",
  "--text-secondary",
  "--text-muted",
  "--accent",
  "--accent-hover",
  "--accent-dim",
  "--accent-soft",
  "--danger",
  "--warn",
  "--success",
  "--disabled",
];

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

test(":root 设计变量齐备且核心取值符合剪映式色板", async ({ page }) => {
  const vars = await page.evaluate((names) => {
    const s = getComputedStyle(document.documentElement);
    return Object.fromEntries(names.map((n) => [n, s.getPropertyValue(n).trim()]));
  }, TOKENS);
  for (const name of TOKENS) expect(vars[name], `${name} 未定义`).not.toBe("");
  // 背景层级
  expect(vars["--bg-deepest"]).toBe("#1b1c1f");
  expect(vars["--bg-panel"]).toBe("#232428");
  expect(vars["--bg-raised"]).toBe("#2a2b30");
  // 边框 / 文字
  expect(vars["--border"]).toBe("#333538");
  expect(vars["--text-primary"]).toBe("#e8eaed");
  expect(vars["--text-secondary"]).toBe("#9aa0a8");
  expect(vars["--text-muted"]).toBe("#6b7078");
  // 唯一主题色与语义色
  expect(vars["--accent"]).toBe("#4a8fd4");
  expect(vars["--danger"]).toBe("#d96a6a");
  expect(vars["--warn"]).toBe("#d9a441");
  expect(vars["--success"]).toBe("#6faf94");
});

test("页面底色 = --bg-deepest；首页（.home-app）配色回退为原版色板", async ({
  page,
}) => {
  const htmlBg = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  // :root background 引用 --bg-deepest #1b1c1f（全局底色不变）
  expect(htmlBg).toBe("rgb(27, 28, 31)");

  // 首页整体回退原版（2026-10-31 用户决策）：.home-app 作用域内重声明旧变量。
  const scoped = await page.evaluate(() => {
    const home = document.querySelector(".home-app");
    const s = home ? getComputedStyle(home) : null;
    return s
      ? { accent: s.getPropertyValue("--accent").trim(), panel: s.getPropertyValue("--panel").trim() }
      : null;
  });
  expect(scoped).toEqual({ accent: "#3ec2cf", panel: "#151619" });

  const card = page.getByTestId("home-create");
  await expect(card).toBeVisible();
  const panelBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor);
  // .home-create-card background 引用（作用域内的）--panel #151619
  expect(panelBg).toBe("rgb(21, 22, 25)");

  const plusBg = await page
    .locator(".create-plus")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  // .create-plus 原版浅底深字 #f2f4f8
  expect(plusBg).toBe("rgb(242, 244, 248)");
});

test("LIVE 徽标收敛为 accent 描边灰底（类名保留仅视觉变化）", async ({ page }) => {
  // 试玩调试面板标题旁的 LIVE chip 是旧彩色徽标的最后残留。
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const live = page.locator(".chip.purple", { hasText: "LIVE" }).first();
  await expect(live).toBeVisible();
  const styles = await live.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.color, background: s.backgroundColor, border: s.borderColor };
  });
  expect(styles.color).toBe("rgb(74, 143, 212)"); // --accent #4a8fd4
  expect(styles.background).toBe("rgb(42, 43, 48)"); // --bg-raised #2a2b30
  expect(styles.border).toBe("rgba(74, 143, 212, 0.3)"); // --accent-soft #4a8fd44d
});

test("按钮激活态用 accent（磁性吸附 toggle 默认开启）", async ({ page }) => {
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  const snap = page.getByTestId("snap-toggle");
  await expect(snap).toHaveAttribute("aria-pressed", "true");
  const color = await snap.evaluate((el) => getComputedStyle(el).color);
  // .timeline-tools .tool-btn.active { color: var(--accent) }
  expect(color).toBe("rgb(74, 143, 212)");
});
