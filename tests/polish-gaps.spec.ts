import { test, expect, type Page } from "@playwright/test";
import {
  audioEnvelope,
  splitStillAt,
  trimStillHeadAbs,
  trimStillTailAbs,
} from "../src/clipOps";
import { interpolationIds, renderText } from "../src/interpolate";
import { importMediaFiles, mediaKind } from "../src/mediaImport";
import {
  STILL_MAX_MS,
  type Project,
  type Scene,
} from "../src/model";
import {
  choose,
  describeRoute,
  exploreRoutes,
  restoredRun,
  setRunValue,
  startRun,
  startRunAt,
  tickChoice,
  tickRun,
} from "../src/runtime";
import { olderSnapshot, persistProjects } from "../src/storage";
import { checkProject } from "../src/validation";

const scene = (patch: Partial<Scene> & Pick<Scene, "id" | "name">): Scene => ({
  art: "hall",
  videos: [
    {
      id: `${patch.id}_v`,
      assetId: "ast_v",
      startMs: 0,
      inMs: 0,
      outMs: 4000,
    },
  ],
  subtitles: [],
  audios: [],
  choices: [],
  completion: { type: "ending", text: "结束" },
  ...patch,
});

const project = (): Project => ({
  format: "storycut-prototype/1",
  id: "prj_polish_unit",
  name: "完善项",
  revision: 1,
  savedAt: "2026-12-01T00:00:00.000Z",
  entry: "scn_a",
  assets: [
    { id: "ast_v", name: "画面.mp4", type: "video", durationMs: 8000, art: "hall" },
    { id: "ast_img", name: "静帧.png", type: "image", durationMs: 0 },
    { id: "ast_bgm", name: "床.wav", type: "audio", durationMs: 20000 },
  ],
  variables: [{ id: "var_key", name: "钥匙", type: "number", initial: 0 }],
  scenes: [
    scene({
      id: "scn_a",
      name: "开场",
      audios: [
        {
          id: "a1",
          assetId: "ast_bgm",
          startMs: 0,
          inMs: 0,
          outMs: 4000,
          volume: 0.5,
          bridge: true,
          fadeInMs: 1000,
          fadeOutMs: 500,
        },
      ],
      choices: [
        {
          id: "ch1",
          atMs: 1000,
          prompt: "怎么做",
          timeoutMs: 2000,
          timeoutBranchId: "bra_stay",
          branches: [
            {
              id: "bra_locked",
              text: "用钥匙",
              target: "scn_b",
              condition: { variableId: "var_key", op: "gte", value: 1 },
              actions: [],
            },
            {
              id: "bra_stay",
              text: "留下",
              target: null,
              stay: true,
              condition: null,
              actions: [{ id: "act1", variableId: "var_key", op: "add", value: 1 }],
            },
          ],
        },
      ],
      completion: { type: "jump", target: "scn_c" },
    }),
    scene({
      id: "scn_b",
      name: "有声音的下一场",
      audios: [
        {
          id: "a2",
          assetId: "ast_bgm",
          startMs: 0,
          inMs: 0,
          outMs: 1000,
          volume: 1,
        },
      ],
      completion: { type: "ending", text: "到了" },
    }),
    scene({
      id: "scn_c",
      name: "安静的下一场",
      videos: [
        {
          id: "still",
          assetId: "ast_img",
          startMs: 0,
          inMs: 0,
          outMs: 5000,
        },
      ],
      completion: {
        type: "switch",
        cases: [
          {
            id: "case1",
            condition: { variableId: "var_key", op: "gte", value: 1 },
            target: "scn_b",
          },
        ],
        elseTarget: null,
      },
    }),
  ],
});

test("字面花括号、说话人插值提取不把转义算进去", () => {
  const rendered = renderText("看见 \\{{门}} 和 {{var_key}}", { var_key: 2 });
  expect(rendered.text).toBe("看见 {{门}} 和 2");
  expect(rendered.missing).toEqual([]);
  expect(interpolationIds("\\{{门}} {{var_key}}")).toEqual(["var_key"]);
});

