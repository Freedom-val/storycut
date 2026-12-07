import { test, expect, type Page } from "@playwright/test";
import { demoProject } from "../src/model";
import { loadProjects, persistProjects, RUNS_KEY, RUN_AUTO_SAVE_SLOT, STORAGE_KEY } from "../src/storage";

/**
 * 首页板块三期：继续游戏 + 检查点自动档 + 死亡重试（feat/home-continue）。
 * - 「继续游戏」热区点亮：无存档置灰（原生提示「暂无存档」），一键恢复最新
 *   存档；「读取存档」热区打开槽位浮层（3 手动槽 + 检查点行），走既有读档
 *   链路从恢复点继续；
 * - 检查点自动档：HomeConfig.checkpoint 开启后每次场景进入静默覆盖 AUTO 槽
 *   （runs.v1 的 slot=3，不占手动 0..2），调试事件流记「检查点已保存」；
 * - 死亡重试：结局浮层「回检查点重试」恢复到最后进入的场景；无检查点无按钮；
 * - 「重新开始」防误触二次确认，取消不重开；
 * - AUTO 槽与手动槽互不干扰；AUTO 档过期（场景被删）拒绝并回退玩家首页。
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

/** 读当前 localStorage 里指定项目的 AUTO 槽记录（无则返回 null）。 */
const readAuto = (page: Page, projectId: string) =>
  page.evaluate(
    ({ key, pid, slot }) => {
      const saves = JSON.parse(localStorage.getItem(key) ?? "[]") as Array<{
        projectId: string;
        slot: number;
        run: { sceneId: string };
      }>;
      return (
        saves.find((s) => s.projectId === pid && s.slot === slot) ?? null
      );
    },
    { key: RUNS_KEY, pid: projectId, slot: RUN_AUTO_SAVE_SLOT },
  );

/** 建演示副本 → 打开 → 首页工作区启用首页 →（可选）加「继续游戏 / 读取存档」→（可选）开检查点 → 保存。 */
async function setupHomeCopy(
  page: Page,
  opts: { continue?: boolean; load?: boolean; checkpoint?: boolean } = {},
) {
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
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
  await page.getByLabel("首页工作区").click();
  // 演示已自带首页配置（五热区：含「继续游戏」与「读取存档」），副本整项目
  // 克隆继承之，直接在其上增改。
  // 继承也带来了内容警告页——本用例族专注存读档语义，统一清空警告文本，
  // 避免「开始游戏」后卡在警告页（警告页行为由专用用例覆盖）。
  await page.getByLabel("内容警告文本").fill("");
  if (opts.checkpoint) await page.getByTestId("home-checkpoint").check();
  await page.getByTestId("file-menu").click();
  await page.getByRole("menuitem", { name: "保存", exact: true }).click();
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  const saved = await page.evaluate(
    (key) =>
      JSON.parse(localStorage.getItem(key) ?? "[]") as Array<{
        name: string;
        id: string;
      }>,
    STORAGE_KEY,
  );
  const record = saved.find((p) => p.name === "示例影游 · 副本");
  if (!record) throw new Error("副本未持久化");
  return record.id;
}

/** 打开项目并勾「跳过首页」后试玩（直插入口场景，虚拟时钟已安装）。 */
async function playSkippingHome(page: Page, name: string) {
  const card = page
    .locator(".project-card-wrap")
    .filter({ hasText: name })
    .first();
  await card.hover();
  await card.getByRole("button", { name: "打开项目" }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
}

/** 小步快进直到目标出现（runFor 大步推进在 interval+performance.now 组合下有
 * delta 损耗，5s 步进 + 真实间隙让 React flush，实测稳定）。 */
async function advanceUntil(page: Page, locator: ReturnType<Page["getByRole"]>, maxMs = 120000) {
  for (let t = 0; t < maxMs; t += 5000) {
    await page.clock.runFor(5000);
    if (await locator.isVisible().catch(() => false)) return;
  }
  await expect(locator as never).toBeVisible();
}

/** 演示速死线：公路 28s → 前台 34s「往左走」→ 走廊 20s「往右走」→ 雾中死亡结局。 */
async function speedrunToDeath(page: Page) {
  await advanceUntil(
    page,
    page.getByRole("heading", {
      name: "接下来去哪？",
      exact: true,
    }),
  );
  await page
    .getByRole("button", { name: "C 往左走。先去房间", exact: true })
    .click();
  await advanceUntil(
    page,
    page.getByRole("heading", { name: "离天亮还有几个小时。你——", exact: true }),
  );
  await page
    .getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true })
    .click();
  await advanceUntil(page, page.getByTestId("ending-title"));
}

