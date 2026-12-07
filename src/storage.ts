import { demoProject, type Project } from "./model";
import type { Run } from "./runtime";
export const STORAGE_KEY = "storycut.prototype.projects.v1";
// Shape checks protect the UI from malformed persisted data. Semantic problems
// (unconnected branches, invalid ranges, incompatible values) remain editable.
const record = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null;
const str = (x: unknown) => typeof x === "string";
const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const val = (x: unknown) => num(x) || typeof x === "boolean";
const arr = (x: unknown, predicate: (x: unknown) => boolean) =>
  Array.isArray(x) && x.every(predicate);
const base = (x: unknown): x is Record<string, unknown> =>
  record(x) && str(x.id);
const action = (x: unknown) =>
  base(x) &&
  str(x.variableId) &&
  ["set", "add"].includes(String(x.op)) &&
  val(x.value);
const compareCond = (x: unknown) =>
  record(x) &&
  str(x.variableId) &&
  str(x.op) &&
  val(x.value) &&
  x.all === undefined &&
  x.any === undefined &&
  x.not === undefined;
const conditionShape = (x: unknown): boolean => {
  if (!record(x)) return false;
  if (Array.isArray(x.all)) return x.all.length > 0 && x.all.every(conditionShape);
  if (Array.isArray(x.any)) return x.any.length > 0 && x.any.every(conditionShape);
  if (x.not !== undefined) return conditionShape(x.not);
  return compareCond(x);
};
const branch = (x: unknown) =>
  base(x) &&
  str(x.text) &&
  (x.target === null || str(x.target)) &&
  (x.condition === null || conditionShape(x.condition)) &&
  arr(x.actions, action) &&
  (x.stay === undefined || typeof x.stay === "boolean");
const switchCase = (x: unknown) =>
  base(x) &&
  compareCond(x.condition) &&
  (x.target === null || str(x.target));
// 内置插画键全集（与 model.ts 的 ArtKey 保持同步）。插画是纯呈现字段：
// 校验只要求它是字符串，旧版本记录里的已退役键（door/open/leave 等）也能通过，
// 随后由 normalizeProject 归一为当前可渲染的占位，避免一条旧记录拖垮整个列表。
const ART_KEYS = [
  "fog",
  "desk",
  "sign",
  "hall",
  "stairs",
  "fourth",
  "room",
  "night",
  "dawnlobby",
  "bus",
  "dawn",
  "black",
] as const;
const SCENE_ART_KEYS = new Set<string>([...ART_KEYS, "media"]);
const ASSET_ART_KEYS = new Set<string>([...ART_KEYS, "audio"]);
// 字幕字体栈键全集（与 model.ts 的 SubtitleFontKey 保持同步）。
const SUBTITLE_FONT_KEYS = new Set<string>([
  "sans",
  "hei",
  "song",
  "kai",
  "fang",
  "mono",
]);
// 字幕基础样式（可选呈现字段）：逐字段类型校验，旧记录没有 style 也能加载。
const subtitleStyle = (x: unknown) =>
  record(x) &&
  (x.fontFamily === undefined ||
    (str(x.fontFamily) && SUBTITLE_FONT_KEYS.has(x.fontFamily))) &&
  (x.size === undefined || num(x.size)) &&
  (x.color === undefined || str(x.color)) &&
  (x.strokeColor === undefined || str(x.strokeColor)) &&
  (x.bold === undefined || typeof x.bold === "boolean") &&
  (x.italic === undefined || typeof x.italic === "boolean") &&
  (x.underline === undefined || typeof x.underline === "boolean") &&
  (x.align === undefined ||
    ["left", "center", "right"].includes(String(x.align))) &&
  (x.vpos === undefined ||
    ["top", "middle", "bottom"].includes(String(x.vpos)));
