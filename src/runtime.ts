import {
  duration,
  isCompare,
  type Op,
  type Project,
  type Branch,
  type Choice,
  type Condition,
  type Scene,
  type Value,
  type Var,
} from "./model";
export type DebugEvent = {
  seq: number;
  timeMs: number;
  sceneId: string;
  type: string;
  detail: string;
  /** 显示层警告（如插值引用未定义变量）：不影响状态机流转。 */
  severity?: "warning";
};
/** 旅程回顾的结构化选择记录：场景 → 选择提示 → 所选选项（FR-021 数据源）。 */
export type RunChoice = {
  sceneId: string;
  choiceId: string;
  prompt: string;
  branchId: string;
  text: string;
};
/** 到达结局瞬间固化的回顾快照：选择序列 + 所选变量终值（原始值，不经插值）。 */
export type RunRecap = {
  choices: RunChoice[];
  variables: Array<{ id: string; value: Value }>;
};
export type Run = {
  sceneId: string;
  timeMs: number;
  values: Record<string, Value>;
  status: "playing" | "paused" | "choice" | "ending" | "error";
  choiceId: string | null;
  ending: string;
  visit: number;
  consumed: string[];
  events: DebugEvent[];
  /** 本次游玩已提交的选择序列（结构化，供旅程回顾）。 */
  choices: RunChoice[];
  /** 结局回顾快照：到达结局时固化，重新开始时随新 Run 清空。 */
  recap: RunRecap | null;
  /**
   * 当前选择点已经等待的毫秒。只在倒计时选择上累加；读档后归零。
   * 缺省按 0。后台标签页不累加（由调用方在隐藏时不调用 tickChoice）。
   */
  choiceElapsedMs?: number;
  /** 从上一个场景带过来、还没播完的延续音频。 */
  carried?: CarriedAudio[];
};
/** 跨场景延续的一段声音：从切出瞬间的素材位置接着放到出点。 */
export type CarriedAudio = {
  id: string;
  assetId: string;
  volume: number;
  offsetMs: number;
  outMs: number;
  fadeInMs?: number;
  fadeOutMs?: number;
  /** 切出瞬间已经走过的片段时长，供新场景接着算淡入淡出。 */
  localMs: number;
  /** 原片段总时长（出点减入点）。 */
  spanMs: number;
};
const log = (r: Run, type: string, detail: string) => {
  r.events = [
    ...r.events,
    {
      seq: (r.events.at(-1)?.seq ?? 0) + 1,
      timeMs: r.timeMs,
      sceneId: r.sceneId,
      type,
      detail,
    },
  ].slice(-500);
};
/** 显示层警告事件（severity=warning）：供 App 在渲染侧追加，如插值未定义变量。 */
export function warn(r: Run, detail: string) {
  log(r, "插值警告", detail);
  r.events[r.events.length - 1] = {
    ...r.events[r.events.length - 1],
    severity: "warning",
  };
}
const OP_TEXT: Record<Op, string> = {
  eq: "=",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
};
const showValue = (value: Value | undefined) =>
  value === undefined ? "未定义" : typeof value === "boolean" ? (value ? "是" : "否") : String(value);
/** 把条件写成一句人话。传入当前值时附上「当前 …」，供置灰选项说明为什么不能选。 */
export function describeCondition(
  variables: Pick<Var, "id" | "name">[],
  c: Condition | null,
  values?: Run["values"],
): string {
  if (!c) return "无条件";
  if ("all" in c)
    return `全部满足（${c.all.map((item) => describeCondition(variables, item, values)).join("，")}）`;
  if ("any" in c)
    return `任一满足（${c.any.map((item) => describeCondition(variables, item, values)).join("，")}）`;
  if ("not" in c) return `不是（${describeCondition(variables, c.not, values)}）`;
  if (!isCompare(c)) return "无条件";
  const name = variables.find((v) => v.id === c.variableId)?.name ?? "缺失变量";
  const need = `${name} ${OP_TEXT[c.op] ?? c.op} ${showValue(c.value)}`;
  if (!values) return need;
  return `需要 ${need}（当前 ${showValue(values[c.variableId])}）`;
}
export function enabled(c: Condition | null, values: Run["values"]): boolean {
  if (!c) return true;
  if ("all" in c) return c.all.every((item) => enabled(item, values));
  if ("any" in c) return c.any.some((item) => enabled(item, values));
  if ("not" in c) return !enabled(c.not, values);
  if (!isCompare(c)) return false;
  const a = values[c.variableId],
    b = c.value;
  if (typeof a !== typeof b) return false;
  switch (c.op) {
    case "eq":
      return a === b;
    case "gt":
      return a > b;
    case "gte":
      return a >= b;
    case "lt":
      return a < b;
    case "lte":
      return a <= b;
    default:
      return false;
  }
}
/** 无入口可玩（空项目 / 入口指向不存在场景）的结构化错误文案，由浮层直接呈现。 */
export const NO_PLAYABLE_SCENE =
  "项目没有可播放的场景：请先新增场景并设为入口。";
