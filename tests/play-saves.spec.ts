import { test, expect, type Page } from "@playwright/test";

/**
 * 试玩玩家存档 / 读档（feat/play-saves）。
 * - 每项目 3 槽，独立键 storycut.prototype.runs.v1（演示 ephemeral 项目同样可用）；
 * - 仅 playing / paused / choice 可存，ending / error 禁存（按钮禁用）；
 * - 读档校验：projectId 匹配 + 快照场景仍在 + choice 快照的选择点仍在；
 *   拒绝时 toast 说明且当前游玩不受影响；成功恢复为 paused（choice 保持）；
 * - 重新开始 / 退出试玩不清存档。
 *
 * 试玩时钟是 setInterval(50ms) + performance.now 的真实时钟，首个选择点在
 * 剧情时刻 62s：用 page.clock.install + runFor 虚拟时钟快进（对探针验证过），
 * 避免真实等待拖垮套件。
 */

const RUNS_KEY = "storycut.prototype.runs.v1";
const CHOICE_RULES = "接下来去哪？";
const CHOICE_HALL = "离天亮还有几个小时。你——";
const CHOICE_STAIRS = "那段楼梯安静得过分。你——";
const CHOICE_TAKE = "后半夜快到了。你——";
const CHOICE_KNOCK = "敲门声又响了一遍。你的手放在门把上。";

const runtimeErrors = new Map<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(async ({ page }) => {
  expect(runtimeErrors.get(page)).toEqual([]);
});

/** 装虚拟时钟 → 打开演示项目 → 进入试玩。 */
async function boot(page: Page) {
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await expect(page.locator(".project-name")).toHaveText("示例影游");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("game-subtitle")).toBeVisible();
}

/** 快进到指定选择点（runFor 覆盖各场景剧情时长，多余的推进对 choice 态无效）。 */
async function toChoice(page: Page, prompt: string) {
  await page.clock.runFor(65000);
  await expect(
    page.getByRole("heading", { name: prompt, exact: true }),
  ).toBeVisible();
}

async function pick(page: Page, text: string) {
  await page.locator(".game-options button").filter({ hasText: text }).click();
}

/** 读取当前选择点各选项的禁用状态（条件分支求值结果）。 */
async function optionStates(page: Page) {
  const handles = await page.locator(".game-options button").elementHandles();
  return Promise.all(handles.map((h) => h.isDisabled()));
}

async function saveToSlot(page: Page, slot: number) {
  await page.getByTestId("play-save").click();
  await page
    .getByTestId(`save-slot-${slot}`)
    .getByRole("button", { name: "存到这里" })
    .click();
  await expect(page.locator(".toast")).toContainText(`已存入存档槽 ${slot + 1}`);
}

async function loadFromSlot(page: Page, slot: number) {
  await page.getByTestId("play-load").click();
  await page
    .getByTestId(`save-slot-${slot}`)
    .getByRole("button", { name: "读这个档" })
    .click();
}

test("完整闭环：中段存档 → 退出 → 重进 → 读档 → 继续播放正常", async ({
  page,
}) => {
  test.setTimeout(60000);
  await boot(page);
  await toChoice(page, CHOICE_RULES);
  await pick(page, "第一条：雾散之前，请勿离开旅馆");
  await expect(page.getByTestId("run-scene")).toHaveText("走廊");
  // 推进 3 秒后暂停：存档时刻非零、读数稳定，快照与记录的现场严格一致。
  await page.clock.runFor(3000);
  await page.getByRole("button", { name: "暂停试玩" }).click();
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
  await saveToSlot(page, 0);
  const saved = {
    scene: await page.getByTestId("run-scene").innerText(),
    ms: await page.getByTestId("run-time-ms").innerText(),
    fog: await page.getByTestId("run-var_flag").innerText(),
    events: Number(
      /(\d+) 个事件/.exec(await page.locator(".event-heading").innerText())![1],
    ),
  };
  expect(saved.fog).toBe("true");
  // 退出试玩 → 重新进入（新游玩从入口起步）→ 读档恢复到存档点。
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await loadFromSlot(page, 0);
  await expect(page.locator(".toast")).toContainText("已读档");
  await expect(page.getByTestId("run-scene")).toHaveText(saved.scene);
  await expect(page.getByTestId("run-time-ms")).toHaveText(saved.ms);
  await expect(page.getByTestId("run-var_flag")).toHaveText(saved.fog);
  // 试玩日志追加了一条「读档」事件，其余事件与存档点一致。
  await expect(page.locator(".event-heading")).toContainText(
    `${saved.events + 1} 个事件`,
  );
  await expect(
    page.locator(".debug-event").filter({ hasText: "读档" }).first(),
  ).toBeVisible();
  await expect(page.locator(".play-controls .chip")).toHaveText("已暂停");
  // 手动继续后正常推进。
  await page.getByRole("button", { name: "继续试玩" }).click();
  await page.clock.runFor(2000);
  expect(
    Number((await page.getByTestId("run-time-ms").innerText()).replace(/\D/g, "")),
  ).toBeGreaterThan(Number(saved.ms.replace(/\D/g, "")));
});