test("留在本场：提交后不跳转，变量照常改，选择点不再触发", () => {
  const p = project();
  let run = tickRun(p, startRun(p), 1500);
  expect(run.status).toBe("choice");
  run = choose(p, run, "bra_stay");
  expect(run.sceneId).toBe("scn_a");
  expect(run.status).toBe("playing");
  expect(run.values.var_key).toBe(1);
  expect(run.events.some((e) => e.type === "留在本场")).toBe(true);
  const again = tickRun(p, run, 500);
  expect(again.status).toBe("playing");
  expect(again.choiceId).toBeNull();
});

test("倒计时提交默认项；默认项不可用时改走第一条可选项；读档后重计", () => {
  const p = project();
  let run = tickRun(p, startRun(p), 1500);
  run = tickChoice(p, run, 1999);
  expect(run.status).toBe("choice");
  expect(run.choiceElapsedMs).toBe(1999);
  run = tickChoice(p, run, 1);
  expect(run.sceneId).toBe("scn_a");
  expect(run.status).toBe("playing");
  expect(run.events.some((e) => e.type === "倒计时")).toBe(true);

  const locked = project();
  locked.scenes[0].choices[0].timeoutBranchId = "bra_locked";
  let waiting = tickRun(locked, startRun(locked), 1500);
  waiting = tickChoice(locked, waiting, 2000);
  expect(waiting.values.var_key).toBe(1);
  expect(waiting.sceneId).toBe("scn_a");

  const saved = tickChoice(p, tickRun(p, startRun(p), 1500), 800);
  const back = restoredRun(saved);
  expect(back.status).toBe("choice");
  expect(back.choiceElapsedMs).toBe(0);
});

test("条件跳转按顺序命中，否则报没有目标；静图片段不按视频出点拦截", () => {
  const p = project();
  let run = startRunAt(p, "scn_c");
  expect(run.sceneId).toBe("scn_c");
  run = tickRun(p, run, 6000);
  expect(run.status).toBe("error");
  expect(run.ending).toContain("SWITCH_NO_TARGET");

  run = setRunValue(p, startRunAt(p, "scn_c"), "var_key", 1);
  run = tickRun(p, run, 6000);
  expect(run.sceneId).toBe("scn_b");
  expect(run.status).toBe("playing");

  const ended = tickRun(p, { ...run, timeMs: 0, sceneId: "scn_b", status: "playing" }, 5000);
  const frozen = setRunValue(p, ended, "var_key", 9);
  expect(frozen.values.var_key).not.toBe(9);

  const codes = checkProject(p).map((issue) => issue.code);
  expect(codes).not.toContain("VIDEO_RANGE");
  expect(codes).not.toContain("BRANCH_UNCONNECTED");
});

test("跨场景延续只带走还没播完的声音，下个场景自己有声音时让位", () => {
  const p = project();
  const choice = tickRun(p, startRun(p), 1500);
  const quiet = choose(p, { ...choice, choiceId: "ch1" }, "bra_locked");
  expect(quiet.sceneId).toBe("scn_a");
  const opened = setRunValue(p, choice, "var_key", 1);
  const jumped = choose(p, opened, "bra_locked");
  expect(jumped.sceneId).toBe("scn_b");
  expect(jumped.carried).toEqual([]);

  const toQuiet = project();
  toQuiet.scenes[0].choices[0].branches[0].target = "scn_c";
  const ready = setRunValue(toQuiet, tickRun(toQuiet, startRun(toQuiet), 1500), "var_key", 1);
  const carried = choose(toQuiet, ready, "bra_locked");
  expect(carried.sceneId).toBe("scn_c");
  expect(carried.carried?.[0]?.offsetMs).toBe(1000);
  expect(carried.carried?.[0]?.outMs).toBe(4000);
});

