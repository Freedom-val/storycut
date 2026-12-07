import { test, expect } from "@playwright/test";
import {
  assetArt,
  assetReferences,
  demoProject,
  newProject,
  duration,
  type Value,
} from "../src/model";
import { startRun, tickRun, choose, enabled } from "../src/runtime";
import { checkProject } from "../src/validation";
import { loadProjects, persistProjects, STORAGE_KEY } from "../src/storage";

const byId = (p: ReturnType<typeof demoProject>) =>
  new Map(p.scenes.map((s) => [s.id, s]));

test("短演示：开场→分支→结局，重复提交与初值隔离", () => {
  const p = demoProject();
  let r = startRun(p);
  r = tickRun(p, r, 15000);
  expect(r.sceneId).toBe("scn_desk");
  expect(r.timeMs).toBe(0);
  r = tickRun(p, r, 8000);
  expect(r.status).toBe("choice");
  expect(r.timeMs).toBe(6000);
  const waiting = tickRun(p, r, 30000);
  expect(waiting).toEqual(r);
  r = choose(p, r, "bra_demo_right");
  r = choose(p, r, "bra_demo_right");
  expect(r.events.filter((e) => e.type === "选择提交")).toHaveLength(1);
  expect(r.sceneId).toBe("scn_end_dawn");
  r = tickRun(p, r, 10000);
  expect(r.status).toBe("ending");
  expect(r.ending).toContain("通用结局");
  expect(p.variables.map((v) => v.initial)).toEqual([false]);
  expect(startRun(p).values).toEqual({ var_flag: false });
});

test("短演示左线：置标记后经走廊到结局", () => {
  const p = demoProject();
  let r = startRun(p);
  r = tickRun(p, r, 15000);
  r = tickRun(p, r, 8000);
  r = choose(p, r, "bra_demo_left");
  expect(r.values.var_flag).toBe(true);
  expect(r.sceneId).toBe("scn_hall");
  r = tickRun(p, r, 10000);
  expect(r.sceneId).toBe("scn_end_dawn");
  r = tickRun(p, r, 10000);
  expect(r.status).toBe("ending");
});

test("数据变体决定条件、动作、目标和结局", () => {
  const p = demoProject();
  const b = byId(p)
    .get("scn_desk")!
    .choices[0].branches.find((x) => x.id === "bra_demo_left")!;
  b.condition = { variableId: "var_flag", op: "eq", value: true };
  let r = startRun(p);
  r = tickRun(p, r, 15000);
  r = tickRun(p, r, 8000);
  expect(enabled(b.condition, r.values)).toBe(false);
  b.condition = null;
  b.target = "scn_end_dawn";
  r = choose(p, r, "bra_demo_left");
  expect(r.sceneId).toBe("scn_end_dawn");
  expect(r.values.var_flag).toBe(true);
  expect(tickRun(p, r, 10000).ending).toContain("通用结局");
});

test("操作类型失败时整组不提交", () => {
  const p = demoProject();
  const b = byId(p)
    .get("scn_desk")!
    .choices[0].branches.find((x) => x.id === "bra_demo_right")!;
  b.actions = [
    { id: "act_bad", variableId: "var_flag", op: "add", value: 1 },
  ];
  let r = startRun(p);
  r = tickRun(p, r, 15000);
  r = tickRun(p, r, 8000);
  const before = r;
  r = choose(p, r, "bra_demo_right");
  expect(r).toEqual(before);
});

test("诊断覆盖入口、空场景、失联、素材和时间", () => {
  const p = demoProject();
  p.entry = null;
  byId(p).get("scn_hall")!.videos = [];
  byId(p).get("scn_desk")!.choices[0].branches[0].target = "missing";
  byId(p).get("scn_desk")!.completion = { type: "jump", target: "missing" };
  byId(p).get("scn_road")!.videos[0].assetId = "missing";
  byId(p).get("scn_road")!.subtitles[0].startMs = 5000;
  byId(p).get("scn_road")!.subtitles[0].endMs = 1000;
  const codes = new Set(checkProject(p).map((i) => i.code));
  expect(codes.has("ENTRY_MISSING")).toBe(true);
  expect(codes.has("SCENE_EMPTY")).toBe(true);
  expect(codes.has("ASSET_MISSING")).toBe(true);
  expect(
    [...codes].some((c) => c.includes("TARGET") || c.includes("COMPLETION")),
  ).toBe(true);
  expect(
    [...codes].some((c) => c.includes("SUBTITLE") || c.includes("RANGE")),
  ).toBe(true);
});