/** 跳转 / 推进时目标场景缺失（正常流程被校验拦截，此处兜底防崩）。 */
const SCENE_NOT_FOUND = "场景不存在（SCENE_NOT_FOUND）";

export function startRun(p: Project): Run {
  const entry = p.scenes.find((s) => s.id === p.entry);
  const r: Run = {
    sceneId: entry ? entry.id : (p.entry ?? ""),
    timeMs: 0,
    values: Object.fromEntries(p.variables.map((v) => [v.id, v.initial])),
    status: entry ? "playing" : "error",
    choiceId: null,
    ending: entry ? "" : NO_PLAYABLE_SCENE,
    visit: 1,
    consumed: [],
    events: [],
    choices: [],
    recap: null,
    choiceElapsedMs: 0,
    carried: [],
  };
  if (entry) log(r, "场景进入", entry.name);
  else log(r, "运行错误", r.ending);
  return r;
}
/** 玩家存档快照保留的事件上限：只带最近 50 条，槽位体积稳定（完整日志随游玩重建）。 */
export const RUN_SNAPSHOT_EVENT_LIMIT = 50;
/**
 * 存档快照：Run 本就是可序列化的纯数据（不持有函数与 DOM 引用），深拷贝后
 * 仅把事件流截尾到 RUN_SNAPSHOT_EVENT_LIMIT 条。只在 playing / paused / choice
 * 态调用；ending / error 的禁存由 UI 按钮禁用保证。
 */
export function snapshotRun(r: Run): Run {
  return {
    ...structuredClone(r),
    events: r.events.slice(-RUN_SNAPSHOT_EVENT_LIMIT),
  };
}
/**
 * 读档恢复：playing 快照落为 paused（时间停在存档点，玩家确认后手动继续），
 * choice 快照保持 choice——选项可用性由渲染层按恢复后的变量重新求值
 * （enabled(condition, values)），项目被编辑后的条件变化自然生效。
 */