test("单元：HomeConfig.checkpoint 与热区随项目存储往返保留，坏形状整表拒绝", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => data.set(k, v),
    },
  });
  const p = { ...structuredClone(demoProject()), id: "prj_ckpt" };
  p.home = {
    title: "存档测试",
    checkpoint: true,
    hotspots: [
      { id: "h1", type: "start", label: "开始游戏", rect: { x: 0.1, y: 0.5, w: 0.3, h: 0.12 } },
      { id: "h2", type: "continue", label: "继续游戏", showLabel: false, rect: { x: 0.5, y: 0.5, w: 0.3, h: 0.12 } },
    ],
  };
  persistProjects([p]);
  const back = loadProjects().projects.find((x) => x.id === p.id);
  expect(back?.home?.checkpoint).toBe(true);
  expect(back?.home?.hotspots?.map((h) => h.type)).toEqual([
    "start",
    "continue",
  ]);
  expect(back?.home?.hotspots?.[1].showLabel).toBe(false);
  // checkpoint 类型非法：整表拒绝（沿用 home 形状校验语义）。
  const broken = structuredClone(p);
  (broken.home as Record<string, unknown>).checkpoint = "是";
  data.set(STORAGE_KEY, JSON.stringify([broken]));
  expect(loadProjects().error).toContain("格式无效");
});

test("首页「继续游戏」：一键恢复最新存档，不再打开槽位浮层", async ({
  page,
}) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page);
  await playSkippingHome(page, "示例影游 · 副本");
  // 手动存一档（槽 0），此时还没进过第二个场景（无检查点配置，AUTO 槽无记录）。
  await page.clock.runFor(3000);
  await page.getByTestId("play-save").click();
  await page.getByTestId("save-slot-0").getByRole("button", { name: "存到这里" }).click();
  await expect(page.locator(".toast")).toContainText("已存入存档槽 1");
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  // 取消「跳过首页」（会话态开关，退出试玩不会自动复位），从首页正常进入。
  await page.getByTestId("skip-home-toggle").uncheck();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const continueBtn = page.getByTestId("home-screen").getByRole("button", {
    name: "继续游戏",
    exact: false,
  });
  await expect(continueBtn).toBeEnabled();
  await continueBtn.click();
  // 一键继续：不打开槽位浮层，直接恢复最新（唯一）存档并停在存档场景。
  await expect(page.getByTestId("save-slot-0")).toHaveCount(0);
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
  void pid;
});

test("首页「读取存档」：打开槽位浮层手动选槽恢复（原 continue 行为回归）", async ({
  page,
}) => {
  await page.clock.install();
  await setupHomeCopy(page);
  await playSkippingHome(page, "示例影游 · 副本");
  await page.clock.runFor(3000);
  await page.getByTestId("play-save").click();
  await page.getByTestId("save-slot-0").getByRole("button", { name: "存到这里" }).click();
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByTestId("skip-home-toggle").uncheck();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page
    .getByTestId("home-screen")
    .getByRole("button", { name: "读取存档", exact: true })
    .click();
  // 读取存档：打开槽位浮层手动选槽，从存档点恢复。
  await expect(page.getByTestId("save-slot-0")).toContainText("场景：开场");
  await page
    .getByTestId("save-slot-0")
    .getByRole("button", { name: "读这个档" })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
});

test("一键继续取 savedAt 最新的手动槽：两槽不同时间恢复较新那槽", async ({
  page,
}) => {
  await page.clock.install();
  await setupHomeCopy(page);
  await playSkippingHome(page, "示例影游 · 副本");
  // 槽 0 存在开场，推进到分支点再存槽 1（savedAt 更晚、场景不同）。
  await page.clock.runFor(3000);
  await page.getByTestId("play-save").click();
  await page.getByTestId("save-slot-0").getByRole("button", { name: "存到这里" }).click();
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByTestId("skip-home-toggle").uncheck();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page
    .getByTestId("home-screen")
    .getByRole("button", { name: "开始游戏", exact: true })
    .click();
  await advanceUntil(
    page,
    page.getByTestId("run-scene").filter({ hasText: "分支点" }),
  );
  await page.getByTestId("play-save").click();
  await page.getByTestId("save-slot-1").getByRole("button", { name: "存到这里" }).click();
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page
    .getByTestId("home-screen")
    .getByRole("button", { name: "继续游戏", exact: false })
    .click();
  // 恢复的是较新的槽 1（分支点），不是槽 0。
  await expect(page.getByTestId("run-scene")).toHaveText("分支点");
});