test("choice 态存读：读回仍是选择点，条件选项可用性一致", async ({ page }) => {
  test.setTimeout(120000);
  await boot(page);
  await toChoice(page, CHOICE_RULES);
  await pick(page, "第一条：雾散之前，请勿离开旅馆");
  await toChoice(page, CHOICE_HALL);
  await pick(page, "先上楼，把行李放进 303");
  await toChoice(page, CHOICE_STAIRS);
  await pick(page, "按木牌说的：当作没看见，回房间");
  await toChoice(page, CHOICE_TAKE);
  await pick(page, "什么都不敢动");
  await toChoice(page, CHOICE_KNOCK);
  // 记牢第一条（雾散勿出）：bra_demo_right(条件 var_flag=false) 与 bra_ignore /
  // bra_note_open（变量未记录）禁用，仅 bra_peep 可用。
  expect(await optionStates(page)).toEqual([true, false, true, true]);
  await page.getByTestId("play-save").click();
  await page
    .getByTestId("save-slot-1")
    .getByRole("button", { name: "存到这里" })
    .click();
  await expect(page.locator(".toast")).toContainText("已存入存档槽 2");
  // 重新开始（三期起带 confirm 防误触）不清存档：从全新游玩（入口场景）直接读回敲门选择点。
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "重新开始", exact: true }).click();
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await loadFromSlot(page, 1);
  await expect(
    page.getByRole("heading", { name: CHOICE_KNOCK, exact: true }),
  ).toBeVisible();
  await expect(page.locator(".play-controls .chip")).toHaveText("等待选择");
  expect(await optionStates(page)).toEqual([true, false, true, true]);
});

test("演示 ephemeral 联动：存档后刷新（内容复原为原稿）读档仍成功", async ({
  page,
}) => {
  test.setTimeout(60000);
  await boot(page);
  await toChoice(page, CHOICE_RULES);
  await saveToSlot(page, 2);
  await page.reload();
  // 刷新后演示项目复原为内置原稿（ephemeral），存档在独立键不受影响。
  await expect(page.locator(".project-name")).toHaveText("示例影游");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await loadFromSlot(page, 2);
  await expect(page.getByTestId("run-scene")).toHaveText("分支点");
  await expect(page.getByTestId("run-time-ms")).toHaveText("34000 ms");
  await expect(
    page.getByRole("heading", { name: CHOICE_RULES, exact: true }),
  ).toBeVisible();
  await expect(page.locator(".play-controls .chip")).toHaveText("等待选择");
});