export function restoredRun(snapshot: Run): Run {
  const r = structuredClone(snapshot);
  if (r.status !== "choice") r.status = "paused";
  // 读档后倒计时重计，不接着存档里已经走掉的秒数。
  r.choiceElapsedMs = 0;
  return r;
}
/** 切出瞬间还没播完的「跨场景延续」音频。出点已到的不算。 */
function bridgeCarry(scene: Scene, timeMs: number): CarriedAudio[] {
  const carried: CarriedAudio[] = [];
  for (const a of scene.audios) {
    if (!a.bridge || a.disabled) continue;
    const len = Math.max(0, a.outMs - a.inMs);
    const end = a.startMs + len;
    if (timeMs < a.startMs || timeMs >= end) continue;
    const localMs = timeMs - a.startMs;
    carried.push({
      id: a.id,
      assetId: a.assetId,
      volume: a.volume,
      offsetMs: a.inMs + localMs,
      outMs: a.outMs,
      fadeInMs: a.fadeInMs,
      fadeOutMs: a.fadeOutMs,
      localMs,
      spanMs: len,
    });
  }
  return carried;
}
function enter(r: Run, p: Project, target: string) {
  const prev = p.scenes.find((s) => s.id === r.sceneId);
  const carried = prev ? bridgeCarry(prev, r.timeMs) : [];
  const next = p.scenes.find((s) => s.id === target);
  if (!next) {
    r.status = "error";
    r.ending = SCENE_NOT_FOUND;
    log(r, "运行错误", r.ending);
    return;
  }
  log(r, "跳转", next.name);
  r.sceneId = target;
  r.timeMs = 0;
  r.visit++;
  r.consumed = [];
  r.choiceId = null;
  r.choiceElapsedMs = 0;
  r.status = "playing";
  // 下个场景自己有会出声的音频时，延续让位，避免两段床同时响。
  r.carried = next.audios.some((a) => !a.disabled) ? [] : carried;
  log(r, "场景进入", next.name);
}
export function tickRun(p: Project, old: Run, delta: number): Run {
  if (old.status !== "playing") return old;
  const r = structuredClone(old),
    s = p.scenes.find((s) => s.id === r.sceneId);
  if (!s) {
    r.status = "error";
    r.ending = SCENE_NOT_FOUND;
    log(r, "运行错误", r.ending);
    return r;
  }
  const next = Math.min(duration(s), r.timeMs + Math.max(0, delta));
  const c = [...s.choices]
    .sort((a, b) => a.atMs - b.atMs)
    .find(
      (c) => !r.consumed.includes(c.id) && c.atMs >= r.timeMs && c.atMs <= next,
    );
  if (c) {
    r.timeMs = c.atMs;
    r.status = "choice";
    r.choiceId = c.id;
    r.choiceElapsedMs = 0;
    log(r, "选择触发", c.prompt);
    if (!c.branches.some((b) => enabled(b.condition, r.values))) {
      r.status = "error";
      r.ending = "没有条件满足的选项（CHOICE_NO_ENABLED_BRANCH）";
      log(r, "运行错误", r.ending);
    }
    return r;
  }
  r.timeMs = next;
  if (next >= duration(s)) {
    if (s.completion.type === "ending") {
      r.status = "ending";
      r.ending = s.completion.text;
      // 旅程回顾快照（FR-021）：到达结局瞬间固化；变量终值为原始值，不经插值。
      // 未配置回顾的结局同样固化（成本低），是否展示由渲染层按 recap 配置决定。
      r.recap = {
        choices: structuredClone(r.choices),
        variables: (s.completion.recap?.variableIds ?? [])
          .filter((id) => id in r.values)
          .map((id) => ({ id, value: r.values[id] })),
      };
      log(r, "结局", r.ending);
    } else if (s.completion.type === "switch") {
      const hit = s.completion.cases.find(
        (c) => c.target && enabled(c.condition, r.values),
      );
      const target = hit?.target ?? s.completion.elseTarget;
      if (target) enter(r, p, target);
      else {
        r.status = "error";
        r.ending = "播放完成没有匹配的跳转（SWITCH_NO_TARGET）";
        log(r, "运行错误", r.ending);
      }
    } else if (s.completion.target) enter(r, p, s.completion.target);
  }
  return r;
}
function timeoutBranch(c: Choice, values: Run["values"]): Branch | undefined {
  if (c.timeoutBranchId) {
    const picked = c.branches.find((b) => b.id === c.timeoutBranchId);
    if (picked && enabled(picked.condition, values)) return picked;
  }
  return c.branches.find((b) => enabled(b.condition, values));
}
/**
 * 选择点倒计时。没有 timeoutMs 时原样返回（同一引用，避免空转重渲染）。
 * 到时提交默认选项；默认项当时不可用则改提交第一条可用选项。
 */