test("一键继续：AUTO 检查点比手动槽新时恢复 AUTO 槽现场", async ({ page }) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page, { checkpoint: true });
  // 注入两槽：手动槽 0（开场，较早）+ 检查点 AUTO 槽 3（分支点，较晚）。
  // 注入式避开「重进试玩触发场景进入、检查点覆盖写 AUTO 槽」的时序干扰，
  // 让「取 savedAt 最新」的断言确定性成立。
  const scene = (id: string, ms: number) => ({
    sceneId: id,
    timeMs: ms,
    values: {
      var_flag: 0,
      var_flag: false,
      var_flag: false,
      var_flag: false,
    },
    status: "paused" as const,
    choiceId: null,
    ending: "",
    visit: 1,
    consumed: [],
    events: [],
    choices: [],
    recap: null,
  });
  await page.evaluate(
    ([key, projectId, manual, auto]) => {
      localStorage.setItem(
        key!,
        JSON.stringify([
          { projectId, slot: 0, savedAt: "2026-10-26T01:00:00.000Z", run: manual },
          { projectId, slot: 3, savedAt: "2026-10-26T02:00:00.000Z", run: auto },
        ]),
      );
    },
    [
      RUNS_KEY,
      pid,
      scene("scn_road", 5000),
      scene("scn_desk", 5000),
    ] as unknown as [string, string, object, object],
  );
  // 从首页进入：点「继续游戏」应恢复最新的 AUTO 槽（分支点现场）。
  const card = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .first();
  await card.hover();
  await card.getByRole("button", { name: "打开项目" }).click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page
    .getByTestId("home-screen")
    .getByRole("button", { name: "继续游戏", exact: false })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("分支点");
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
});

test("首页「继续游戏」：本项目无存档时置灰并标注暂无存档", async ({ page }) => {
  await page.clock.install();
  await setupHomeCopy(page);
  const card = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .first();
  await card.hover();
  await card.getByRole("button", { name: "打开项目" }).click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  const continueBtn = page
    .getByTestId("home-screen")
    .getByRole("button", { name: /继续游戏/ });
  await expect(continueBtn).toBeDisabled();
  await expect(continueBtn).toHaveAttribute("title", /暂无存档/);
});

test("检查点自动档：场景进入覆盖写 AUTO 槽，事件流记「检查点已保存」", async ({
  page,
}) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page, { checkpoint: true });
  await playSkippingHome(page, "示例影游 · 副本");
  // 「跳过首页」只影响首页显示：直插场景照常写检查点（边界要求）。
  await page.clock.runFor(30000); // 公路 → 分支点（第 2 个场景）
  // 调试事件流记一条「检查点已保存」（UI 断言自带轮询，effect 已完成后读存储）。
  await expect(
    page.locator(".debug-event").filter({ hasText: "检查点已保存" }).first(),
  ).toBeVisible();
  expect((await readAuto(page, pid))?.run.sceneId).toBe("scn_desk");
  await page.clock.runFor(32000); // 前台 34s 选择点
  await page
    .getByRole("button", { name: "C 往左走。先去房间", exact: true })
    .click();
  expect((await readAuto(page, pid))?.run.sceneId).toBe("scn_hall"); // 被最后进入的场景覆盖
});

test("检查点关闭：场景推进不写 AUTO 槽", async ({ page }) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page); // 未开检查点
  await playSkippingHome(page, "示例影游 · 副本");
  await page.clock.runFor(30000);
  expect(await readAuto(page, pid)).toBeNull();
});

test("死亡重试：结局页「回检查点重试」恢复检查点场景；无检查点无该按钮", async ({
  page,
}) => {
  test.setTimeout(150000); // 两条完整速死线（小步快进）的真实开销。
  await page.clock.install();
  const pid = await setupHomeCopy(page, { checkpoint: true });
  await playSkippingHome(page, "示例影游 · 副本");
  await speedrunToDeath(page);
  // 结局时 AUTO 槽保留最后进入的剧情场景（结局态不写）。
  expect((await readAuto(page, pid))?.run.sceneId).toBe("scn_hall");
  await page.getByTestId("retry-checkpoint").click();
  await expect(page.getByTestId("run-scene")).toHaveText("走廊");
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
  // 从检查点继续游玩：恢复播放后能再到达同一选择点。
  await page.getByRole("button", { name: "继续试玩", exact: true }).click();
  await page.clock.runFor(20000);
  await expect(
    page.getByRole("button", { name: "C 不等天亮了。往右走搭车", exact: true }),
  ).toBeVisible();

  // 无检查点（演示本尊无首页配置）：只有「重新开始」，没有重试按钮。
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await speedrunToDeath(page);
  await expect(page.getByTestId("retry-checkpoint")).toHaveCount(0);
});