test("保存恢复保持编辑引用，存储不可用提供原因且不覆盖记录", () => {
  const data = new Map<string, string>();
  const mock = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: mock,
  });
  const p = { ...demoProject(), id: "prj_roundtrip" };
  p.scenes[0].subtitles[0].text = "已编辑";
  p.scenes[1].choices[0].branches[0].target = "scn_end_dawn";
  persistProjects([p]);
  const roundtrip = loadProjects().projects.find((x) => x.id === p.id);
  expect(roundtrip).toEqual(p);
  const saved = data.get(STORAGE_KEY);
  mock.getItem = () => {
    throw new Error("不可访问");
  };
  expect(loadProjects().error).toContain("不可访问");
  expect(data.get(STORAGE_KEY)).toBe(saved);
});

test("比较运算边界、布尔条件和全禁用选择", () => {
  const values = { n: 0, b: false };
  for (const [op, value, want] of [
    ["eq", 0, true],
    ["gt", 0, false],
    ["gte", 0, true],
    ["lt", 0, false],
    ["lte", 0, true],
    ["gt", -1, true],
    ["lt", 1, true],
  ] as const)
    expect(enabled({ variableId: "n", op, value }, values)).toBe(want);
  expect(enabled({ variableId: "b", op: "eq", value: false }, values)).toBe(
    true,
  );
  expect(enabled({ variableId: "b", op: "eq", value: true }, values)).toBe(
    false,
  );

  const p = demoProject();
  let run = startRun(p);
  run = tickRun(p, run, 15000);
  run = tickRun(p, run, 8000);
  expect(run.status).toBe("choice");
  const choice = byId(p).get("scn_desk")!.choices[0];
  expect(
    choice.branches.every((b) => enabled(b.condition, run.values)),
  ).toBe(true);
  for (const b of choice.branches) {
    b.condition = { variableId: "var_flag", op: "eq", value: true };
  }
  expect(
    choice.branches.every((b) => enabled(b.condition, run.values)),
  ).toBe(false);
  expect(tickRun(p, run, 1).status).toBe("choice");
});

test("损坏存储安全回退且不抹掉原记录", () => {
  const broken = JSON.stringify([
    {
      ...demoProject(),
      id: "prj_broken",
      scenes: [
        {
          ...demoProject().scenes[0],
          completion: { type: "ending", text: null },
        },
      ],
    },
  ]);
  let written = false;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => broken,
      setItem: () => {
        written = true;
      },
    },
  });
  expect(loadProjects().error).toContain("格式无效");
  expect(loadProjects().projects[0]).toEqual(demoProject());
  expect(written).toBe(false);
});

test("片段按绝对起点覆盖时间轴：边界切换、空隙回落场景插画", async () => {
  const { artAt } = await import("../src/model");
  const p = demoProject();
  const s = byId(p).get("scn_desk")!;
  expect(artAt(p, s, 0)).toBe("desk");
  expect(artAt(p, s, 9999)).toBe("desk");
  // 追加第二段并右移，制造空隙
  s.videos.push({
    id: "vcl_desk_extra",
    assetId: "ast_hall",
    startMs: 14000,
    inMs: 0,
    outMs: 6000,
  });
  expect(artAt(p, s, 11000)).toBe("desk"); // 空隙回落场景插画
  expect(artAt(p, s, 14000)).toBe("hall");
  expect(duration(s)).toBe(20000);
});