// 影游首页配置（可选一等公民字段，设计蓝本 §3）：旧记录没有 home 也能加载；
// 带 home 的记录按「图像映射唯一形态」逐字段校验形状——热区条件与分支条件
// 同款结构校验，动作复用既有的 action 谓词。形状非法的记录按既有语义整条
// 拒绝（同其他字段）。旧菜单模式记录的 mode / layout / menu / visualAssetId
// 成为未知字段被自然忽略（零迁移；菜单配置过但没框选过热区的项目加载后
// hotspots 为空，由 HOME_NO_START 警告引导去编辑器框选）。
const menuCondition = (x: unknown) =>
  x === undefined || x === null || conditionShape(x);
// 图像映射热区：type 在六类型枚举内、rect 四值为 0-1 有限数、label 为字符串；
// showLabel 可选布尔（缺省 true）；可见/可用条件复用 menuCondition，动作复用
// action，未知字段忽略。
const homeHotspot = (x: unknown) =>
  base(x) &&
  [
    "start",
    "continue",
    "load",
    "settings",
    "credits",
    "gallery",
  ].includes(String(x.type)) &&
  str(x.label) &&
  record(x.rect) &&
  [x.rect.x, x.rect.y, x.rect.w, x.rect.h].every(
    (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1,
  ) &&
  (x.showLabel === undefined || typeof x.showLabel === "boolean") &&
  menuCondition(x.visible) &&
  menuCondition(x.enabled) &&
  (x.actions === undefined || arr(x.actions, action));
// 面板部件区域（三期可设计面板）：kind 在枚举内、rect 四值 0-1 有限数。
const PANEL_REGION_KINDS = [
  "back",
  "slot-0",
  "slot-1",
  "slot-2",
  "slot-auto",
  "volume",
  "toggle-subtitles",
  "reserved",
  "deco",
];
const panelRegion = (x: unknown) =>
  base(x) &&
  PANEL_REGION_KINDS.includes(String(x.kind)) &&
  record(x.rect) &&
  [x.rect.x, x.rect.y, x.rect.w, x.rect.h].every(
    (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1,
  );
const panelSkin = (x: unknown) =>
  record(x) &&
  (x.imageAssetId === undefined || x.imageAssetId === null || str(x.imageAssetId)) &&
  arr(x.regions, panelRegion);
const homeConfig = (x: unknown) =>
  record(x) &&
  (x.title === undefined || str(x.title)) &&
  (x.subtitle === undefined || str(x.subtitle)) &&
  (x.author === undefined || str(x.author)) &&
  (x.musicAssetId === undefined || x.musicAssetId === null || str(x.musicAssetId)) &&
  // 底图引用与热区数组均可选；旧记录的 mode / layout / menu / visualAssetId
  // 不再校验（未知字段忽略，零迁移）。
  (x.imageAssetId === undefined || x.imageAssetId === null || str(x.imageAssetId)) &&
  (x.hotspots === undefined || arr(x.hotspots, homeHotspot)) &&
  // 可设计面板皮肤：load / settings 各自可选，坏形状整皮拒绝。
  (x.panels === undefined ||
    (record(x.panels) &&
      (x.panels.load === undefined || x.panels.load === null || panelSkin(x.panels.load)) &&
      (x.panels.settings === undefined || x.panels.settings === null || panelSkin(x.panels.settings)))) &&
  (x.logoText === undefined || x.logoText === null || str(x.logoText)) &&
  (x.warning === undefined || x.warning === null || str(x.warning)) &&
  // 检查点自动档开关（可选，缺省关）：形状校验同其他布尔字段。
  (x.checkpoint === undefined || typeof x.checkpoint === "boolean");
function isProject(p: unknown): p is Project {
  if (
    !base(p) ||
    p.format !== "storycut-prototype/1" ||
    !str(p.name) ||
    !num(p.revision) ||
    !str(p.savedAt) ||
    !(p.entry === null || str(p.entry))
  )
    return false;
  return (
    arr(
      p.assets,
      (x) =>
        base(x) &&
        str(x.name) &&
        ["video", "audio", "image"].includes(String(x.type)) &&
        num(x.durationMs) &&
        // 内置艺术键、缩略图与来源文件名为可选字段：旧记录没有它们也能加载。
        (x.art === undefined || x.art === null || str(x.art)) &&
        (x.thumb === undefined || str(x.thumb)) &&
        (x.source === undefined || str(x.source)),
    ) &&
    arr(
      p.variables,
      (x) =>
        base(x) &&
        str(x.name) &&
        ["number", "boolean"].includes(String(x.type)) &&
        val(x.initial),
    ) &&
    // 影游首页可选：旧记录没有它也能加载；带 home 的记录逐字段校验形状。
    (p.home === undefined || homeConfig(p.home)) &&
    (p.graphPositions === undefined ||
      (record(p.graphPositions) &&
        Object.values(p.graphPositions).every(
          (point) =>
            record(point) && num(point.x) && num(point.y),
        ))) &&
    arr(
      p.scenes,
      (x) =>
        base(x) &&
        str(x.name) &&
        (x.chapter === undefined || str(x.chapter)) &&
        // 插画是呈现层字段：接受任意字符串（含旧版本退役键），加载后归一。
        str(x.art) &&
        (x.fadeInMs === undefined || num(x.fadeInMs)) &&
        arr(
          x.videos,
          (v) =>
            base(v) &&
            str(v.assetId) &&
            // startMs 可缺省：顺序拼接时代的旧记录加载时按累计和迁移。
            (v.startMs === undefined || num(v.startMs)) &&
            num(v.inMs) &&
            num(v.outMs) &&
            (v.fadeInMs === undefined || num(v.fadeInMs)) &&
            (v.fadeOutMs === undefined || num(v.fadeOutMs)) &&
            // 静音（「分离音频」伴生标记）可选：旧记录没有它也能加载。
            (v.muted === undefined || typeof v.muted === "boolean"),
        ) &&
        arr(
          x.subtitles,
          (v) =>
            base(v) &&
            str(v.text) &&
            num(v.startMs) &&
            num(v.endMs) &&
            // 样式可选：旧记录没有它也能加载；带 style 的记录逐字段校验形状。
            (v.style === undefined || subtitleStyle(v.style)) &&
            (v.speaker === undefined || str(v.speaker)),
        ) &&
        arr(
          x.audios,
          (v) =>
            base(v) &&
            str(v.assetId) &&
            num(v.startMs) &&
            num(v.inMs) &&
            num(v.outMs) &&
            num(v.volume) &&
            // 泳道号可选：旧记录没有 lane 也能加载，加载后由 first-fit 推导兜底。
            (v.lane === undefined || num(v.lane)) &&
            (v.fadeInMs === undefined || num(v.fadeInMs)) &&
            (v.fadeOutMs === undefined || num(v.fadeOutMs)) &&
            (v.bridge === undefined || typeof v.bridge === "boolean"),
        ) &&
        arr(
          x.choices,
          (c) =>
            base(c) &&
            num(c.atMs) &&
            str(c.prompt) &&
            arr(c.branches, branch) &&
            (c.timeoutMs === undefined || num(c.timeoutMs)) &&
            (c.timeoutBranchId === undefined || str(c.timeoutBranchId)),
        ) &&
        record(x.completion) &&
        ((x.completion.type === "ending" &&
          str(x.completion.text) &&
          // 结局图鉴登记（二期）可选：旧记录没有它也能加载；带 gallery 的逐字段校验。
          (x.completion.gallery === undefined ||
            (record(x.completion.gallery) &&
              (x.completion.gallery.title === undefined || str(x.completion.gallery.title)) &&
              (x.completion.gallery.desc === undefined || str(x.completion.gallery.desc)) &&
              (x.completion.gallery.hint === undefined || str(x.completion.gallery.hint))))) ||
          (x.completion.type === "jump" &&
            (x.completion.target === null || str(x.completion.target))) ||
          (x.completion.type === "switch" &&
            arr(x.completion.cases, switchCase) &&
            (x.completion.elseTarget === null || str(x.completion.elseTarget)))),
    )
  );
}
/**
 * 视频轨自由摆放迁移：顺序拼接时代的记录没有 `startMs`，加载时按数组顺序
 * 累计和推导；已有 `startMs` 的记录原样保留。同时把旧版本退役的插画键归一为
 * 当前可渲染的占位（场景 → "media"，素材 → 清除字段按类型回退）。
 * 原地修改并返回同一引用。
 */
export function normalizeProject(p: Project): Project {
  for (const asset of p.assets) {
    if (asset.art !== undefined && !ASSET_ART_KEYS.has(asset.art))
      delete asset.art;
  }
  for (const scene of p.scenes) {
    if (!SCENE_ART_KEYS.has(scene.art)) scene.art = "media";
    let at = 0;
    for (const v of scene.videos) {
      if (v.startMs === undefined) v.startMs = at;
      at += Math.max(0, v.outMs - v.inMs);
    }
  }
  return p;
}

/**
 * 「打开即复原」的内置演示项目集合：用户对它们的任何编辑都不落盘，
 * 下次打开（含刷新恢复）一律回到内置原稿；副本 / 模板 / 导出不受影响。
 */
export const EPHEMERAL_PROJECT_IDS: readonly string[] = ["prj_inn_demo"];
const isEphemeral = (id: string) => EPHEMERAL_PROJECT_IDS.includes(id);
/**
 * 已退役的旧内置演示（如《门后的声音》）：设计上已被整体替换，本地残留的
 * 旧记录在加载与写入两侧都直接丢弃，不在首页出现陈旧副本。
 */
export const RETIRED_PROJECT_IDS: readonly string[] = ["prj_door_demo"];
const isRetired = (id: string) => RETIRED_PROJECT_IDS.includes(id);

export function loadProjects(): { projects: Project[]; error: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { projects: [demoProject()], error: "" };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every(isProject))
      throw new Error("保存数据格式无效");
    parsed.forEach(normalizeProject);
    // 用户显式清空过项目列表时尊重该状态（首页据此显示空态引导）；
    // 其余情况仍保证内置演示始终可用。
    if (!parsed.length) return { projects: [], error: "" };
    // 演示项目打开即复原：剔除旧版本遗留的演示记录，始终注入内置原稿；
    // 退役演示的旧记录一并丢弃。
    // （缺失才补回）。
    const kept = parsed.filter(
      (p) => !isEphemeral(p.id) && !isRetired(p.id),
    );
    const builtins: Project[] = [normalizeProject(demoProject())];
    return { projects: [...builtins, ...kept], error: "" };
  } catch (e) {
    return {
      projects: [demoProject()],
      error: `本地存储不可读取：${e instanceof Error ? e.message : "访问被拒绝"}。当前可继续编辑并下载 JSON，旧记录未覆盖。`,
    };
  }
}
export function persistProjects(projects: Project[]) {
  // 演示项目不落盘（打开即复原）；退役演示不回流。用户的任何修改都不进入演示记录。
  const kept = projects.filter(
    (p) => !isEphemeral(p.id) && !isRetired(p.id),
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  rememberSnapshots(kept);
}
const SNAPSHOT_KEY = "storycut.prototype.snapshots.v1";
const SNAPSHOTS_PER_PROJECT = 5;
type ProjectSnapshot = {
  projectId: string;
  savedAt: string;
  revision: number;
  project: Project;
};
function readSnapshots(): ProjectSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ProjectSnapshot =>
        record(item) &&
        str(item.projectId) &&
        str(item.savedAt) &&
        num(item.revision) &&
        isProject(item.project),
    );
  } catch {
    return [];
  }
}
/**
 * 每次成功写入项目列表时，给用户项目滚存最近几份 JSON。
 * 演示内置项目不进这里：演示本就不落盘。
 * 快照写失败不影响项目本身的保存。
 */