test("「重新开始」防误触：confirm 取消不重开，确认后重开", async ({ page }) => {
  await page.clock.install();
  await playSkippingHome(page, "示例影游");
  await page.clock.runFor(5000);
  // 暂停后时间冻结，「取消不重开」才能精确断言。
  await page.getByRole("button", { name: "暂停试玩", exact: true }).click();
  const timeBefore = await page.getByTestId("run-time").innerText();
  page.once("dialog", (d) => d.dismiss());
  await page
    .getByRole("button", { name: "重新开始", exact: true })
    .first()
    .click();
  await expect(page.getByTestId("run-time")).toHaveText(timeBefore);
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  // 确认：回到入口场景（重开后时钟继续走，暂停冻结后断言时间明显回零）。
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "重新开始", exact: true })
    .first()
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await page.getByRole("button", { name: "暂停试玩", exact: true }).click();
  const ms = Number(
    (await page.getByTestId("run-time").innerText()).replace(/\D/g, ""),
  );
  expect(ms).toBeLessThan(5000); // 重开前冻结在 ~5s，重开后从 0 起步
});

test("AUTO 槽与手动槽互不干扰：手动存 3 槽后检查点照常覆盖自己的", async ({
  page,
}) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page, { checkpoint: true });
  await playSkippingHome(page, "示例影游 · 副本");
  await page.clock.runFor(30000); // AUTO → 前台
  // 手动三槽全存（同一现场）。
  for (const slot of [0, 1, 2]) {
    await page.getByTestId("play-save").click();
    await page
      .getByTestId(`save-slot-${slot}`)
      .getByRole("button", { name: "存到这里" })
      .click();
    await expect(page.locator(".toast")).toContainText(`已存入存档槽 ${slot + 1}`);
  }
  await page.clock.runFor(32000);
  await page
    .getByRole("button", { name: "C 往左走。先去房间", exact: true })
    .click(); // AUTO → 走廊
  const saves = await page.evaluate(
    ({ key, pidv }) =>
      JSON.parse(localStorage.getItem(key) ?? "[]").filter(
        (s: { projectId: string }) => s.projectId === pidv,
      ),
    { key: RUNS_KEY, pidv: pid },
  );
  const bySlot = new Map(
    (saves as Array<{ slot: number; run: { sceneId: string } }>).map((s) => [
      s.slot,
      s.run.sceneId,
    ]),
  );
  expect(bySlot.get(0)).toBe("scn_desk");
  expect(bySlot.get(1)).toBe("scn_desk");
  expect(bySlot.get(2)).toBe("scn_desk");
  expect(bySlot.get(RUN_AUTO_SAVE_SLOT)).toBe("scn_hall");
  // 试玩内存档弹窗只展示 3 手动槽（AUTO 不占用手动槽 UI）。
  await page.getByTestId("play-load").click();
  await expect(page.getByTestId("save-slot-auto")).toHaveCount(0);
  for (const slot of [0, 1, 2])
    await expect(page.getByTestId(`save-slot-${slot}`)).toBeVisible();
});

test("AUTO 槽过期：定局页重试被拒并回退玩家首页", async ({ page }) => {
  await page.clock.install();
  const pid = await setupHomeCopy(page, { checkpoint: true });
  await playSkippingHome(page, "示例影游 · 副本");
  await page.clock.runFor(30000); // AUTO ← 分支点
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  // 模拟存档与项目漂移：AUTO 档指向已不存在的场景，项目入口被清空
  // （入口缺失不阻断试玩，startRun 直接进入结构化 error 运行态）。
  await page.evaluate(
    ({ runsKey, storageKey, pidv }) => {
      const saves = JSON.parse(localStorage.getItem(runsKey) ?? "[]");
      for (const s of saves)
        if (s.projectId === pidv && s.slot === 3) s.run.sceneId = "scn_ghost";
      localStorage.setItem(runsKey, JSON.stringify(saves));
      const projects = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      for (const p of projects) if (p.id === pidv) p.entry = null;
      localStorage.setItem(storageKey, JSON.stringify(projects));
    },
    { runsKey: RUNS_KEY, storageKey: STORAGE_KEY, pidv: pid },
  );
  await page.reload();
  // reload 后 sessionStorage 会恢复「打开的项目」直接落编辑器：先回应用首页。
  const backBtn = page.getByRole("button", { name: "返回项目首页", exact: true });
  if (await backBtn.isVisible().catch(() => false)) await backBtn.click();
  const card = page
    .locator(".project-card-wrap")
    .filter({ hasText: "示例影游 · 副本" })
    .first();
  await card.hover();
  await card.getByRole("button", { name: "打开项目" }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 入口缺失 → PLAYBACK ERROR 浮层（error 态同样提供重试入口）。
  await expect(page.getByText("PLAYBACK ERROR")).toBeVisible();
  await page.getByTestId("retry-checkpoint").click();
  await expect(page.locator(".toast")).toContainText("读档被拒");
  // 回退玩家首页（项目配置了影游首页）。
  await expect(page.getByTestId("home-screen")).toBeVisible();
});