test("素材引用保护统计引用场景，导入素材使用占位插画", () => {
  const p = demoProject();
  expect(assetReferences(p, "ast_fog")).toEqual(["开场"]);
  expect(assetReferences(p, "ast_desk")).toEqual(["分支点"]);
  expect(assetReferences(p, "ast_indoor")).toHaveLength(4);
  expect(assetReferences(p, "ast_missing")).toEqual([]);
  byId(p).get("scn_desk")!.videos = [];
  expect(assetReferences(p, "ast_desk")).toEqual([]);

  const [fog] = p.assets;
  expect(assetArt(fog!)).toBe("fog");
  const imported = {
    id: "ast_x",
    name: "clip.mp4",
    type: "video" as const,
    durationMs: 1000,
  };
  expect(assetArt(imported)).toBe("media");
  expect(assetArt({ ...imported, type: "audio" })).toBe("audio");
});

test("旧记录与新字段互相兼容，损坏形状仍被拒绝", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    },
  });
  const legacy = { ...demoProject(), id: "prj_legacy" };
  persistProjects([legacy]);
  const loadedLegacy = loadProjects();
  expect(loadedLegacy.error).toBe("");
  expect(loadedLegacy.projects.find((x) => x.id === legacy.id)).toEqual(legacy);

  const p = { ...demoProject(), id: "prj_imported" };
  p.assets.push({
    id: "ast_imported",
    name: "clip.mp4",
    type: "video",
    durationMs: 1234,
    thumb: "data:image/jpeg;base64,AAAA",
    source: "clip.mp4",
  });
  persistProjects([p]);
  const loaded = loadProjects();
  expect(loaded.error).toBe("");
  const roundtrip = loaded.projects.find((x) => x.id === p.id)!;
  expect(roundtrip.assets.at(-1)).toEqual({
    id: "ast_imported",
    name: "clip.mp4",
    type: "video",
    durationMs: 1234,
    thumb: "data:image/jpeg;base64,AAAA",
    source: "clip.mp4",
  });
  expect(checkProject(roundtrip)).toEqual([]);

  data.set(
    STORAGE_KEY,
    JSON.stringify([{ ...p, assets: [{ ...p.assets[0], thumb: 7 }] }]),
  );
  expect(loadProjects().error).toContain("格式无效");
});

test("旧版退役插画键归一为 media 占位，退役演示旧记录被丢弃", () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    },
  });
  const userOld = JSON.parse(JSON.stringify(demoProject())) as Record<
    string,
    unknown
  > & { id: string };
  userOld.id = "prj_user_old";
  for (const s of userOld.scenes as Array<{ art: string }>) s.art = "street";
  for (const a of userOld.assets as Array<{ art?: string }>) a.art = "open";
  userOld.home = {
    title: "老项目",
    hotspots: [
      {
        id: "hs_old_start",
        type: "start",
        label: "开始游戏",
        rect: { x: 0.3, y: 0.6, w: 0.3, h: 0.12 },
      },
    ],
  };
  const staleDemo = JSON.parse(JSON.stringify(demoProject())) as {
    id: string;
  };
  staleDemo.id = "prj_door_demo";
  data.set(STORAGE_KEY, JSON.stringify([staleDemo, userOld]));

  const loaded = loadProjects();
  expect(loaded.error).toBe("");
  const restored = loaded.projects.find((x) => x.id === "prj_user_old")!;
  expect(restored).toBeDefined();
  for (const s of restored.scenes) expect(s.art).toBe("media");
  for (const a of restored.assets) expect(a.art).toBeUndefined();
  expect(checkProject(restored)).toEqual([]);
  expect(loaded.projects.some((x) => x.id === "prj_door_demo")).toBe(false);
  expect(loaded.projects.some((x) => x.id === "prj_inn_demo")).toBe(true);
});

test("变量类型守卫：add 只用于 number、eq 是 boolean 唯一算子", () => {
  const p = demoProject();
  expect(checkProject(p)).toEqual([]);
  const branch = byId(p)
    .get("scn_desk")!
    .choices[0].branches.find((x) => x.id === "bra_demo_left")!;
  branch.condition = { variableId: "var_flag", op: "gte", value: true };
  expect(checkProject(p).some((i) => i.code === "CONDITION_TYPE")).toBe(true);
});

export type { Value };