function rememberSnapshots(projects: Project[]) {
  try {
    let list = readSnapshots();
    for (const project of projects) {
      if (isEphemeral(project.id) || isRetired(project.id)) continue;
      const head = list.find((item) => item.projectId === project.id);
      if (
        head &&
        head.revision === project.revision &&
        head.savedAt === project.savedAt
      )
        continue;
      const mine = list.filter((item) => item.projectId === project.id);
      const others = list.filter((item) => item.projectId !== project.id);
      list = [
        {
          projectId: project.id,
          savedAt: project.savedAt,
          revision: project.revision,
          project,
        },
        ...mine,
      ]
        .slice(0, SNAPSHOTS_PER_PROJECT)
        .concat(others);
    }
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list));
  } catch {
    /* 自动备份是附加保护，配额不够时静默放弃 */
  }
}
/** 比当前这份更早的一份自动备份；没有则返回 null。 */
export function olderSnapshot(
  projectId: string,
  revision: number,
  savedAt: string,
): Project | null {
  const older = readSnapshots()
    .filter((item) => item.projectId === projectId)
    .find((item) => !(item.revision === revision && item.savedAt === savedAt));
  return older ? structuredClone(older.project) : null;
}
// 模板是完整 Project 形状的文档，独立存于单独键，不进入项目列表。
export const TEMPLATES_KEY = "storycut.prototype.templates.v1";
/** 读取模板列表；形状校验复用项目校验函数，损坏数据整表丢弃并给出原因。 */
export function loadTemplates(): { templates: Project[]; error: string } {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return { templates: [], error: "" };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every(isProject))
      throw new Error("模板数据格式无效");
    parsed.forEach(normalizeProject);
    return { templates: parsed, error: "" };
  } catch (e) {
    return {
      templates: [],
      error: `模板不可读取：${e instanceof Error ? e.message : "访问被拒绝"}。`,
    };
  }
}
/** 写入模板列表；成功返回 true，失败返回 false，由调用方决定提示文案。 */
export function persistTemplates(templates: Project[]): boolean {
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}
// ---- 试玩玩家存档：每项目 4 槽（3 手动 + 1 检查点自动），独立键，不进项目列表 ----
// 独立键的意义：演示项目（prj_inn_demo）是 ephemeral，不落项目列表，但玩家
// 存档在这里照常读写——「演示随便改、存档照样续」。结构损坏按单条丢弃，
// 一条坏记录只作废自己的槽位，不拖垮同键的其余存档。
export const RUNS_KEY = "storycut.prototype.runs.v1";
/** 手动存档槽位：0..2（试玩页脚存读档弹窗只展示这三个）。 */
export const RUN_MANUAL_SLOTS = 3;
/** 槽位号上限（手动 0..2 + 检查点 3）：isRunSave 的合法范围校验用。 */
export const RUN_SAVE_SLOTS = 4;
/** 检查点自动档专用槽（AUTO）：随场景进入覆盖写，不占用手动 0..2 槽。 */
export const RUN_AUTO_SAVE_SLOT = 3;
export type RunSave = {
  projectId: string;
  /** 槽位号 0..RUN_SAVE_SLOTS-1（0..2 手动，3=AUTO 检查点），同项目同槽位覆盖写。 */
  slot: number;
  savedAt: string;
  /** 存档时刻的 Run 全量数据（事件流已按快照上限截尾）。 */
  run: Run;
};
const debugEvent = (x: unknown) =>
  record(x) &&
  num(x.seq) &&
  num(x.timeMs) &&
  str(x.sceneId) &&
  str(x.type) &&
  str(x.detail) &&
  (x.severity === undefined || x.severity === "warning");