export function tickChoice(p: Project, old: Run, delta: number): Run {
  if (old.status !== "choice") return old;
  const s = p.scenes.find((x) => x.id === old.sceneId);
  const c = s?.choices.find((x) => x.id === old.choiceId);
  if (!c?.timeoutMs || c.timeoutMs <= 0) return old;
  const elapsed = (old.choiceElapsedMs ?? 0) + Math.max(0, delta);
  if (elapsed < c.timeoutMs) {
    const r = structuredClone(old);
    r.choiceElapsedMs = elapsed;
    return r;
  }
  const branch = timeoutBranch(c, old.values);
  if (!branch) return old;
  return choose(p, old, branch.id, "timeout");
}
export function choose(
  p: Project,
  old: Run,
  branchId: Branch["id"],
  via?: "timeout",
): Run {
  if (old.status !== "choice") return old;
  const s = p.scenes.find((s) => s.id === old.sceneId),
    c = s?.choices.find((c) => c.id === old.choiceId),
    b = c?.branches.find((b) => b.id === branchId);
  if (
    !s ||
    !c ||
    !b ||
    (!b.stay && !b.target) ||
    !enabled(b.condition, old.values) ||
    old.consumed.includes(c.id)
  )
    return old;
  const r = structuredClone(old);
  const next = { ...r.values };
  for (const a of b.actions) {
    const v = p.variables.find((v) => v.id === a.variableId);
    if (
      !v ||
      typeof a.value !== v.type ||
      (a.op === "add" &&
        (typeof next[a.variableId] !== "number" || typeof a.value !== "number"))
    )
      return old;
    const value =
      a.op === "add"
        ? (next[a.variableId] as number) + (a.value as number)
        : a.value;
    if (typeof value === "number" && !Number.isFinite(value)) return old;
    next[a.variableId] = value;
  }
  r.consumed.push(c.id);
  // 结构化选择记录：旅程回顾的数据源（事件流保持渲染前原值，不受插值影响）。
  r.choices.push({
    sceneId: old.sceneId,
    choiceId: c.id,
    prompt: c.prompt,
    branchId: b.id,
    text: b.text,
  });
  if (via === "timeout") log(r, "倒计时", `时间到，自动提交「${b.text}」`);
  log(r, "选择提交", b.text);
  for (const a of b.actions) {
    const v = p.variables.find((v) => v.id === a.variableId)!;
    const before = r.values[a.variableId];
    r.values[a.variableId] =
      a.op === "add" ? (before as number) + (a.value as number) : a.value;
    log(r, "变量修改", `${v.name}：${before} → ${r.values[a.variableId]}`);
  }
  if (b.stay) {
    r.status = "playing";
    r.choiceId = null;
    r.choiceElapsedMs = 0;
    log(r, "留在本场", s.name);
    return r;
  }
  enter(r, p, b.target!);
  return r;
}
/** 调试面板改写运行中的变量。结局和错误态不改，避免回顾快照和报错文案被事后改掉。 */
export function setRunValue(p: Project, old: Run, id: string, value: Value): Run {
  if (old.status === "ending" || old.status === "error") return old;
  const v = p.variables.find((x) => x.id === id);
  if (!v || typeof value !== v.type) return old;
  if (typeof value === "number" && !Number.isFinite(value)) return old;
  if (old.values[id] === value) return old;
  const r = structuredClone(old);
  const before = r.values[id];
  r.values[id] = value;
  log(r, "变量修改", `${v.name}：${before} → ${value}（调试）`);
  return r;
}
/** 从指定场景开一局。场景不存在时退回入口。变量用项目初值。 */
export function startRunAt(p: Project, sceneId: string | null | undefined): Run {
  if (!sceneId || !p.scenes.some((s) => s.id === sceneId)) return startRun(p);
  return startRun({ ...p, entry: sceneId });
}
/**
 * 试玩进度条回看（ui/play-ux）：把运行时刻移动到当前场景内的 toMs。
 * - 状态门控：仅 playing / paused 可拖；choice / ending / error 原样返回，
 *   由调用方呈现禁用观感。
 * - 向后拖：只设置 timeMs——变量、事件、consumed、场景访问计数一律不动，
 *   已触发过的选择点不会因回看重新武装。
 * - 向前拖：若越过本场景内尚未触发的选择点，停在该选择点上进 choice 态
 *   （与 tickRun 的跨越触发语义一致，等待提交，不预先应用分支动作）；
 *   无跨越则仅推进 timeMs。
 * - 事件流：每次 seek 仅记一条「回看」事件（带目标时刻），保持调试面板
 *   可见性；不复制途经区间的播放事件。
 * toMs clamp 到 [0, 场景时长)：终点由播放完成逻辑处理，拖动不可直达。
 */
export function seekRun(p: Project, run: Run, toMs: number): Run {
  if (run.status !== "playing" && run.status !== "paused") return run;
  const s = p.scenes.find((x) => x.id === run.sceneId);
  if (!s) return run;
  const target = Math.max(0, Math.min(duration(s) - 1, Math.round(toMs)));
  const r = structuredClone(run);
  r.timeMs = target;
  if (target >= run.timeMs) {
    const crossed = [...s.choices]
      .sort((a, b) => a.atMs - b.atMs)
      .find(
        (c) =>
          !run.consumed.includes(c.id) &&
          c.atMs > run.timeMs &&
          c.atMs <= target,
      );
    if (crossed) {
      r.timeMs = crossed.atMs;
      r.status = "choice";
      r.choiceId = crossed.id;
      r.choiceElapsedMs = 0;
      log(r, "回看", `跳到 ${crossed.atMs}ms 的选择点`);
      return r;
    }
  }
  log(r, "回看", `跳到 ${target}ms`);
  return r;
}