test("项目被编辑后读档：选择点已删 → 拒绝且当前游玩不受影响", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.clock.install();
  await page.goto("/");
  // 演示本尊不可编辑（ephemeral），改用副本：副本是普通项目，持久化可改。
  await page.getByRole("button", { name: "打开演示项目" }).click();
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
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await toChoice(page, CHOICE_RULES);
  await saveToSlot(page, 0);
  await page.getByRole("button", { name: "退出试玩", exact: true }).click();
  // 模拟项目被外部编辑：从副本记录里删掉存档引用的选择点 cho_rules。
  await page.evaluate(() => {
    const key = "storycut.prototype.projects.v1";
    const all = JSON.parse(localStorage.getItem(key)!);
    for (const p of all) {
      if (!Array.isArray(p.scenes)) continue;
      for (const s of p.scenes) {
        if (Array.isArray(s.choices))
          s.choices = s.choices.filter(
            (c: { id: string }) => c.id !== "cho_rules",
          );
      }
    }
    localStorage.setItem(key, JSON.stringify(all));
  });
  await page.reload();
  await expect(page.locator(".project-name")).toHaveText("示例影游 · 副本");
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  // 先推进出一段正常游玩（副本仍可玩：分支点已无选择点，到点跳转厅堂）。
  await page.clock.runFor(5000);
  await loadFromSlot(page, 0);
  await expect(page.locator(".toast")).toContainText("读档被拒");
  // 当前游玩不受影响：仍在开场继续播放。
  await expect(page.getByTestId("run-scene")).toHaveText("开场");
  await expect(page.locator(".play-controls .chip")).toHaveText("播放中");
});

test("损坏槽安全：坏记录的槽不可用，合法槽照常可读", async ({ page }) => {
  test.setTimeout(60000);
  await page.clock.install();
  const seededSaves = JSON.stringify([
    {
      projectId: "prj_inn_demo",
      slot: 0,
      savedAt: "2026-10-24T08:00:00.000Z",
      run: {
        sceneId: "scn_desk",
        timeMs: 34000,
        values: {},
        status: "choice",
        choiceId: "cho_rules",
        ending: "",
        visit: 1,
        consumed: [],
        events: [],
        choices: [],
        recap: null,
      },
    },
    { projectId: "prj_inn_demo", slot: 1, savedAt: "oops", run: { nope: 1 } },
  ]);
  await page.addInitScript(
    ({ key, raw }: { key: string; raw: string }) => {
      localStorage.setItem(key, raw);
    },
    { key: RUNS_KEY, raw: seededSaves },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("play-load").click();
  // 槽 1 有合法手工存档；槽 2 的坏记录被丢弃显示空槽；槽 3 一直为空。
  await expect(
    page.getByTestId("save-slot-0").getByRole("button", { name: "读这个档" }),
  ).toBeEnabled();
  for (const slot of [1, 2]) {
    await expect(page.getByTestId(`save-slot-${slot}`)).toContainText("空槽位");
    await expect(
      page
        .getByTestId(`save-slot-${slot}`)
        .getByRole("button", { name: "读这个档" }),
    ).toBeDisabled();
  }
  await page
    .getByTestId("save-slot-0")
    .getByRole("button", { name: "读这个档" })
    .click();
  await expect(page.getByTestId("run-scene")).toHaveText("分支点");
  await expect(page.locator(".play-controls .chip")).toHaveText("等待选择");
});

test("存档键整体损坏：弹窗提示且三槽皆空，不炸界面", async ({ page }) => {
  test.setTimeout(60000);
  await page.clock.install();
  await page.addInitScript(
    ({ key }: { key: string }) => {
      localStorage.setItem(key, "{not valid json");
    },
    { key: RUNS_KEY },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目" }).click();
  await page.getByTestId("skip-home-toggle").check();
  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await page.getByTestId("play-load").click();
  await expect(page.getByRole("dialog")).toContainText("玩家存档不可读取");
  for (const slot of [0, 1, 2]) {
    await expect(page.getByTestId(`save-slot-${slot}`)).toContainText("空槽位");
    await expect(
      page
        .getByTestId(`save-slot-${slot}`)
        .getByRole("button", { name: "读这个档" }),
    ).toBeDisabled();
  }
});

test("ending 态禁存：结局后存档按钮禁用，读档仍可用", async ({ page }) => {
  test.setTimeout(60000);
  await boot(page);
  await toChoice(page, CHOICE_RULES);
  await pick(page, "往左走。先去房间");
  await toChoice(page, CHOICE_HALL);
  await pick(page, "不等天亮了。往右走搭车");
  // 往右走 → 结局场景（18s）播完，出现结局覆盖层。
  await page.clock.runFor(65000);
  await expect(page.getByTestId("ending-title")).toBeVisible();
  await expect(page.getByTestId("play-save")).toBeDisabled();
  await expect(page.getByTestId("play-load")).toBeEnabled();
});