const runChoice = (x: unknown) =>
  record(x) &&
  str(x.sceneId) &&
  str(x.choiceId) &&
  str(x.prompt) &&
  str(x.branchId) &&
  str(x.text);
const isRun = (x: unknown): x is Run =>
  record(x) &&
  str(x.sceneId) &&
  num(x.timeMs) &&
  record(x.values) &&
  Object.values(x.values).every(val) &&
  ["playing", "paused", "choice", "ending", "error"].includes(String(x.status)) &&
  (x.choiceId === null || str(x.choiceId)) &&
  str(x.ending) &&
  num(x.visit) &&
  arr(x.consumed, str) &&
  arr(x.events, debugEvent) &&
  arr(x.choices, runChoice) &&
  (x.recap === null ||
    (record(x.recap) &&
      arr(x.recap.choices, runChoice) &&
      arr(x.recap.variables, (v) => record(v) && str(v.id) && val(v.value)))) &&
  (x.choiceElapsedMs === undefined || num(x.choiceElapsedMs)) &&
  (x.carried === undefined ||
    arr(
      x.carried,
      (c) =>
        record(c) &&
        str(c.id) &&
        str(c.assetId) &&
        num(c.volume) &&
        num(c.offsetMs) &&
        num(c.outMs),
    ));
const isRunSave = (x: unknown): x is RunSave =>
  record(x) &&
  str(x.projectId) &&
  typeof x.slot === "number" &&
  Number.isInteger(x.slot) &&
  x.slot >= 0 &&
  x.slot < RUN_SAVE_SLOTS &&
  str(x.savedAt) &&
  isRun(x.run);