test("淡入淡出包络、重名警告、回顾悬挂变量", () => {
  expect(audioEnvelope(1, 1000, 500, 0, 2000)).toBe(0);
  expect(audioEnvelope(0.5, 1000, 500, 1000, 2000)).toBeCloseTo(0.5);
  expect(audioEnvelope(1, 0, 500, 1800, 2000)).toBeCloseTo(0.4);

  const p = project();
  p.scenes[1].name = "开场";
  p.scenes[2].completion = {
    type: "ending",
    text: "终",
    recap: { variableIds: ["var_gone", "var_key"] },
  };
  const issues = checkProject(p);
  expect(issues.some((issue) => issue.code === "SCENE_NAME_DUP")).toBe(true);
  expect(issues.some((issue) => issue.code === "INTERP_DANGLING")).toBe(true);
  p.scenes[0].choices[0].timeoutMs = 100;
  expect(checkProject(p).some((issue) => issue.code === "CHOICE_TIMEOUT")).toBe(true);
});

test("自动备份留下上一份，演示项目不进快照", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  const first = project();
  first.revision = 1;
  first.savedAt = "2026-12-01T01:00:00.000Z";
  const second = { ...first, revision: 2, savedAt: "2026-12-01T02:00:00.000Z", name: "改过" };
  persistProjects([first]);
  persistProjects([second, { ...first, id: "prj_inn_demo", name: "示例影游" }]);
  expect(olderSnapshot(second.id, second.revision, second.savedAt)?.name).toBe("完善项");
  expect(olderSnapshot("prj_inn_demo", 1, second.savedAt)).toBeNull();
});

const uiProject = (): Project => ({
  format: "storycut-prototype/1",
  id: "prj_polish_ui",
  name: "完善项界面",
  revision: 2,
  savedAt: "2026-12-01T00:00:00.000Z",
  entry: "scn_a",
  assets: [
    { id: "ast_a", name: "画面.mp4", type: "video", durationMs: 8000, art: "hall" },
    { id: "ast_img", name: "静帧.png", type: "image", durationMs: 0 },
  ],
  variables: [{ id: "var_key", name: "钥匙", type: "number", initial: 0 }],
  scenes: [
    {
      id: "scn_a",
      name: "开场",
      art: "hall",
      fadeInMs: 240,
      videos: [{ id: "v1", assetId: "ast_a", startMs: 0, inMs: 0, outMs: 4000 }],
      subtitles: [
        {
          id: "sub1",
          text: "有人在喊你。",
          speaker: "老方",
          startMs: 0,
          endMs: 3000,
        },
      ],
      audios: [],
      choices: [
        {
          id: "ch1",
          atMs: 400,
          prompt: "怎么回应",
          timeoutMs: 8000,
          timeoutBranchId: "bra_stay",
          branches: [
            {
              id: "bra_locked",
              text: "拿出钥匙",
              target: "scn_b",
              condition: { variableId: "var_key", op: "gte", value: 1 },
              actions: [],
            },
            {
              id: "bra_stay",
              text: "先不接话",
              target: null,
              stay: true,
              condition: null,
              actions: [],
            },
          ],
        },
      ],
      completion: { type: "jump", target: "scn_b" },
    },
    {
      id: "scn_b",
      name: "下一幕",
      art: "room",
      videos: [{ id: "still", assetId: "ast_img", startMs: 0, inMs: 0, outMs: 5000 }],
      subtitles: [
        {
          id: "sub2",
          text: "字面 \\{{keep}}",
          startMs: 0,
          endMs: 4000,
        },
      ],
      audios: [],
      choices: [],
      completion: {
        type: "ending",
        text: "结束",
        recap: { variableIds: ["var_gone"] },
      },
    },
  ],
});

async function openInjected(page: Page, data: Project) {
  await page.addInitScript(
    (payload: { project: string; id: string }) => {
      localStorage.setItem("storycut.prototype.projects.v1", payload.project);
      sessionStorage.setItem("storycut.active", payload.id);
    },
    { project: JSON.stringify([data]), id: data.id },
  );
  await page.goto("/");
  await expect(page.locator(".project-name")).toHaveText(data.name);
}