export type ExploredEnding = {
  sceneId: string;
  name: string;
  path: string[];
};
/** 用和试玩相同的规则，从入口把能点的选项都走一遍。 */
export type RouteReport = {
  endings: ExploredEnding[];
  missed: Array<{ sceneId: string; name: string }>;
  stuck: string[];
  truncated: boolean;
  visited: number;
};

const routeKey = (run: Run) =>
  `${run.status}|${run.sceneId}|${run.choiceId ?? ""}|${JSON.stringify(run.values)}|${[...run.consumed].sort().join(",")}`;

/** 把一段播放快进到下一个选择、结局或无法继续的地方。 */
function settleRun(project: Project, run: Run): Run {
  let current = run;
  for (let step = 0; step < 40; step++) {
    if (current.status !== "playing") return current;
    const next = tickRun(project, current, 1_000_000_000);
    if (
      next.status === current.status &&
      next.sceneId === current.sceneId &&
      next.timeMs === current.timeMs
    )
      return current;
    current = next;
  }
  return current;
}

export function exploreRoutes(project: Project, limit = 240): RouteReport {
  const endings: ExploredEnding[] = [];
  const seenEndings = new Set<string>();
  const stuck: string[] = [];
  const seen = new Set<string>();
  let visited = 0;
  const queue: Array<{ run: Run; path: string[] }> = [
    { run: startRun(project), path: [] },
  ];
  while (queue.length && visited < limit) {
    const item = queue.shift()!;
    const run = settleRun(project, item.run);
    const key = routeKey(run);
    if (seen.has(key)) continue;
    seen.add(key);
    visited += 1;
    const scene = project.scenes.find((item) => item.id === run.sceneId);
    if (run.status === "ending") {
      if (!seenEndings.has(run.sceneId)) {
        seenEndings.add(run.sceneId);
        endings.push({
          sceneId: run.sceneId,
          name: scene?.name ?? run.ending,
          path: item.path,
        });
      }
      continue;
    }
    if (run.status === "error") {
      stuck.push(run.ending || "运行错误");
      continue;
    }
    if (run.status !== "choice") {
      stuck.push(`「${scene?.name ?? run.sceneId}」播完没有去处`);
      continue;
    }
    const choice = scene?.choices.find((item) => item.id === run.choiceId);
    const open =
      choice?.branches.filter((branch) => enabled(branch.condition, run.values)) ??
      [];
    if (!open.length) {
      stuck.push(`「${scene?.name ?? "当前场景"}」没有可选选项`);
      continue;
    }
    for (const branch of open) {
      const next = choose(project, run, branch.id);
      if (next === run) continue;
      queue.push({ run: next, path: [...item.path, branch.text] });
    }
  }
  const missed = project.scenes
    .filter(
      (scene) => scene.completion.type === "ending" && !seenEndings.has(scene.id),
    )
    .map((scene) => ({ sceneId: scene.id, name: scene.name }));
  return {
    endings,
    missed,
    stuck: [...new Set(stuck)].slice(0, 8),
    truncated: queue.length > 0,
    visited,
  };
}

export function describeRoute(project: Project, report: RouteReport): string[] {
  const total = project.scenes.filter(
    (scene) => scene.completion.type === "ending",
  ).length;
  const brief = (path: string[]) => {
    if (path.length <= 6) return path.join(" → ");
    return `${path.slice(0, 3).join(" → ")} → … → ${path.slice(-2).join(" → ")}`;
  };
  const lines = [
    `用播放规则走到 ${report.endings.length} / ${total} 个结局。`,
  ];
  if (report.truncated) lines.push("路线太多，这次没有走完，结果只覆盖一部分。");
  for (const ending of report.endings)
    lines.push(
      `可到达「${ending.name}」${ending.path.length ? `：${brief(ending.path)}` : ""}`,
    );
  for (const miss of report.missed) lines.push(`还没走到「${miss.name}」`);
  for (const item of report.stuck) lines.push(`卡住：${item}`);
  return lines;
}