/** 读取全部玩家存档：单条形状不符即丢弃（该槽变空），整键坏 JSON 返回空表与原因。 */
export function loadRunSaves(): { saves: RunSave[]; error: string } {
  try {
    const raw = localStorage.getItem(RUNS_KEY);
    if (!raw) return { saves: [], error: "" };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("存档数据格式无效");
    return { saves: parsed.filter(isRunSave), error: "" };
  } catch (e) {
    return {
      saves: [],
      error: `玩家存档不可读取：${e instanceof Error ? e.message : "访问被拒绝"}。`,
    };
  }
}
/** 写入一个存档槽（同项目同槽位覆盖）；失败返回 false，由调用方提示。 */
export function persistRunSave(save: RunSave): boolean {
  try {
    const { saves } = loadRunSaves();
    const next = saves.filter(
      (s) => !(s.projectId === save.projectId && s.slot === save.slot),
    );
    localStorage.setItem(RUNS_KEY, JSON.stringify([...next, save]));
    return true;
  } catch {
    return false;
  }
}
// ---- 结局图鉴达成记录（首页板块二期，§3.2③）：独立键，与项目列表无关 ----
// 试玩每次到达「已登记图鉴」的结局即 upsert 一条；按 projectId+sceneId 去重并
// 保留最早 hitAt（「首次达成」语义）。单条形状不符即丢弃，坏 JSON 返回空表，
// 均不炸全局（与玩家存档同一套容错口径）。
export const ENDINGS_KEY = "storycut.prototype.endings.v1";
export type EndingRecord = {
  projectId: string;
  /** 图鉴 ID = 结局场景 id。 */
  sceneId: string;
  /** 首次达成时刻（ISO 字符串）。 */
  hitAt: string;
};
const isEndingRecord = (x: unknown): x is EndingRecord =>
  record(x) && str(x.projectId) && str(x.sceneId) && str(x.hitAt);
/** 读取全部达成记录：单条形状不符丢弃，整键坏 JSON 返回空表。 */
export function loadEndingRecords(): EndingRecord[] {
  try {
    const raw = localStorage.getItem(ENDINGS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEndingRecord);
  } catch {
    return [];
  }
}
/** 记录一次结局达成：同项目同结局已存在时保留最早 hitAt，否则追加新记录。 */
export function recordEndingHit(projectId: string, sceneId: string): void {
  try {
    const records = loadEndingRecords();
    const sameKey = records.filter(
      (r) => r.projectId === projectId && r.sceneId === sceneId,
    );
    const earliest = sameKey.length
      ? sameKey.reduce((a, b) => (a.hitAt <= b.hitAt ? a : b))
      : { projectId, sceneId, hitAt: new Date().toISOString() };
    const next = [
      ...records.filter(
        (r) => !(r.projectId === projectId && r.sceneId === sceneId),
      ),
      earliest,
    ];
    localStorage.setItem(ENDINGS_KEY, JSON.stringify(next));
  } catch {
    /* 达成记录可选，写入失败不影响试玩 */
  }
}