test("界面：说话人名牌、置灰原因、倒计时、调试改值、留场标记、字面花括号", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openInjected(page, uiProject());
  await expect(page.getByTestId("preview-subtitle")).toContainText("老方");
  await expect(page.getByTestId("preview-subtitle")).toContainText("有人在喊你。");

  await page.getByRole("button", { name: "剧情图工作区" }).click();
  await expect(page.getByText("留在本场").first()).toBeVisible();

  await page.getByRole("button", { name: "时间轴工作区" }).click();
  await page.getByRole("button", { name: "检查", exact: true }).click();
  await expect(page.getByText("已删除的变量").first()).toBeVisible();

  await page.getByRole("button", { name: "试玩", exact: true }).click();
  await expect(page.getByTestId("scene-fade")).toHaveCount(1);
  await expect(page.getByTestId("choice-timer")).toBeVisible();
  const locked = page.getByRole("button", { name: /拿出钥匙/ });
  await expect(locked).toBeDisabled();
  await expect(locked).toHaveAttribute("title", /条件未满足：需要 钥匙/);
  await page.getByLabel("改写 钥匙").fill("1");
  await expect(locked).toBeEnabled();
  await locked.click();
  await expect(page.getByTestId("run-scene")).toHaveText("下一幕");
  await expect(page.getByTestId("game-subtitle")).toContainText("{{keep}}");
  expect(errors).toEqual([]);
});

test("静图裁剪按画面时长伸展，分割后入点归零", () => {
  const clip = { id: "v", assetId: "ast_img", startMs: 1000, inMs: 0, outMs: 5000 };
  expect(trimStillHeadAbs(clip, -500, 0)).toEqual({
    startMs: 500,
    inMs: 0,
    outMs: 5500,
  });
  expect(trimStillTailAbs(clip, 8000, STILL_MAX_MS, Number.POSITIVE_INFINITY)).toEqual({
    inMs: 0,
    outMs: 7000,
  });
  const parts = splitStillAt(clip, 1000, 3000, "v2");
  expect(parts?.[0]).toMatchObject({ startMs: 1000, inMs: 0, outMs: 2000 });
  expect(parts?.[1]).toMatchObject({ id: "v2", startMs: 3000, inMs: 0, outMs: 3000 });
});

test("图片超过 10 分钟会记入检查，跨场景延续接着原来的淡入", () => {
  const p = project();
  p.scenes[2].videos[0].outMs = STILL_MAX_MS + 1;
  expect(
    checkProject(p).some(
      (issue) => issue.code === "VIDEO_RANGE" && issue.message.includes("10 分钟"),
    ),
  ).toBe(true);

  const toQuiet = project();
  toQuiet.scenes[0].choices[0].atMs = 500;
  delete toQuiet.scenes[0].choices[0].timeoutMs;
  toQuiet.scenes[0].choices[0].branches[0].condition = null;
  toQuiet.scenes[0].choices[0].branches[0].target = "scn_c";
  const jumped = choose(
    toQuiet,
    tickRun(toQuiet, startRun(toQuiet), 500),
    "bra_locked",
  );
  const item = jumped.carried?.[0];
  expect(item?.localMs).toBe(500);
  expect(item?.spanMs).toBe(4000);
  expect(item?.fadeInMs).toBe(1000);
  expect(
    audioEnvelope(item!.volume, item!.fadeInMs, item!.fadeOutMs, item!.localMs, item!.spanMs),
  ).toBeCloseTo(0.25);
});

test("路线探索能走到条件跳转后的结局", () => {
  const p = project();
  const report = exploreRoutes(p);
  expect(report.endings.some((ending) => ending.sceneId === "scn_b")).toBe(true);
  expect(report.missed).toEqual([]);
  const lines = describeRoute(p, report);
  expect(lines[0]).toContain("1 / 1");
  expect(lines.some((line) => line.includes("有声音的下一场"))).toBe(true);
});

test("不是 PNG/JPG/WEBP/GIF 的图片不会被当成静图素材", async () => {
  const file = new File(["<svg></svg>"], "icon.svg", { type: "image/svg+xml" });
  expect(mediaKind(file)).toBeNull();
  const outcome = await importMediaFiles([file]);
  expect(outcome.imported).toEqual([]);
  expect(outcome.failures[0]?.reason).toContain("PNG");
});
