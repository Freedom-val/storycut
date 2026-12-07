import { test, expect } from "@playwright/test";

/**
 * 首页侧栏左基线对齐（ui/sidebar-align）。
 * - 宽屏（>1320px）：四个 .sidebar-item 的图标左缘彼此对齐，且与
 *   .sidebar-group 的文字左缘同处一条左基线；
 * - active 项胶囊背景仍铺满整行（不因内容收缩）；
 * - 窄屏（≤1320px）折叠图标栏零回归：文字隐藏、图标居中。
 *
 * 分组标签文字左缘用 Range 测量（span 盒子含自身 padding，非文字真实左缘）。
 */

const WIDE_VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 2000, height: 1080 },
];

interface SidebarGeometry {
  icons: number[];
  groups: number[];
}

async function readSidebarGeometry(page: import("@playwright/test").Page): Promise<SidebarGeometry> {
  return page.evaluate(() => {
    const icons = Array.from(
      document.querySelectorAll<SVGGraphicsElement>(".sidebar-item svg"),
    ).map((el) => el.getBoundingClientRect().x);
    const groups = Array.from(
      document.querySelectorAll<HTMLElement>(".sidebar-group"),
    ).map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().x;
    });
    return { icons, groups };
  });
}

for (const viewport of WIDE_VIEWPORTS) {
  test.describe(`宽屏 ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test("四个导航项图标左缘两两对齐，且与分组标签文字左缘同线", async ({ page }) => {
      await page.goto("/");
      await expect(page.locator(".sidebar-item")).toHaveCount(4);
      const { icons, groups } = await readSidebarGeometry(page);
      expect(icons).toHaveLength(4);
      expect(groups.length).toBeGreaterThan(0);
      // 图标左缘两两相差 ≤1px。
      expect(Math.max(...icons) - Math.min(...icons)).toBeLessThanOrEqual(1);
      // 图标左缘与任一分组标签文字左缘相差 ≤2px。
      for (const groupX of groups) {
        expect(Math.abs(groupX - icons[0])).toBeLessThanOrEqual(2);
      }
    });

    test("active 项胶囊背景铺满整行（宽度≈侧栏内容宽度）", async ({ page }) => {
      await page.goto("/");
      // exact 匹配：应用首页的「首页设计」磁贴同样含「首页」字样，避免歧义命中。
      await page.getByRole("button", { name: "首页", exact: true }).click();
      await expect(page.locator(".sidebar-item.active")).toHaveCount(1);
      const { navWidth, activeWidth } = await page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>(".sidebar-nav");
        const active = document.querySelector<HTMLElement>(".sidebar-item.active");
        return {
          navWidth: nav ? nav.clientWidth : -1,
          activeWidth: active ? active.getBoundingClientRect().width : -1,
        };
      });
      expect(Math.abs(activeWidth - navWidth)).toBeLessThanOrEqual(1);
    });
  });
}

test.describe("窄屏 1280×800 折叠图标栏", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("文字隐藏、图标保持水平居中（零回归）", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".sidebar-item")).toHaveCount(4);
    const rows = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>(".sidebar-item")).map((item) => {
        const span = item.querySelector("span");
        const svg = item.querySelector("svg");
        const itemRect = item.getBoundingClientRect();
        const svgRect = svg ? svg.getBoundingClientRect() : null;
        return {
          spanDisplay: span ? getComputedStyle(span).display : "none",
          leftGap: svgRect ? svgRect.x - itemRect.x : Number.NaN,
          rightGap: svgRect ? itemRect.right - svgRect.right : Number.NaN,
        };
      }),
    );
    for (const row of rows) {
      expect(row.spanDisplay).toBe("none");
      expect(Math.abs(row.leftGap - row.rightGap)).toBeLessThanOrEqual(2);
    }
  });
});
