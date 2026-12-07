import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Magnet,
  Volume2,
  VolumeX,
  ChevronsLeft,
  ChevronsRight,
  CopyPlus,
  Flag,
  FlagTriangleRight,
  Diamond,
  Film,
  Music2,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import SceneArt from "./SceneArt";
import ContextMenu, { type ContextMenuItem } from "./ContextMenu";
import {
  assignAudioLanes,
  audioOverlaps,
  audioSpan,
  AUDIO_LANE_COUNT,
  AUDIO_MAX_PER_SCENE,
  cropAudioEnd,
  cropAudioStart,
  cropIn,
  cropOut,
  moveAudio,
  moveClip,
  moveSubtitle,
  removeClip,
  sourceOffsetAt,
  spanInterior,
  splitAudio,
  splitSubtitle,
  splittableClipsAt,
  subtitleOverlaps,
  subtitleSpan,
  trimAudioHeadAbs,
  trimAudioTailAbs,
  trimSubtitleHead,
  trimSubtitleTail,
  videoSpan,
  isSliver,
  trimHeadAbs,
  trimStillHeadAbs,
  trimStillTailAbs,
  trimTailAbs,
  videoOverlaps,
  cropStillIn,
  cropStillOut,
  type ClipKind,
} from "./clipOps";
import {
  assetArt,
  duration,
  time,
  uid,
  visualOutLimit,
  type Audio,
  type Choice,
  type Project,
  type Scene,
  type Selection,
  type Subtitle,
  type Video,
} from "./model";
/**
 * 轨道标签列宽（px）：`.tracks` 的 grid-template-columns 第一列宽度。
 * 播放头整体定位在 `.tracks` 内，必须减去标签列宽才能与片段轨道对齐；
 * 这里从实际的标签列 DOM 测得（见 Timeline 中的 labelRef），
 * 仅在测量尚未完成时退回 CSS 中的同值常量，避免出现第二份不一致的魔法数。
 */
const TRACK_LABEL_WIDTH_FALLBACK = 112;
/**
 * 标尺 / 播放头的键盘步长（毫秒）。小步对齐剪映：30fps 一帧 ≈ 33ms；
 * Shift 加速仍为 1s。
 */
const STEP_SMALL_MS = 33;
const STEP_LARGE_MS = 1000;
/** 拖动移动的启动阈值（px）：小于它仍视为单击选中，避免误触移动。 */
const MOVE_THRESHOLD_PX = 4;
/**
 * 选择点拖拽的落点冲突容差（px）：目标时刻与既有选择点的像素距离小于它时视为
 * 同一时刻，拒绝落点。与拖拽排序共用 4px 启动阈值，避免两套不一致的魔法数。
 */
const CHOICE_CONFLICT_PX = 16;
/** 选择点键盘微调步长（毫秒）：选中后 Alt + ←/→ 每次移动 100ms。 */
const CHOICE_NUDGE_MS = 100;
/** 标尺主刻度候选步长（毫秒），从里面挑一个让主刻度数量落在 5–8 个。 */
const RULER_STEP_CANDIDATES_MS = [1000, 2000, 5000, 10000, 15000, 30000, 60000];
const RULER_MIN_MAJORS = 5;
const RULER_MAX_MAJORS = 8;
/** 两个主刻度之间插入的副刻度数量。 */
const RULER_MINORS_PER_MAJOR = 4;
/**
 * 挑选主刻度步长：取第一个能使主刻度数量落在 5–8 个的候选步长（长场景用大步长，
 * 短场景用小步长）；极端短场景（候选都不满足）退回最小步长。
 */
function rulerStepMs(durationMs: number): number {
  for (const step of RULER_STEP_CANDIDATES_MS) {
    const count = Math.floor(durationMs / step) + 1;
    if (count >= RULER_MIN_MAJORS && count <= RULER_MAX_MAJORS) return step;
  }
  return RULER_STEP_CANDIDATES_MS[0];
}
/** 标尺刻度位置（毫秒）：主刻度含 0 与末尾，副刻度均匀插在主刻度之间。 */
function rulerTicks(durationMs: number): { majors: number[]; minors: number[] } {
  const step = rulerStepMs(durationMs);
  const unit = step / (RULER_MINORS_PER_MAJOR + 1);
  const majors: number[] = [];
  const minors: number[] = [];
  for (let i = 0; i * step <= durationMs; i++) {
    majors.push(i * step);
    for (let k = 1; k <= RULER_MINORS_PER_MAJOR; k++) {
      const at = i * step + k * unit;
      if (at < durationMs) minors.push(at);
    }
  }
  return { majors, minors };
}
/**
 * 标尺单击、标尺刮擦、播放头拖拽三处共用的换算：
 * 把指针的 clientX 映射为场景时间轴上的整数毫秒，并 clamp 到 [0, duration]。
 * `origin` 为时间轴内容区左边缘，`trackWidth` 为内容区像素宽度。
 */
export function seekFromClientX(
  clientX: number,
  origin: number,
  trackWidth: number,
  durationMs: number,
): number {
  if (trackWidth <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, (clientX - origin) / trackWidth));
  return Math.round(ratio * durationMs);
}

/** 编辑工具栏的命令集合：全部由 App 提供，与快捷键共用同一份实现。 */
export type TimelineTools = {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  split: () => void;
  duplicate: () => void;
  remove: () => void;
  /** 向左 / 向右裁剪：与 Q / W 快捷键同一条命令通道（`run("crop-in"/"crop-out")`）。 */
  trimIn: () => void;
  trimOut: () => void;
  /** 停用 / 启用片段（对齐剪映「停用片段 V」）：与 V 键共用同一份实现。
   *  V 键走「选中片段」（`toggleDisabled()`），菜单项走具体 kind / id。 */
  toggleDisabled: () => void;
  toggleDisabledFor: (kind: "video" | "subtitle" | "audio", id: string) => void;
};

/**
 * 轨头开关（对齐剪映轨头 🔒👁🔊）：全部是**视图状态**，不进模型、不进导出、
 * 不产生撤销记录。由 App 持有并下发，Timeline 只读用于禁用交互与渲染，通过
 * `onToggleTrack` 上报切换意图。
 * - `muteAudio` 音频轨静音：试玩 / 预览该轨全部音频不发声（轨级优先于片段级）。
 * - `hideSubtitles` 字幕轨隐藏：预览不显示字幕。
 * - `lockVideo` / `lockSubtitles` / `lockAudio` 轨道锁定：该轨片段禁用拖动 / 裁剪 /
 *   右键编辑项与 V 键停用，选中与查看仍然可用。
 */
export type TrackView = {
  muteAudio: boolean;
  hideSubtitles: boolean;
  lockVideo: boolean;
  lockSubtitles: boolean;
  lockAudio: boolean;
};
export type TrackFlagKey = keyof TrackView;
export const DEFAULT_TRACK_VIEW: TrackView = {
  muteAudio: false,
  hideSubtitles: false,
  lockVideo: false,
  lockSubtitles: false,
  lockAudio: false,
};

/**
 * 轨头开关按钮（对齐剪映轨头 🔒👁🔊）：状态常显小图标 + 悬停说明，可 Tab 聚焦，
 * `aria-pressed` 标注开关态。开关是纯视图态，由 App 持有并通过 onToggle 上报切换。
 */
function TrackToggle({
  testid,
  pressed,
  label,
  hint,
  onToggle,
  children,
}: {
  testid: string;
  pressed: boolean;
  label: string;
  hint: string;
  onToggle?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`track-toggle${pressed ? " active" : ""}`}
      data-testid={testid}
      aria-pressed={pressed}
      aria-label={label}
      title={hint}
      onClick={onToggle}
    >
      {children}
    </button>
  );
}

/**
 * 片段剪贴板与属性剪贴板：状态与命令本体都在 App（快捷键 Ctrl+C/X/V、
 * Ctrl+Shift+C/V 与右键菜单共用同一份实现），这里只拿到菜单渲染所需的
 * 只读快照（剪贴板里的片段类型、是否已有属性）与按 id 调用的命令。
 */
export type TimelineClipboard = {
  /** 剪贴板中的片段类型；null = 剪贴板为空。菜单据此启用「粘贴到播放头」。 */
  kind: ClipKind | null;
  /** 属性剪贴板是否已有内容（本期只有音频音量）。 */
  hasProps: boolean;
  copy: (kind: ClipKind, id: string) => void;
  cut: (kind: ClipKind, id: string) => void;
  paste: () => void;
  copyProps: (kind: ClipKind, id: string) => void;
  pasteProps: (kind: ClipKind, id: string) => void;
  rippleDelete: (kind: ClipKind, id: string) => void;
};

/** 拖拽裁剪的本地预览帧：拖动中只改这里，松手才经一次 edit() 提交。 */
type TrimPreview = {
  id: string;
  edge: "in" | "out";
  startMs: number;
  inMs: number;
  outMs: number;
  /**
   * 按下瞬间的场景总时长。裁剪会实时改变总时长，若渲染跟着缩放，指针 → 毫秒
   * 的速率就会与标尺刻度脱节（末位片段的边条更是恒钉在轨道右端不动），所以
   * 拖拽期间整条主轴冻结在这个值上，松手提交后才切回实时时长重排。
   */
  dMs: number;
  /** 角标位置（视口坐标），跟随指针。 */
  x: number;
  y: number;
};

export default function Timeline({
  scene: s,
  project: p,
  timeMs,
  selection,
  seek,
  select,
  edit,
  playFrom,
  addChoice,
  addSubtitle,
  playing = false,
  onScrubStart,
  onScrubEnd,
  tools,
  notify,
  range,
  onRangeIn,
  onRangeOut,
  onRangeClear,
  track,
  onToggleTrack,
  clipboard,
}: {
  scene: Scene;
  project: Project;
  timeMs: number;
  selection: Selection | null;
  seek: (n: number) => void;
  select: (s: Selection) => void;
  /** 项目变更入口，与属性面板共用同一份（structuredClone + revision + dirty）。 */
  edit: (fn: (p: Project) => void) => void;
  /** 从给定时间轴位置开始播放，语义与预览的播放按钮一致。 */
  playFrom: (ms: number) => void;
  addChoice: () => void;
  addSubtitle: () => void;
  /** 预览是否正在播放；拖拽 / 刮擦开始时据此决定是否暂停。 */
  playing?: boolean;
  /** 拖拽或刮擦开始：交由 App 暂停播放并记住原状态。 */
  onScrubStart?: () => void;
  /** 拖拽或刮擦结束：交由 App 从新位置恢复播放。 */
  onScrubEnd?: () => void;
  /** 编辑工具栏命令（撤销 / 重做 / 分割 / 克隆 / 删除）。 */
  tools: TimelineTools;
  /** 全局提示（toast）：选择点拖拽落点冲突等编辑态反馈复用同一入口。 */
  notify: (text: string) => void;
  /** 试玩区间（视图态）：null 表示全片。标尺可视化与循环都消费它。 */
  range: { inMs: number; outMs: number } | null;
  /** 设入点（= 当前播放头）；越界守卫与 toast 在 App。 */
  onRangeIn: () => void;
  /** 设出点（= 当前播放头）；出点 ≤ 入点时 App toast 拒绝。 */
  onRangeOut: () => void;
  /** 清除区间，恢复全片。 */
  onRangeClear: () => void;
  /** 轨头开关状态（视图态，由 App 持有）；缺省视为全部关闭，保证未接线时零回归。 */
  track?: TrackView;
  /** 切换某个轨头开关；由 App 更新视图态，不进模型。 */
  onToggleTrack?: (key: TrackFlagKey) => void;
  /** 片段剪贴板（状态快照 + 命令）：右键菜单的复制 / 剪切 / 粘贴 / 波纹删除。 */
  clipboard: TimelineClipboard;
}) {
  // 拖拽裁剪与片段移动的本地预览状态先于 d 声明：拖拽期间 d 要冻结在按下
  // 瞬间的总时长上，松手提交后才切回实时时长。
  const [trim, setTrim] = useState<TrimPreview | null>(null);
  /** 片段移动（自由摆放）的本地预览：拖动中只改这里，松手经一次 edit() 提交。 */
  const [move, setMove] = useState<{
    id: string;
    startMs: number;
    dMs: number;
  } | null>(null);
  // 裁剪拖拽会实时改变场景总时长，渲染若跟着缩放，主轴就变成"跟着裁剪变焦"，
  // 拖动速率与标尺刻度脱节。因此拖拽中主轴冻结在 trim.dMs，松手提交后（trim
  // 归零）才切回实时总时长，按新时长一次性重排。与 beginTrim 的 msPerPx 同源。
  const d = trim
    ? trim.dMs
    : move
      ? move.dMs
      : Math.max(1000, duration(s));
  const width = (ms: number) => `${(100 * ms) / d}%`;
  const active = (id: string) => (selection?.id === id ? " selected" : "");
  const ticks = rulerTicks(d);
  // 轨头开关（视图态）：未接线时全部视为关闭，保证既有调用方零回归。
  const tv: TrackView = track ?? DEFAULT_TRACK_VIEW;
  const locked = (kind: "video" | "subtitle" | "audio") =>
    kind === "video" ? tv.lockVideo : kind === "subtitle" ? tv.lockSubtitles : tv.lockAudio;
  /** 磁性吸附是 Timeline 本地视图态（不入模型、不进导出）：默认开启。 */
  const [snapEnabled, setSnapEnabled] = useState(true);
  // 音频泳道分配（泳道版式）：纯函数推导（手动 lane 优先、缺省 first-fit），
  // 每次渲染重算；拖拽 / 裁剪守卫与片段渲染共用同一份口径。
  const audioLanes = assignAudioLanes(s.audios);
  const audioLaneOf = (id: string) => audioLanes.get(id) ?? 0;
  // 泳道行数 = 最大有效泳道 + 1（无音频至少 1 行）；拖拽预览临时开的新行在
  // 渲染处合并（见音频区 JSX），这里只算持久数据决定的基线行数。
  let audioLaneRows = 1;
  for (const lane of audioLanes.values())
    audioLaneRows = Math.max(audioLaneRows, lane + 1);
  // 拖拽状态：播放头手柄（head）与标尺刮擦（ruler）同时只允许一个生效。
  const [drag, setDrag] = useState<"head" | "ruler" | null>(null);
  /** 标尺悬停位置（内容区比例）；null 表示未悬停，拖动中一律为 null。 */
  const [hoverPct, setHoverPct] = useState<number | null>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [labelWidth, setLabelWidth] = useState(TRACK_LABEL_WIDTH_FALLBACK);
  // 用 ref 记住「按下那一刻」的播放状态：拖拽中的 seek 会把 playing 变为 false，
  // 若在 pointerup 里读渲染期闭包，恢复播放的判断就会失效。
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const scrubPlayingRef = useRef(false);
  // 从 DOM 实测标签列宽，避免与 CSS 的 84px 出现两份不一致的常量。
  useEffect(() => {
    const el = labelRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setLabelWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 卸载时取消挂起的刮擦帧，避免组件卸载后 seek 打到已卸载的轨道几何上。
  useEffect(
    () => () => {
      if (scrubRafRef.current !== null)
        cancelAnimationFrame(scrubRafRef.current);
    },
    [],
  );
  /** 标尺内容区（去掉标签列）相对视口的左边缘与宽度。 */
  const rulerArea = () => {
    const b = rulerRef.current!.getBoundingClientRect();
    // .ruler 本身就坐在标签列右侧，其左边缘即内容原点，宽度即内容区宽度。
    return { origin: b.left, width: b.width };
  };
  const seekFromRuler = (clientX: number) => {
    const { origin, width: w } = rulerArea();
    seek(seekFromClientX(clientX, origin, w, duration(s)));
  };
  /** 标尺悬停指示：把指针横坐标换算成内容区比例，clamp 到 [0, 1]。 */
  const hoverRatio = (clientX: number): number | null => {
    const { origin, width: w } = rulerArea();
    if (w <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - origin) / w));
  };
  const beginScrub = (kind: "head" | "ruler") => {
    setDrag(kind);
    // 拖动中不显示悬停线。
    setHoverPct(null);
    // 正在播放时先暂停并记住状态，避免播放循环把拖拽位置回跳。
    scrubPlayingRef.current = playingRef.current;
    if (scrubPlayingRef.current) onScrubStart?.();
  };
  // 刮擦 rAF 合帧：pointermove 的频率远高于渲染帧率，直接每次 seek 会让
  // Timeline 全量重渲染跟不上指针（每片段多张 SVG 胶片帧 + 预览联动）。
  // 只记录最新横坐标，每渲染帧最多 seek 一次——视觉上播放头逐帧贴住指针。
  const scrubRafRef = useRef<number | null>(null);
  const scrubXRef = useRef(0);
  const applyScrub = () => {
    scrubRafRef.current = null;
    const { origin, width: w } = rulerArea();
    // 拖拽中实时定位；换算成整数毫秒并 clamp 到 [0, duration]。
    seek(seekFromClientX(scrubXRef.current, origin, w, duration(s)));
  };
  const moveScrub = (e: PointerEvent<HTMLElement>) => {
    if (!drag) return;
    scrubXRef.current = e.clientX;
    if (scrubRafRef.current === null)
      scrubRafRef.current = requestAnimationFrame(applyScrub);
    e.preventDefault();
  };
  const endScrub = (e?: PointerEvent<HTMLElement>) => {
    if (!drag) return;
    // 松手结算：取消挂起的合帧回调并立即应用最后位置，保证落点精确。
    if (scrubRafRef.current !== null) {
      cancelAnimationFrame(scrubRafRef.current);
      applyScrub();
    }
    setDrag(null);
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    // 松手位置保持不变，并在此从新位置恢复此前的播放状态。
    if (scrubPlayingRef.current) onScrubEnd?.();
    scrubPlayingRef.current = false;
  };
  /** 播放头的键盘定位（←/→ 30fps 一帧 ≈33ms、Shift 加速 1s、Home/End）。 */
  const nudge = (ms: number) => {
    seek(Math.max(0, Math.min(duration(s), Math.round(ms))));
  };
  const onHeadKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? STEP_LARGE_MS : STEP_SMALL_MS;
    if (e.key === "ArrowLeft") nudge(timeMs - step);
    else if (e.key === "ArrowRight") nudge(timeMs + step);
    else if (e.key === "Home") nudge(0);
    else if (e.key === "End") nudge(duration(s));
    else return;
    e.preventDefault();
  };
  // ---- 拖拽裁剪（左右白色边条）：拖动中只做本地预览，松手一次 edit() 提交 ----
  const trimRef = useRef<{
    id: string;
    assetId: string;
    edge: "in" | "out";
    pointerId: number;
    startX: number;
    origStartMs: number;
    origIn: number;
    origOut: number;
    maxOut: number;
    /** 重叠硬边界：左缘不得越过前一片段终点，右缘不得越过后一片段起点。 */
    prevEnd: number;
    nextStart: number;
    msPerPx: number;
    /** 按下瞬间的场景总时长：与 msPerPx 的分子同值，拖拽中作为渲染比例。 */
    dMs: number;
    still: boolean;
    value: { startMs: number; inMs: number; outMs: number };
  } | null>(null);
  const beginTrim = (
    e: PointerEvent<HTMLElement>,
    v: Video,
    edge: "in" | "out",
  ) => {
    if (e.button !== 0) return;
    // 视频轨锁定：裁剪边条直接忽略。
    if (locked("video")) {
      notify("轨道已锁定，无法裁剪片段");
      return;
    }
    // 边条的指针事件不再冒泡到片段本体，避免同时启动拖拽排序。
    e.stopPropagation();
    const widthPx = trackRef.current?.getBoundingClientRect().width ?? 0;
    if (widthPx <= 0) return;
    // 自由摆放的重叠硬边界：其他片段要么整体在前（终点 ≤ 本段起点），
    // 要么整体在后（起点 ≥ 本段终点），取其极值作为边条不可越过的墙。
    const len = Math.max(0, v.outMs - v.inMs);
    const end = v.startMs + len;
    let prevEnd = 0;
    let nextStart = Number.POSITIVE_INFINITY;
    for (const other of s.videos) {
      if (other.id === v.id) continue;
      const otherEnd = other.startMs + Math.max(0, other.outMs - other.inMs);
      if (otherEnd <= v.startMs + 1) prevEnd = Math.max(prevEnd, otherEnd);
      if (other.startMs >= end - 1)
        nextStart = Math.min(nextStart, other.startMs);
    }
    trimRef.current = {
      id: v.id,
      assetId: v.assetId,
      edge,
      pointerId: e.pointerId,
      startX: e.clientX,
      origStartMs: v.startMs,
      origIn: v.inMs,
      origOut: v.outMs,
      maxOut: visualOutLimit(
        p.assets.find((a) => a.id === v.assetId),
        v.outMs,
      ),
      still: p.assets.find((a) => a.id === v.assetId)?.type === "image",
      prevEnd,
      nextStart,
      // 像素 → 毫秒：轨道宽度对应场景总时长，与片段定位用同一比例。
      msPerPx: d / widthPx,
      dMs: d,
      value: { startMs: v.startMs, inMs: v.inMs, outMs: v.outMs },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setTrim({
      id: v.id,
      edge,
      startMs: v.startMs,
      inMs: v.inMs,
      outMs: v.outMs,
      dMs: d,
      x: e.clientX,
      y: e.clientY,
    });
  };
  const moveTrim = (e: PointerEvent<HTMLElement>) => {
    const t = trimRef.current;
    if (!t || e.pointerId !== t.pointerId) return;
    // delta 是相对按下点的绝对位移，必须从「原始片段」出发计算，再覆盖到
    // t.value——如果在不断演化的预览值上继续叠加，就会把同一个 delta 重复计入。
    const base: Video = {
      id: t.id,
      assetId: t.assetId,
      startMs: t.origStartMs,
      inMs: t.origIn,
      outMs: t.origOut,
    };
    const delta = (e.clientX - t.startX) * t.msPerPx;
    // 边缘时刻的磁性吸附：左缘以目标起点、右缘以目标终点找最近吸附目标；
    // 吸附值经 trimHeadAbs / trimTailAbs 的 clamp 收口，天然不会越过
    // 重叠墙与素材边界（吸附不得绕过守卫）。
    const trackBox = trackRef.current?.getBoundingClientRect();
    const pxPerMs = trackBox ? trackBox.width / Math.max(1, t.dMs) : 0;
    const exclude = { kind: "video" as const, id: t.id };
    let guide: number | null = null;
    let deltaIn = delta;
    let endMsOut = t.origStartMs + (t.origOut - t.origIn) + delta;
    if (pxPerMs > 0) {
      if (t.edge === "in") {
        const sn = snapMs(t.origStartMs + delta, pxPerMs, exclude);
        if (sn.snapped !== null) {
          deltaIn = sn.ms - t.origStartMs;
          guide = sn.snapped;
        }
      } else {
        const sn = snapMs(endMsOut, pxPerMs, exclude);
        if (sn.snapped !== null) {
          endMsOut = sn.ms;
          guide = sn.snapped;
        }
      }
    }
    let next: { startMs: number; inMs: number; outMs: number };
    if (t.still) {
      // 静图没有源时间轴：左右缘都只改画面时长，入点保持 0。
      if (t.edge === "in") next = trimStillHeadAbs(base, deltaIn, t.prevEnd, t.maxOut);
      else {
        const tail = trimStillTailAbs(base, endMsOut, t.maxOut, t.nextStart);
        next = { startMs: t.origStartMs, inMs: tail.inMs, outMs: tail.outMs };
      }
    } else if (t.edge === "in") {
      // 左缘：可见左缘跟随指针，startMs 与源入点同步右移 / 左移（可扩），
      // 不越过前一片段终点、不出素材开头、长度至少保留 MIN_CLIP_MS。
      const head = trimHeadAbs(base, deltaIn, t.prevEnd);
      next = { ...head, outMs: t.origOut };
    } else {
      // 右缘：可见右缘跟随指针，换算成出点；不越过后一片段起点、不出素材末尾。
      const tail = trimTailAbs(base, endMsOut, t.maxOut, t.nextStart);
      next = { startMs: t.origStartMs, inMs: t.origIn, outMs: tail.outMs };
    }
    t.value = next;
    setSnapGuide(guide);
    setTrim({ ...next, id: t.id, edge: t.edge, dMs: t.dMs, x: e.clientX, y: e.clientY });
    e.stopPropagation();
    e.preventDefault();
  };
  const endTrim = (e?: PointerEvent<HTMLElement>) => {
    const t = trimRef.current;
    if (!t) return;
    trimRef.current = null;
    e?.stopPropagation();
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    const { startMs, inMs, outMs } = t.value;
    setTrim(null);
    setSnapGuide(null);
    // 没有实际变化时不提交：一次拖拽最多产生一条历史记录。
    if (startMs === t.origStartMs && inMs === t.origIn && outMs === t.origOut)
      return;
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.videos.find((x) => x.id === t.id);
      if (!target) return;
      target.startMs = startMs;
      target.inMs = inMs;
      target.outMs = outMs;
    });
    select({ kind: "video", id: t.id });
  };
  // ---- 片段移动（自由摆放）：整体平移，松手经重叠检查后一次 edit() 提交 ----
  const moveRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    /** 按下瞬间指针相对片段起点的偏移（毫秒），保证抓取点不跳。 */
    grabOffsetMs: number;
    /** 按下瞬间的场景总时长：移动中冻结比例，松手后按新总时长重排。 */
    dMs: number;
    /** 按下瞬间的片段长度：吸附时对起点 / 终点两侧分别找目标用。 */
    len: number;
    startMs: number;
  } | null>(null);
  const beginMove = (e: PointerEvent<HTMLElement>, v: Video) => {
    if (e.button !== 0) return;
    // 视频轨锁定：拖动直接忽略（选中与查看仍然可用）。
    if (locked("video")) {
      notify("轨道已锁定，无法拖动片段");
      return;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pointerMs = ((e.clientX - box.left) / box.width) * d;
    moveRef.current = {
      id: v.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      grabOffsetMs: pointerMs - v.startMs,
      dMs: d,
      len: Math.max(0, v.outMs - v.inMs),
      startMs: v.startMs,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveMove = (e: PointerEvent<HTMLElement>) => {
    const m = moveRef.current;
    if (!m || e.pointerId !== m.pointerId) return;
    if (!m.moved) {
      if (
        Math.abs(e.clientX - m.startX) < MOVE_THRESHOLD_PX &&
        Math.abs(e.clientY - m.startY) < MOVE_THRESHOLD_PX
      )
        return;
      m.moved = true;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pxPerMs = box.width / Math.max(1, m.dMs);
    const pointerMs = ((e.clientX - box.left) / box.width) * m.dMs;
    const raw = Math.max(0, Math.round(pointerMs - m.grabOffsetMs));
    const len = m.len;
    // 磁性吸附：起点与终点各自找最近目标，取偏差更小的一侧；吸附候选
    // 若会与其他片段重叠则放弃（吸附不得成为绕过重叠检查的通道）。
    const s1 = snapMs(raw, pxPerMs, { kind: "video", id: m.id });
    const s2 = snapMs(raw + len, pxPerMs, { kind: "video", id: m.id });
    const okStart = (v: number) => !videoOverlaps(s.videos, m.id, v);
    const d1 = s1.snapped !== null && okStart(s1.ms) ? Math.abs(s1.ms - raw) : Infinity;
    const d2 =
      s2.snapped !== null && okStart(s2.ms - len) ? Math.abs(s2.ms - (raw + len)) : Infinity;
    let start = raw;
    let guide: number | null = null;
    if (d1 <= d2 && d1 !== Infinity) {
      start = Math.max(0, s1.ms);
      guide = s1.snapped;
    } else if (d2 !== Infinity) {
      start = Math.max(0, s2.ms - len);
      guide = s2.snapped;
    }
    m.startMs = start;
    setSnapGuide(guide);
    setMove({ id: m.id, startMs: m.startMs, dMs: m.dMs });
    e.preventDefault();
  };
  const endMove = (e?: PointerEvent<HTMLElement>) => {
    const m = moveRef.current;
    if (!m) return;
    moveRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setMove(null);
    setSnapGuide(null);
    if (!m.moved) return; // 未越过阈值：交给 click 选中，零回归
    const current = s.videos.find((v) => v.id === m.id);
    if (!current || current.startMs === m.startMs) return;
    // 自由摆放「禁止重叠」：落点与任何其他片段相交即回弹，toast 说明。
    if (videoOverlaps(s.videos, m.id, m.startMs)) {
      notify("片段不能重叠，请移动到空白位置。");
      return;
    }
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.videos.find((x) => x.id === m.id);
      if (target) Object.assign(target, moveClip(target, m.startMs));
    });
    select({ kind: "video", id: m.id });
  };
  // ---- 选择点拖拽定位（◆ 标记）：位移 ≥4px 进入拖动，松手一次 edit() 提交 ----
  const [choiceDrag, setChoiceDrag] = useState<{
    id: string;
    /** 拖动中的本地预览时刻（未提交）。 */
    atMs: number;
    /** 时间气泡位置（视口坐标），跟随指针。 */
    x: number;
    y: number;
  } | null>(null);
  const choiceDragRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    origAtMs: number;
    atMs: number;
  } | null>(null);
  /** 拖动结束后抑制随之而来的 click，避免用旧时刻再选中一次。 */
  const choiceSuppressClickRef = useRef(false);
  /** 选择点合法区间：[1, duration-1] 整数毫秒（不允许贴到场景两端）。 */
  const clampChoiceMs = (ms: number) =>
    Math.max(1, Math.min(Math.max(1, duration(s) - 1), Math.round(ms)));
  /**
   * 目标时刻是否已被其他选择点占用：把「时刻差」换算成内容区像素宽度，
   * 小于 16px 视为同一时刻。换算几何与标尺共用 rulerArea()，不另起一份。
   */
  const choiceConflict = (id: string, atMs: number): boolean => {
    const { width: w } = rulerArea();
    const total = Math.max(1, duration(s));
    if (w <= 0) return s.choices.some((c) => c.id !== id && c.atMs === atMs);
    const pxPerMs = w / total;
    return s.choices.some(
      (c) => c.id !== id && Math.abs(c.atMs - atMs) * pxPerMs < CHOICE_CONFLICT_PX,
    );
  };
  /**
   * 把选择点落到目标时刻：clamp → 冲突检查 → 一次 edit() 提交（一条历史）。
   * 冲突时 toast 提示且不修改，返回 false，由调用方回弹预览。
   */
  const commitChoiceAt = (id: string, atMs: number): boolean => {
    const current = s.choices.find((c) => c.id === id);
    if (!current) return false;
    const target = clampChoiceMs(atMs);
    if (target === current.atMs) return false;
    if (choiceConflict(id, target)) {
      notify("该时刻已有选择点，请调整位置。");
      return false;
    }
    edit((proj) => {
      const choice = proj.scenes
        .find((x) => x.id === s.id)
        ?.choices.find((x) => x.id === id);
      if (choice) choice.atMs = target;
    });
    // 选中该选择点并让播放头跟随新时刻，属性面板与时间轴保持同一份数据。
    select({ kind: "choice", id });
    seek(target);
    return true;
  };
  const beginChoiceDrag = (e: PointerEvent<HTMLElement>, c: Choice) => {
    if (e.button !== 0) return;
    choiceSuppressClickRef.current = false;
    choiceDragRef.current = {
      id: c.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      origAtMs: c.atMs,
      atMs: c.atMs,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveChoiceDrag = (e: PointerEvent<HTMLElement>) => {
    const drag = choiceDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved) {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      // 位移 < 4px 仍按点击处理，选中语义零回归。
      if (Math.hypot(dx, dy) < MOVE_THRESHOLD_PX) return;
      drag.moved = true;
    }
    const { origin, width: w } = rulerArea();
    const pxPerMs = w / Math.max(1, duration(s));
    // 磁性吸附:吸附失败时回落到原换算值。
    const sn = snapMs(
      seekFromClientX(e.clientX, origin, w, duration(s)),
      pxPerMs,
      { kind: "choice", id: drag.id },
    );
    drag.atMs = clampChoiceMs(sn.ms);
    setSnapGuide(sn.snapped);
    setChoiceDrag({ id: drag.id, atMs: drag.atMs, x: e.clientX, y: e.clientY });
    e.preventDefault();
  };
  const endChoiceDrag = (e?: PointerEvent<HTMLElement>) => {
    const drag = choiceDragRef.current;
    if (!drag) return;
    choiceDragRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setChoiceDrag(null);
    setSnapGuide(null);
    if (!drag.moved) return; // 未越过阈值：交给 click 选中，零回归
    choiceSuppressClickRef.current = true;
    commitChoiceAt(drag.id, drag.atMs);
  };
  /** 键盘微调：选中选择点后 Alt + ←/→ 移动 ±100ms，走同一冲突 / clamp 守卫。 */
  const onChoiceKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    c: Choice,
  ) => {
    if (!e.altKey) return;
    const step =
      e.key === "ArrowLeft"
        ? -CHOICE_NUDGE_MS
        : e.key === "ArrowRight"
          ? CHOICE_NUDGE_MS
          : 0;
    if (!step) return;
    if (selection?.id !== c.id) return;
    e.preventDefault();
    commitChoiceAt(c.id, c.atMs + step);
  };

  // ---- 磁性吸附：拖动字幕 / 音频 / 选择点时，把边缘时刻吸附到播放头、选择点、
  // 其他片段（三轨）的起止与轨道两端；吸附瞬间画一条竖向参考线横贯所有轨。 ----
  const SNAP_PX = 8;
  /** 吸附参考线的渲染时刻（内容毫秒）；null 表示隐藏。 */
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  /**
   * 收集吸附目标时刻：播放头、选择点、视频 / 字幕 / 音频片段（排除被拖对象）
   * 的起止，以及轨道两端。所有拖动手势共用同一份目标清单，保证吸附手感一致。
   */
  const snapTargets = (exclude: {
    kind: "video" | "subtitle" | "audio" | "choice";
    id: string;
  }): number[] => {
    const targets = [0, duration(s), timeMs];
    for (const c of s.choices)
      if (!(exclude.kind === "choice" && c.id === exclude.id))
        targets.push(c.atMs);
    for (const v of s.videos) {
      if (exclude.kind === "video" && v.id === exclude.id) continue;
      targets.push(v.startMs, v.startMs + Math.max(0, v.outMs - v.inMs));
    }
    for (const x of s.subtitles) {
      if (exclude.kind === "subtitle" && x.id === exclude.id) continue;
      targets.push(x.startMs, x.endMs);
    }
    for (const a of s.audios) {
      if (exclude.kind === "audio" && a.id === exclude.id) continue;
      targets.push(a.startMs, a.startMs + Math.max(0, a.outMs - a.inMs));
    }
    return targets;
  };
  /**
   * 把目标时刻吸附到最近目标：像素阈值换算成毫秒（阈值 8px，几何与标尺同源）。
   * 命中返回 `{ ms: 目标, snapped: 目标 }`，未命中返回原值与 null。
   */
  const snapMs = (
    ms: number,
    pxPerMs: number,
    exclude: { kind: "video" | "subtitle" | "audio" | "choice"; id: string },
  ): { ms: number; snapped: number | null } => {
    // 磁性吸附关闭（工具栏磁铁 toggle）：直接返回原值，参考线也不会出现；
    // 重叠拒绝等守卫不经过这里，仍然照常生效。
    if (!snapEnabled) return { ms: Math.round(ms), snapped: null };
    const threshold = SNAP_PX / Math.max(1e-6, pxPerMs);
    let best: number | null = null;
    let bestDist = threshold;
    for (const t of snapTargets(exclude)) {
      const dist = Math.abs(t - ms);
      if (dist <= bestDist) {
        bestDist = dist;
        best = t;
      }
    }
    return best === null
      ? { ms: Math.round(ms), snapped: null }
      : { ms: best, snapped: best };
  };

  // ---- 字幕整体拖动：平移起点与终点（保持时长），重叠拒绝，支持磁性吸附 ----
  const subMoveRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    grabOffsetMs: number;
    len: number;
    startMs: number;
    endMs: number;
  } | null>(null);
  const [subMove, setSubMove] = useState<{
    id: string;
    startMs: number;
    endMs: number;
  } | null>(null);
  /** 拖动结束后抑制随之而来的 click，避免再次选中产生噪音。 */
  const subSuppressClickRef = useRef(false);
  const beginSubMove = (e: PointerEvent<HTMLElement>, x: Subtitle) => {
    if (e.button !== 0) return;
    // 字幕轨锁定：拖动直接忽略。
    if (locked("subtitle")) {
      notify("轨道已锁定，无法拖动片段");
      return;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pointerMs = ((e.clientX - box.left) / box.width) * d;
    subMoveRef.current = {
      id: x.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      grabOffsetMs: pointerMs - x.startMs,
      len: x.endMs - x.startMs,
      startMs: x.startMs,
      endMs: x.endMs,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveSubMove = (e: PointerEvent<HTMLElement>) => {
    const m = subMoveRef.current;
    if (!m || e.pointerId !== m.pointerId) return;
    if (!m.moved) {
      if (
        Math.abs(e.clientX - m.startX) < MOVE_THRESHOLD_PX &&
        Math.abs(e.clientY - m.startY) < MOVE_THRESHOLD_PX
      )
        return;
      m.moved = true;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pxPerMs = box.width / Math.max(1, d);
    const pointerMs = ((e.clientX - box.left) / box.width) * d;
    const raw = Math.max(0, Math.round(pointerMs - m.grabOffsetMs));
    // 磁性吸附：起点与终点各自找最近目标，取偏差更小的一侧。
    const s1 = snapMs(raw, pxPerMs, { kind: "subtitle", id: m.id });
    const s2 = snapMs(raw + m.len, pxPerMs, { kind: "subtitle", id: m.id });
    const d1 = s1.snapped !== null ? Math.abs(s1.ms - raw) : Infinity;
    const d2 = s2.snapped !== null ? Math.abs(s2.ms - (raw + m.len)) : Infinity;
    let start = raw;
    let guide: number | null = null;
    if (s1.snapped !== null && d1 <= d2) {
      start = Math.max(0, s1.ms);
      guide = s1.snapped;
    } else if (s2.snapped !== null) {
      start = Math.max(0, s2.ms - m.len);
      guide = s2.snapped;
    }
    m.startMs = start;
    m.endMs = start + m.len;
    setSnapGuide(guide);
    setSubMove({ id: m.id, startMs: m.startMs, endMs: m.endMs });
    e.preventDefault();
  };
  const endSubMove = (e?: PointerEvent<HTMLElement>) => {
    const m = subMoveRef.current;
    if (!m) return;
    subMoveRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setSubMove(null);
    setSnapGuide(null);
    if (!m.moved) return; // 未越过阈值：交给 click 选中，零回归
    subSuppressClickRef.current = true;
    const current = s.subtitles.find((x) => x.id === m.id);
    if (!current || (current.startMs === m.startMs && current.endMs === m.endMs))
      return;
    // 字幕轨「禁止重叠」：落点与任何其他字幕相交即回弹，toast 说明。
    if (subtitleOverlaps(s.subtitles, m.id, m.startMs, m.endMs)) {
      notify("字幕不能重叠，请移动到空白位置。");
      return;
    }
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.subtitles.find((x) => x.id === m.id);
      if (!target) return;
      target.startMs = m.startMs;
      target.endMs = m.endMs;
    });
    select({ kind: "subtitle", id: m.id });
  };

  // ---- 字幕边缘裁剪（左右把手）：改 startMs / endMs，磁性吸附，一次手势一条撤销 ----
  const subTrimRef = useRef<{
    id: string;
    edge: "l" | "r";
    pointerId: number;
    startX: number;
    moved: boolean;
    origStartMs: number;
    origEndMs: number;
    value: { startMs: number; endMs: number };
  } | null>(null);
  const [subTrim, setSubTrim] = useState<{
    id: string;
    startMs: number;
    endMs: number;
    edge: "l" | "r";
    x: number;
    y: number;
  } | null>(null);
  const beginSubTrim = (
    e: PointerEvent<HTMLElement>,
    x: Subtitle,
    edge: "l" | "r",
  ) => {
    if (e.button !== 0) return;
    // 字幕轨锁定：裁剪把手直接忽略。
    if (locked("subtitle")) {
      notify("轨道已锁定，无法裁剪片段");
      return;
    }
    // 把手的指针事件不再冒泡到片段本体，避免同时启动整体拖动。
    e.stopPropagation();
    const widthPx = trackRef.current?.getBoundingClientRect().width ?? 0;
    if (widthPx <= 0) return;
    subTrimRef.current = {
      id: x.id,
      edge,
      pointerId: e.pointerId,
      startX: e.clientX,
      moved: false,
      origStartMs: x.startMs,
      origEndMs: x.endMs,
      value: { startMs: x.startMs, endMs: x.endMs },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setSubTrim({
      id: x.id,
      startMs: x.startMs,
      endMs: x.endMs,
      edge,
      x: e.clientX,
      y: e.clientY,
    });
  };
  const moveSubTrim = (e: PointerEvent<HTMLElement>) => {
    const t = subTrimRef.current;
    if (!t || e.pointerId !== t.pointerId) return;
    if (!t.moved) {
      if (Math.abs(e.clientX - t.startX) < MOVE_THRESHOLD_PX) return;
      t.moved = true;
    }
    const base = s.subtitles.find((x) => x.id === t.id);
    if (!base) return;
    const { origin, width: w } = rulerArea();
    const pxPerMs = w / Math.max(1, duration(s));
    const pointerMs = seekFromClientX(e.clientX, origin, w, duration(s));
    let next: { startMs: number; endMs: number };
    let guide: number | null = null;
    if (t.edge === "l") {
      const sn = snapMs(pointerMs, pxPerMs, { kind: "subtitle", id: t.id });
      next = trimSubtitleHead(base, sn.ms);
      guide = sn.snapped;
    } else {
      const sn = snapMs(pointerMs, pxPerMs, { kind: "subtitle", id: t.id });
      next = trimSubtitleTail(base, sn.ms, duration(s));
      guide = sn.snapped;
    }
    t.value = next;
    setSnapGuide(guide);
    setSubTrim({
      id: t.id,
      startMs: next.startMs,
      endMs: next.endMs,
      edge: t.edge,
      x: e.clientX,
      y: e.clientY,
    });
    e.preventDefault();
  };
  const endSubTrim = (e?: PointerEvent<HTMLElement>) => {
    const t = subTrimRef.current;
    if (!t) return;
    subTrimRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setSubTrim(null);
    setSnapGuide(null);
    if (!t.moved) return;
    const current = s.subtitles.find((x) => x.id === t.id);
    if (!current) return;
    const { startMs, endMs } = t.value;
    if (startMs === current.startMs && endMs === current.endMs) return;
    const next = { startMs, endMs };
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.subtitles.find((x) => x.id === t.id);
      if (!target) return;
      target.startMs = next.startMs;
      target.endMs = next.endMs;
    });
    select({ kind: "subtitle", id: t.id });
  };

  // ---- 音频整体拖动：水平平移 startMs + 纵向跨泳道换轨，同轨重叠拒绝，磁性吸附 ----
  const audioMoveRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
    grabOffsetMs: number;
    len: number;
    startMs: number;
    /** 拖拽中的目标泳道（初始 = 按下时的有效泳道）。 */
    lane: number;
    /** 按下时音频泳道区的几何：top / 行高 / 可选最大泳道（允许开一条新行）。 */
    lanesTop: number;
    laneHeight: number;
    maxLane: number;
  } | null>(null);
  const [audioMove, setAudioMove] = useState<{
    id: string;
    startMs: number;
    lane: number;
  } | null>(null);
  /** 音频泳道区容器（多行泳道的总容器），纵向换轨的换算几何来源。 */
  const audioLanesRef = useRef<HTMLDivElement>(null);
  const audioSuppressClickRef = useRef(false);
  const beginAudioMove = (e: PointerEvent<HTMLElement>, a: Audio) => {
    if (e.button !== 0) return;
    // 音频轨锁定：拖动直接忽略。
    if (locked("audio")) {
      notify("轨道已锁定，无法拖动片段");
      return;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pointerMs = ((e.clientX - box.left) / box.width) * d;
    // 按下瞬间的泳道几何：行高等高，一次测量全程复用（拖拽开新行时行高不变）；
    // 行数用渲染值（基线行数，此刻拖拽预览尚未建立）。
    const lanesBox = audioLanesRef.current?.getBoundingClientRect();
    const laneRows = audioLaneRows;
    audioMoveRef.current = {
      id: a.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      grabOffsetMs: pointerMs - a.startMs,
      len: Math.max(0, a.outMs - a.inMs),
      startMs: a.startMs,
      lane: audioLaneOf(a.id),
      lanesTop: lanesBox?.top ?? 0,
      laneHeight: lanesBox ? lanesBox.height / laneRows : 0,
      // 允许拖到「再往下开一条新泳道」，但不超过 4 条泳道上限。
      maxLane: Math.min(laneRows, AUDIO_LANE_COUNT - 1),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveAudioMove = (e: PointerEvent<HTMLElement>) => {
    const m = audioMoveRef.current;
    if (!m || e.pointerId !== m.pointerId) return;
    if (!m.moved) {
      if (
        Math.abs(e.clientX - m.startX) < MOVE_THRESHOLD_PX &&
        Math.abs(e.clientY - m.startY) < MOVE_THRESHOLD_PX
      )
        return;
      m.moved = true;
    }
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const pxPerMs = box.width / Math.max(1, d);
    const pointerMs = ((e.clientX - box.left) / box.width) * d;
    const raw = Math.max(0, Math.round(pointerMs - m.grabOffsetMs));
    const s1 = snapMs(raw, pxPerMs, { kind: "audio", id: m.id });
    const s2 = snapMs(raw + m.len, pxPerMs, { kind: "audio", id: m.id });
    const d1 = s1.snapped !== null ? Math.abs(s1.ms - raw) : Infinity;
    const d2 = s2.snapped !== null ? Math.abs(s2.ms - (raw + m.len)) : Infinity;
    let start = raw;
    let guide: number | null = null;
    if (s1.snapped !== null && d1 <= d2) {
      start = Math.max(0, s1.ms);
      guide = s1.snapped;
    } else if (s2.snapped !== null) {
      start = Math.max(0, s2.ms - m.len);
      guide = s2.snapped;
    }
    // 纵向跨过泳道边界即换轨：指针进入哪条泳道行，目标泳道就是哪条。
    m.lane =
      m.laneHeight > 0
        ? Math.max(
            0,
            Math.min(
              m.maxLane,
              Math.floor((e.clientY - m.lanesTop) / m.laneHeight),
            ),
          )
        : m.lane;
    m.startMs = start;
    setSnapGuide(guide);
    setAudioMove({ id: m.id, startMs: m.startMs, lane: m.lane });
    e.preventDefault();
  };
  const endAudioMove = (e?: PointerEvent<HTMLElement>) => {
    const m = audioMoveRef.current;
    if (!m) return;
    audioMoveRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setAudioMove(null);
    setSnapGuide(null);
    if (!m.moved) return;
    audioSuppressClickRef.current = true;
    const current = s.audios.find((a) => a.id === m.id);
    if (!current) return;
    // 拖拽松手即固化泳道（lane 写入模型）：水平平移固化当前有效轨，纵向换轨
    // 固化新轨；此后不再参与自动推导。位置与泳道都没变时不产生空撤销记录。
    const curLane = audioLaneOf(m.id);
    if (current.startMs === m.startMs && curLane === m.lane && current.lane === m.lane)
      return;
    // 泳道版式「同轨互斥」：落点与目标泳道上其他片段相交即回弹，toast 说明。
    const endMs = m.startMs + Math.max(0, current.outMs - current.inMs);
    if (audioOverlaps(s.audios, m.id, m.lane, m.startMs, endMs)) {
      notify("音频不能重叠，请移动到空白位置或其他泳道。");
      return;
    }
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.audios.find((x) => x.id === m.id);
      if (!target) return;
      target.startMs = m.startMs;
      target.lane = m.lane;
    });
    select({ kind: "audio", id: m.id });
  };

  // ---- 音频边缘裁剪（左右把手）：绝对坐标下的源内区间裁剪，磁性吸附 ----
  const audioTrimRef = useRef<{
    id: string;
    edge: "l" | "r";
    pointerId: number;
    startX: number;
    moved: boolean;
    assetId: string;
    origStartMs: number;
    origIn: number;
    origOut: number;
    prevEnd: number;
    nextStart: number;
    msPerPx: number;
    value: { startMs: number; inMs: number; outMs: number };
  } | null>(null);
  const [audioTrim, setAudioTrim] = useState<{
    id: string;
    startMs: number;
    inMs: number;
    outMs: number;
    edge: "l" | "r";
    x: number;
    y: number;
  } | null>(null);
  const beginAudioTrim = (
    e: PointerEvent<HTMLElement>,
    a: Audio,
    edge: "l" | "r",
  ) => {
    if (e.button !== 0) return;
    // 音频轨锁定：裁剪边条直接忽略。
    if (locked("audio")) {
      notify("轨道已锁定，无法裁剪片段");
      return;
    }
    e.stopPropagation();
    const widthPx = trackRef.current?.getBoundingClientRect().width ?? 0;
    if (widthPx <= 0) return;
    const len = Math.max(0, a.outMs - a.inMs);
    const end = a.startMs + len;
    // 泳道版式：裁剪的重叠硬边界只看**同一条泳道**上的相邻片段，跨轨允许并行。
    const lane = audioLaneOf(a.id);
    let prevEnd = 0;
    let nextStart = Number.POSITIVE_INFINITY;
    for (const other of s.audios) {
      if (other.id === a.id || audioLaneOf(other.id) !== lane) continue;
      const otherEnd =
        other.startMs + Math.max(0, other.outMs - other.inMs);
      if (otherEnd <= a.startMs + 1) prevEnd = Math.max(prevEnd, otherEnd);
      if (other.startMs >= end - 1)
        nextStart = Math.min(nextStart, other.startMs);
    }
    audioTrimRef.current = {
      id: a.id,
      edge,
      pointerId: e.pointerId,
      startX: e.clientX,
      moved: false,
      assetId: a.assetId,
      origStartMs: a.startMs,
      origIn: a.inMs,
      origOut: a.outMs,
      prevEnd,
      nextStart,
      msPerPx: d / widthPx,
      value: { startMs: a.startMs, inMs: a.inMs, outMs: a.outMs },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setAudioTrim({
      id: a.id,
      startMs: a.startMs,
      inMs: a.inMs,
      outMs: a.outMs,
      edge,
      x: e.clientX,
      y: e.clientY,
    });
  };
  const moveAudioTrim = (e: PointerEvent<HTMLElement>) => {
    const t = audioTrimRef.current;
    if (!t || e.pointerId !== t.pointerId) return;
    if (!t.moved) {
      if (Math.abs(e.clientX - t.startX) < MOVE_THRESHOLD_PX) return;
      t.moved = true;
    }
    const base: Audio = {
      id: t.id,
      assetId: t.assetId,
      startMs: t.origStartMs,
      inMs: t.origIn,
      outMs: t.origOut,
      volume: 1,
    };
    const { origin, width: w } = rulerArea();
    const pxPerMs = w / Math.max(1, duration(s));
    const pointerMs = seekFromClientX(e.clientX, origin, w, duration(s));
    let next: { startMs: number; inMs: number; outMs: number };
    let guide: number | null = null;
    if (t.edge === "l") {
      const sn = snapMs(pointerMs, pxPerMs, { kind: "audio", id: t.id });
      const head = trimAudioHeadAbs(base, sn.ms - base.startMs, t.prevEnd);
      next = { ...head, outMs: t.origOut };
      guide = sn.snapped;
    } else {
      const sn = snapMs(pointerMs, pxPerMs, { kind: "audio", id: t.id });
      const tail = trimAudioTailAbs(
        base,
        sn.ms,
        p.assets.find((a) => a.id === t.assetId)?.durationMs ?? t.origOut,
        t.nextStart,
      );
      next = { startMs: t.origStartMs, inMs: t.origIn, outMs: tail.outMs };
      guide = sn.snapped;
    }
    t.value = next;
    setSnapGuide(guide);
    setAudioTrim({ ...next, id: t.id, edge: t.edge, x: e.clientX, y: e.clientY });
    e.preventDefault();
  };
  const endAudioTrim = (e?: PointerEvent<HTMLElement>) => {
    const t = audioTrimRef.current;
    if (!t) return;
    audioTrimRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    setAudioTrim(null);
    setSnapGuide(null);
    if (!t.moved) return;
    const { startMs, inMs, outMs } = t.value;
    if (startMs === t.origStartMs && inMs === t.origIn && outMs === t.origOut)
      return;
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.audios.find((x) => x.id === t.id);
      if (!target) return;
      target.startMs = startMs;
      target.inMs = inMs;
      target.outMs = outMs;
    });
    select({ kind: "audio", id: t.id });
  };

  // ---- 音频就地音量把手：竖向拖动按 5% 步进调节，一次手势一条撤销 ----
  const VOLUME_STEP = 0.05;
  const [volDrag, setVolDrag] = useState<{
    id: string;
    volume: number;
    x: number;
    y: number;
  } | null>(null);
  const volRef = useRef<{
    id: string;
    pointerId: number;
    startY: number;
    startVol: number;
    moved: boolean;
  } | null>(null);
  /** 音量 clamp 到 [0,1] 并按 5% 步进取整。 */
  const snapVolume = (v: number) =>
    Math.max(0, Math.min(1, Math.round(v / VOLUME_STEP) * VOLUME_STEP));
  const beginVolume = (e: PointerEvent<HTMLElement>, a: Audio) => {
    if (e.button !== 0) return;
    // 音量把手的指针事件不冒泡到片段本体，避免同时启动整体拖动。
    e.stopPropagation();
    volRef.current = {
      id: a.id,
      pointerId: e.pointerId,
      startY: e.clientY,
      startVol: a.volume,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setVolDrag({ id: a.id, volume: a.volume, x: e.clientX, y: e.clientY });
  };
  const moveVolume = (e: PointerEvent<HTMLElement>) => {
    const v = volRef.current;
    if (!v || e.pointerId !== v.pointerId) return;
    v.moved = true;
    // 向上拖 = 增大音量；1px ≈ 0.4%，落到 5% 步进。
    const vol = snapVolume(v.startVol - (e.clientY - v.startY) * 0.004);
    setVolDrag({ id: v.id, volume: vol, x: e.clientX, y: e.clientY });
    e.preventDefault();
  };
  const endVolume = (e?: PointerEvent<HTMLElement>) => {
    const v = volRef.current;
    if (!v) return;
    volRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    const final = volDrag?.volume;
    setVolDrag(null);
    if (!v.moved || final === undefined) return;
    const current = s.audios.find((a) => a.id === v.id);
    if (!current || Math.abs(current.volume - final) < 1e-6) return;
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.audios.find((x) => x.id === v.id);
      if (target) target.volume = final;
    });
    select({ kind: "audio", id: v.id });
  };
  /** 音量把手的键盘微调：↑/↓ 各 5%，与拖拽走同一提交路径。 */
  const onVolumeKeyDown = (e: React.KeyboardEvent<HTMLElement>, a: Audio) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const next = snapVolume(
      a.volume + (e.key === "ArrowUp" ? VOLUME_STEP : -VOLUME_STEP),
    );
    if (next === a.volume) return;
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.audios.find((x) => x.id === a.id);
      if (target) target.volume = next;
    });
    select({ kind: "audio", id: a.id });
  };

  // ---- 双击字幕就地编辑：输入框覆盖在字幕块上，Enter / 失焦提交，Esc 取消 ----
  const [subEdit, setSubEdit] = useState<{ id: string; value: string } | null>(
    null,
  );
  const beginSubEdit = (x: Subtitle) => {
    setSubEdit({ id: x.id, value: x.text });
  };
  /** 提交就地编辑：trim 后非空才生效，与属性面板同一校验口径。 */
  const commitSubEdit = () => {
    const editing = subEdit;
    if (!editing) return;
    const current = s.subtitles.find((x) => x.id === editing.id);
    if (!current) {
      setSubEdit(null);
      return;
    }
    const text = editing.value.trim();
    // 空内容只提示不关闭：让用户就地改到合法为止，与属性面板口径一致。
    if (!text) {
      notify("字幕内容不能为空");
      return;
    }
    setSubEdit(null);
    if (text === current.text) return;
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === s.id)
        ?.subtitles.find((x) => x.id === editing.id);
      if (target) target.text = text;
    });
    select({ kind: "subtitle", id: editing.id });
  };

  /**
   * 时间轴片段右键菜单状态：视频 / 字幕 / 音频 / 选择点四类各存一个目标 id，
   * 只保存坐标与触发元素，菜单项在渲染时按当前项目数据即时构造，避免菜单打开后
   * 数据变化导致的信息过期。`kind` 同时决定菜单的无障碍名称。
   */
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    kind: "video" | "subtitle" | "audio" | "choice";
    id: string;
    trigger: HTMLElement;
  } | null>(null);

  /** 打开某一类片段的右键菜单（左键行为零回归：右键只负责弹出）。 */
  const openMenu = (
    e: React.MouseEvent<HTMLElement>,
    kind: "video" | "subtitle" | "audio" | "choice",
    id: string,
  ) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, kind, id, trigger: e.currentTarget });
  };
  /** 片段在时间轴上的起点：自由摆放模型下就是片段自身的绝对 startMs。 */
  const clipStart = (id: string) =>
    s.videos.find((v) => v.id === id)?.startMs ?? 0;
  /** 「编辑选项」打开属性面板的延迟句柄：等重渲染后再聚焦，且不覆盖最后一次。 */
  const choiceTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (choiceTimerRef.current !== null)
        window.clearTimeout(choiceTimerRef.current);
    },
    [],
  );
  /**
   * 把焦点送到属性面板的某个字段输入：按 aria-label 精确匹配，面板未渲染该字段
   * （如尚未选中对应对象）时静默放弃。聚焦失败不影响选中语义，菜单项仍然生效。
   */
  const focusInspectorField = (label: string) => {
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(
        `[aria-label="${label}"]`,
      );
      el?.focus();
    }, 0);
  };
  /**
   * 菜单「分割」：只切当前这一个片段（字幕 / 音频），走 clipOps 的既有纯函数与
   * 最小片段时长守卫；切点不足 100ms 时纯函数返回 null，这里 toast 且零修改。
   * 与服务端命令通道保持同一提示口径。
   */
  const editSubtitleSplit = (id: string) => {
    const x = s.subtitles.find((y) => y.id === id);
    if (!x) return;
    const parts = splitSubtitle(x, timeMs, uid("sub_"));
    if (!parts) {
      notify("片段太短，无法分割");
      return;
    }
    edit((p) => {
      const sc = p.scenes.find((sc) => sc.id === s.id);
      const idx = sc?.subtitles.findIndex((y) => y.id === id) ?? -1;
      if (sc && idx >= 0) sc.subtitles.splice(idx, 1, parts[0], parts[1]);
    });
    select({ kind: "subtitle", id });
  };
  const editAudioSplit = (id: string) => {
    const a = s.audios.find((y) => y.id === id);
    if (!a) return;
    const parts = splitAudio(a, timeMs, uid("acl_"));
    if (!parts) {
      notify("片段太短，无法分割");
      return;
    }
    edit((p) => {
      const sc = p.scenes.find((sc) => sc.id === s.id);
      const idx = sc?.audios.findIndex((y) => y.id === id) ?? -1;
      if (sc && idx >= 0) sc.audios.splice(idx, 1, parts[0], parts[1]);
    });
    select({ kind: "audio", id });
  };
  /**
   * 删除片段后选中回落到场景（与属性面板「删除」一致）；播放头不在内部时
   * 「分割」禁用并给出说明。
   */
  const outsideMsg = "播放头需位于片段内部（距两端至少 100ms）才能分割";
  /**
   * 「停用片段 / 启用片段」菜单项（对齐剪映「停用片段」，右键菜单第一项）。
   * 文案按当前状态切换：未停用显示「停用片段」，已停用显示「启用片段」。
   * 轨道锁定时该项禁用并注明原因（查看与选中仍然可用）。
   */
  const disabledItem = (
    kind: "video" | "subtitle" | "audio",
    id: string,
    isDisabled: boolean,
  ): ContextMenuItem => {
    const lock = locked(kind);
    return {
      key: "toggle-disabled",
      label: isDisabled ? "启用片段" : "停用片段",
      disabled: lock,
      title: lock ? "轨道已锁定" : undefined,
      onSelect: () => tools.toggleDisabledFor(kind, id),
    };
  };
  /** 轨道锁定时给编辑类菜单项统一加禁用与说明。 */
  const lockGuard = (kind: "video" | "subtitle" | "audio") =>
    locked(kind)
      ? ({ disabled: true, title: "轨道已锁定" } as const)
      : ({} as const);

  /** 三类片段的中文名，粘贴 / 波纹删除提示文案共用。 */
  const clipKindName = (k: ClipKind) =>
    k === "video" ? "视频" : k === "subtitle" ? "字幕" : "音频";
  /**
   * 「粘贴到播放头」（三类菜单顶部共用）：剪贴板为空或类型与本轨不符时禁用
   * 并注明原因；粘贴动作本体在 App（起点 = 播放头，落回对应轨）。
   */
  const pasteMenuItem = (kind: ClipKind): ContextMenuItem => {
    const empty = clipboard.kind === null;
    const mismatch = !empty && clipboard.kind !== kind;
    return {
      key: "paste",
      label: "粘贴到播放头",
      disabled: empty || mismatch,
      title: empty
        ? "剪贴板为空，先复制或剪切一个片段"
        : mismatch
          ? `剪贴板中是${clipKindName(clipboard.kind!)}片段，与本轨不符`
          : undefined,
      onSelect: clipboard.paste,
    };
  };
  /** 「复制 / 剪切」菜单项对：操作右键目标片段（不是当前选中），命令在 App。 */
  const copyCutItems = (kind: ClipKind, id: string): ContextMenuItem[] => [
    { key: "copy", label: "复制", onSelect: () => clipboard.copy(kind, id) },
    { key: "cut", label: "剪切", onSelect: () => clipboard.cut(kind, id) },
  ];
  /**
   * 「复制属性 / 粘贴属性」菜单项对：本期只有音频音量可复制。字幕 / 视频
   * 两项渲染但禁用并注明（为未来样式 / 变换属性预留）；音频在剪贴板已有
   * 属性时才可粘贴。
   */
  const propItems = (kind: ClipKind, id: string): ContextMenuItem[] => {
    if (kind !== "audio") {
      const pending = "该类型暂无可复制属性";
      return [
        { key: "copy-props", label: "复制属性", disabled: true, title: pending },
        { key: "paste-props", label: "粘贴属性", disabled: true, title: pending },
      ];
    }
    return [
      {
        key: "copy-props",
        label: "复制属性",
        onSelect: () => clipboard.copyProps(kind, id),
      },
      {
        key: "paste-props",
        label: "粘贴属性",
        disabled: !clipboard.hasProps,
        title: clipboard.hasProps
          ? undefined
          : "剪贴板还没有属性，先在音频片段上「复制属性」",
        onSelect: () => clipboard.pasteProps(kind, id),
      },
    ];
  };
  /** 「波纹删除」（danger）：删除后同轨后续片段左移闭合空隙（Shift+Delete 同效）。 */
  const rippleItem = (kind: ClipKind, id: string): ContextMenuItem => ({
    key: "ripple-delete",
    label: "波纹删除",
    danger: true,
    title: "删除本片段，同轨后续片段将左移闭合空隙（Shift+Delete）",
    onSelect: () => clipboard.rippleDelete(kind, id),
  });

  /** 找第一条与 [startMs, endMs) 无重叠的泳道（「分离音频」的落轨判定）；无则 -1。 */
  const firstFreeAudioLane = (startMs: number, endMs: number): number => {
    const lanes = assignAudioLanes(s.audios);
    for (let lane = 0; lane < AUDIO_LANE_COUNT; lane++) {
      const busy = s.audios.some((a) => {
        if ((lanes.get(a.id) ?? 0) !== lane) return false;
        const otherEnd = a.startMs + Math.max(0, a.outMs - a.inMs);
        return a.startMs < endMs && otherEnd > startMs;
      });
      if (!busy) return lane;
    }
    return -1;
  };
  /**
   * 「分离音频」命令本体（对齐剪映）：把片段音轨引用为一条同窗口音频片段落到
   * first-fit 空闲泳道——assetId 指向**同一视频素材**（mediaStore 的文件放进
   * `<audio>` 即可播放其音轨，无需复制文件），startMs / inMs / outMs 全同、
   * volume 1.0、固化 lane；同时把视频片段置 muted（画面保留、video 元素不再
   * 出声）。一次 edit() = 一条撤销记录，撤销一步同时还原两者，重做对称。
   */
  const detachAudio = (v: Video) => {
    const len = Math.max(0, v.outMs - v.inMs);
    const lane = firstFreeAudioLane(v.startMs, v.startMs + len);
    if (lane < 0) {
      notify("四条泳道该时段都已占满，无法分离音频。");
      return;
    }
    const newId = uid("acl_");
    edit((proj) => {
      const sc = proj.scenes.find((x) => x.id === s.id);
      if (!sc) return;
      const target = sc.videos.find((x) => x.id === v.id);
      if (!target) return;
      target.muted = true;
      sc.audios.push({
        id: newId,
        assetId: v.assetId,
        startMs: v.startMs,
        inMs: v.inMs,
        outMs: v.outMs,
        volume: 1,
        lane,
      });
    });
    select({ kind: "audio", id: newId });
    notify(`已分离音频到 A${lane + 1}，原视频已静音`);
  };
  /**
   * 「分离音频」菜单项：素材需有真实文件（演示元数据素材置灰说明）；音频条数
   * 已达每场景 8 条上限、或四条泳道同窗口都已占满（同窗口不可推移，与粘贴的
   * 自动腾挪语义不同）时禁用并注明原因；视频轨锁定同样禁用。
   */
  const detachAudioItem = (v: Video): ContextMenuItem => {
    const asset = p.assets.find((a) => a.id === v.assetId);
    const vl = locked("video");
    const still = asset?.type === "image";
    const full = s.audios.length >= AUDIO_MAX_PER_SCENE;
    const laneFull =
      !full &&
      firstFreeAudioLane(v.startMs, v.startMs + Math.max(0, v.outMs - v.inMs)) < 0;
    return {
      key: "detach-audio",
      label: "分离音频",
      disabled: vl || still || !asset?.source || full || laneFull,
      title: vl
        ? "轨道已锁定"
        : still
          ? "图片没有可分离的音轨"
          : !asset?.source
            ? "演示素材没有真实音轨"
            : full
              ? "每个场景最多 8 条音频片段"
              : laneFull
                ? "四条泳道该时段都已占满"
                : undefined,
      onSelect: () => detachAudio(v),
    };
  };
  const unmuteItem = (v: Video): ContextMenuItem[] =>
    v.muted
      ? [
          {
            key: "unmute",
            label: "恢复原声",
            title: "取消静音。分离出去的音轨如果还在，会和原声叠在一起。",
            onSelect: () =>
              edit((proj) => {
                const target = proj.scenes
                  .find((x) => x.id === s.id)
                  ?.videos.find((x) => x.id === v.id);
                if (target) delete target.muted;
              }),
          },
        ]
      : [];

  /**
   * 时间轴片段菜单。裁剪换算统一为「源偏移 = inMs + (播放头 - 片段起点)」，
   * 并 clamp 在片段自身的 [inMs, outMs] 内；入 / 出点各自再留 MIN_CLIP_MS，
   * 避免一次误操作把片段裁成"滑片"而无法再选中。
   */
  const videoItems = (v: Video, at: number): ContextMenuItem[] => {
    const clipEnd = at + Math.max(0, v.outMs - v.inMs);
    const inside = timeMs >= at && timeMs <= clipEnd;
    const sourceOffset = sourceOffsetAt(v, at, timeMs);
    const crop = (point: "inMs" | "outMs") => {
      edit((p) => {
        const target = p.scenes
          .find((x) => x.id === s.id)
          ?.videos.find((x) => x.id === v.id);
        if (!target) return;
        // 换算与最小片段时长守卫都由 clipOps 提供，与 Q/W 快捷键共用同一套语义。
        // 静图按画面时长裁，不把播放头当成视频源偏移。
        const still = p.assets.find((a) => a.id === target.assetId)?.type === "image";
        Object.assign(
          target,
          still
            ? point === "inMs"
              ? cropStillIn(target, at, timeMs)
              : cropStillOut(target, at, timeMs)
            : point === "inMs"
              ? cropIn(target, sourceOffset)
              : cropOut(target, sourceOffset),
        );
      });
      select({ kind: "video", id: v.id });
    };
    const asset = p.assets.find((a) => a.id === v.assetId);
    const outOfRange = "播放头不在该片段范围内";
    const vl = locked("video");
    return [
      pasteMenuItem("video"),
      disabledItem("video", v.id, !!v.disabled),
      {
        key: "play",
        label: "从此处播放",
        onSelect: () => playFrom(at),
      },
      {
        key: "crop-in",
        label: "裁剪入点到播放头",
        disabled: vl || !inside,
        title: vl ? "轨道已锁定" : inside ? undefined : outOfRange,
        onSelect: () => crop("inMs"),
      },
      {
        key: "crop-out",
        label: "裁剪出点到播放头",
        disabled: vl || !inside,
        title: vl ? "轨道已锁定" : inside ? undefined : outOfRange,
        onSelect: () => crop("outMs"),
      },
      detachAudioItem(v),
      ...unmuteItem(v),
      { separator: true, key: "sep" },
      ...copyCutItems("video", v.id),
      ...propItems("video", v.id),
      { separator: true, key: "sep2" },
      {
        key: "delete",
        label: "删除片段",
        danger: true,
        ...lockGuard("video"),
        onSelect: () => {
          if (vl) return;
          if (
            !window.confirm(
              `确定从时间轴删除片段「${asset?.name ?? "视频"}」吗？删除后可在属性面板重新添加。`,
            )
          )
            return;
          edit((p) => {
            const sc = p.scenes.find((x) => x.id === s.id);
            if (sc) sc.videos = removeClip(sc.videos, v.id);
          });
          // 与属性面板「移除视频片段」一致：选中回落到场景，避免指向已删除对象。
          select({ kind: "scene", id: s.id });
        },
      },
      rippleItem("video", v.id),
    ];
  };
  /**
   * 字幕块菜单：「编辑字幕」聚焦属性面板的字幕文本输入（选中即由属性面板渲染同一字段），
   * 「分割」在播放头严格位于字幕内部时可用，「删除」经 confirm 一并移除字幕。
   * 分割与删除复用 clipOps 的既有守卫与属性面板既有语义，不写第二份实现。
   */
  const subtitleItems = (x: Subtitle): ContextMenuItem[] => {
    const inside = spanInterior(subtitleSpan(x), timeMs);
    const lk = locked("subtitle");
    return [
      pasteMenuItem("subtitle"),
      disabledItem("subtitle", x.id, !!x.disabled),
      {
        key: "edit",
        label: "编辑字幕",
        ...lockGuard("subtitle"),
        onSelect: () => {
          if (lk) return;
          select({ kind: "subtitle", id: x.id });
          focusInspectorField("字幕文本");
        },
      },
      {
        key: "split",
        label: "分割",
        disabled: lk || !inside,
        title: lk ? "轨道已锁定" : inside ? undefined : outsideMsg,
        onSelect: () => editSubtitleSplit(x.id),
      },
      { separator: true, key: "sep" },
      ...copyCutItems("subtitle", x.id),
      ...propItems("subtitle", x.id),
      { separator: true, key: "sep2" },
      {
        key: "delete",
        label: "删除片段",
        danger: true,
        ...lockGuard("subtitle"),
        onSelect: () => {
          if (lk) return;
          if (!window.confirm(`确定删除字幕「${x.text}」吗？删除后可重新添加。`)) return;
          edit((p) => {
            const sc = p.scenes.find((sc) => sc.id === s.id);
            if (sc) sc.subtitles = sc.subtitles.filter((y) => y.id !== x.id);
          });
          select({ kind: "scene", id: s.id });
        },
      },
      rippleItem("subtitle", x.id),
    ];
  };
  /**
   * 音频块菜单：「调整音量」选中后聚焦属性面板的音量输入，「分割」在播放头位于
   * 音频内部且两段都不短于下限时可用，「删除」经 confirm 一并移除音频片段。
   */
  const audioItems = (a: Audio): ContextMenuItem[] => {
    const inside = spanInterior(audioSpan(a), timeMs);
    const lk = locked("audio");
    return [
      pasteMenuItem("audio"),
      disabledItem("audio", a.id, !!a.disabled),
      {
        key: "volume",
        label: "调整音量",
        ...lockGuard("audio"),
        onSelect: () => {
          if (lk) return;
          select({ kind: "audio", id: a.id });
          focusInspectorField("音频音量（0～1）");
        },
      },
      {
        key: "split",
        label: "分割",
        disabled: lk || !inside,
        title: lk ? "轨道已锁定" : inside ? undefined : outsideMsg,
        onSelect: () => editAudioSplit(a.id),
      },
      { separator: true, key: "sep" },
      ...copyCutItems("audio", a.id),
      ...propItems("audio", a.id),
      { separator: true, key: "sep2" },
      {
        key: "delete",
        label: "删除片段",
        danger: true,
        ...lockGuard("audio"),
        onSelect: () => {
          if (lk) return;
          if (!window.confirm("确定删除该音频片段吗？删除后可重新添加。")) return;
          edit((p) => {
            const sc = p.scenes.find((sc) => sc.id === s.id);
            if (sc) sc.audios = sc.audios.filter((y) => y.id !== a.id);
          });
          select({ kind: "scene", id: s.id });
        },
      },
      rippleItem("audio", a.id),
    ];
  };
  /**
   * 选择点 ◆ 菜单：「编辑选项」选中该选择点并打开属性面板对应区块（选择点属性 /
   * 分支属性），「删除」经 confirm 删除整个选择点（含其分支）。
   */
  const choiceItems = (c: Choice): ContextMenuItem[] => [
    {
      key: "edit",
      label: "编辑选项",
      onSelect: () => {
        if (choiceTimerRef.current !== null)
          window.clearTimeout(choiceTimerRef.current);
        choiceTimerRef.current = window.setTimeout(() => {
          choiceTimerRef.current = null;
          focusInspectorField("选择提示");
        }, 0);
        select({ kind: "choice", id: c.id });
        seek(c.atMs);
      },
    },
    { separator: true, key: "sep" },
    {
      key: "delete",
      label: "删除片段",
      danger: true,
      onSelect: () => {
        if (!window.confirm(`确定删除选择点「${c.prompt}」吗？其选项也会一并删除。`))
          return;
        edit((p) => {
          const sc = p.scenes.find((sc) => sc.id === s.id);
          if (sc) sc.choices = sc.choices.filter((y) => y.id !== c.id);
        });
        select({ kind: "scene", id: s.id });
      },
    },
  ];
  /**
   * 菜单打开时用到的目标对象：按 kind 在当前场景里查找，找不到（数据已被别处改动）
   * 就不渲染菜单，避免出现指向不存在对象的操作项。
   */
  const menuVideo = menu?.kind === "video" ? s.videos.find((v) => v.id === menu.id) : undefined;
  const menuSubtitle =
    menu?.kind === "subtitle" ? s.subtitles.find((x) => x.id === menu.id) : undefined;
  const menuAudio =
    menu?.kind === "audio" ? s.audios.find((a) => a.id === menu.id) : undefined;
  const menuChoice =
    menu?.kind === "choice" ? s.choices.find((c) => c.id === menu.id) : undefined;
  /**
   * 工具栏「分割」可用性：存在可分割目标即可用——视频 / 字幕 / 音频任一轨上
   * 播放头严格位于片段内部（距两端都 ≥1ms）。仅有字幕或音频可分割时同样可用。
   */
  const splittable = splittableClipsAt(
    s.videos,
    s.subtitles,
    s.audios,
    timeMs,
  );
  const canSplit =
    splittable.videos.length +
      splittable.subtitles.length +
      splittable.audios.length >
    0;
  // 克隆 / 删除只在选中真实存在的视频片段时可用。
  const hasSelectedVideo =
    selection?.kind === "video" && s.videos.some((v) => v.id === selection.id);

  /**
   * 「向左 / 向右裁剪」的启用条件与 Q / W 完全一致：播放头严格位于某个可裁剪
   * 片段（视频 / 字幕 / 音频任一，三类都按各自的区间换算）内部即可用。
   * 与 `trimTarget()` 用同一份 `spanInterior` 判定，不另写一套。
   */
  const canTrim =
    s.videos.some((clip) => spanInterior(videoSpan({ clip, startMs: clip.startMs }), timeMs)) ||
    s.subtitles.some((x) => spanInterior(subtitleSpan(x), timeMs)) ||
    s.audios.some((a) => spanInterior(audioSpan(a), timeMs));

  /**
   * 工具栏按钮的点击守卫:按钮不再挂原生 disabled(它会杀死 hover,
   * 悬浮快捷键提示就无法显示),改用 aria-disabled 反映状态;不可用时
   * 点击静默忽略。键盘仍可聚焦,读屏与提示层都能正常工作。
   */
  const guarded = (enabled: boolean, fn: () => void) => () => {
    if (!enabled) return;
    fn();
  };

  // 渲染用泳道行数：持久数据的基线行数 + 拖拽预览临时开的更下方泳道。
  const laneRowCount = Math.max(
    audioLaneRows,
    audioMove ? audioMove.lane + 1 : 0,
  );

  return (
    <section className="timeline panel">
      <div className="timeline-toolbar">
        <div className="timeline-toolbar-left">
          <strong>
            场景时间轴 <span className="muted">/ {s.name}</span>
          </strong>
          <div className="timeline-tools" role="group" aria-label="时间轴编辑工具">
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-undo"
              aria-label="撤销"
              title="撤销 Ctrl+Z"
              data-tip="撤销 Ctrl+Z"
              aria-disabled={!tools.canUndo}
              onClick={guarded(tools.canUndo, tools.undo)}
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-redo"
              aria-label="重做"
              title="重做 Ctrl+Y"
              data-tip="重做 Ctrl+Y"
              aria-disabled={!tools.canRedo}
              onClick={guarded(tools.canRedo, tools.redo)}
            >
              <Redo2 size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-trim-in"
              aria-label="向左裁剪"
              title="向左裁剪 Q"
              data-tip="向左裁剪 Q"
              aria-disabled={!canTrim}
              onClick={guarded(canTrim, tools.trimIn)}
            >
              <ChevronsLeft size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-split"
              aria-label="分割"
              title="分割 Ctrl+B"
              data-tip="分割 Ctrl+B"
              aria-disabled={!canSplit}
              onClick={guarded(canSplit, tools.split)}
            >
              <Scissors size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-trim-out"
              aria-label="向右裁剪"
              title="向右裁剪 W"
              data-tip="向右裁剪 W"
              aria-disabled={!canTrim}
              onClick={guarded(canTrim, tools.trimOut)}
            >
              <ChevronsRight size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-duplicate"
              aria-label="克隆片段"
              title="克隆 Ctrl+D"
              data-tip="克隆 Ctrl+D"
              aria-disabled={!hasSelectedVideo}
              onClick={guarded(hasSelectedVideo, tools.duplicate)}
            >
              <CopyPlus size={14} />
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="tool-delete"
              aria-label="删除片段"
              title="删除 Del"
              data-tip="删除 Del"
              aria-disabled={!hasSelectedVideo}
              onClick={guarded(hasSelectedVideo, tools.remove)}
            >
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              className={`tool-btn${snapEnabled ? " active" : ""}`}
              data-testid="snap-toggle"
              aria-label="磁性吸附"
              aria-pressed={snapEnabled}
              title={snapEnabled ? "磁性吸附已开启，点击关闭" : "磁性吸附已关闭，点击开启"}
              data-tip="磁性吸附"
              onClick={() => setSnapEnabled((x) => !x)}
            >
              <Magnet size={14} />
            </button>
          </div>
        </div>
        <div className="timeline-toolbar-actions">
          <button
            type="button"
            className="text-btn"
            data-tip="字幕"
            onClick={addSubtitle}
          >
            <Plus size={13} />
            字幕
          </button>
          <button
            type="button"
            className="subtle"
            data-tip="添加选择点"
            onClick={addChoice}
          >
            <Diamond size={13} />
            添加选择点
          </button>
          <span className="toolbar-divider" aria-hidden="true" />
          <button
            type="button"
            className="subtle"
            data-testid="range-in"
            data-tip="设入点 I"
            title="设入点 I"
            onClick={onRangeIn}
          >
            <Flag size={13} />
            设入点
          </button>
          <button
            type="button"
            className="subtle"
            data-testid="range-out"
            data-tip="设出点 O"
            title="设出点 O"
            onClick={onRangeOut}
          >
            <FlagTriangleRight size={13} />
            设出点
          </button>
          <button
            type="button"
            className="subtle"
            data-testid="range-clear"
            data-tip="清除区间"
            title="清除区间"
            aria-disabled={!range}
            onClick={guarded(Boolean(range), onRangeClear)}
          >
            <X size={13} />
            清除区间
          </button>
        </div>
      </div>
      {/*
        音频拖拽的兜底分发：换泳道预览会让片段跨行重挂载，pointer capture 随之
        丢失，松手事件可能落在其他轨道元素上（按钮自身的 onPointerUp 收不到）。
        在 .tracks 容器层再分发一次 move / up / cancel：audioMoveRef 非空才动作，
        正常路径下片段按钮先处理并清掉 ref，这里空跑，天然幂等。
      */}
      <div
        className="tracks"
        onPointerMove={(e) => {
          if (audioMoveRef.current) moveAudioMove(e);
        }}
        onPointerUp={(e) => {
          if (audioMoveRef.current) endAudioMove(e);
        }}
        onPointerCancel={(e) => {
          if (audioMoveRef.current) endAudioMove(e);
        }}
      >
        <div className="track-label ruler-label" ref={labelRef}>
          时间
        </div>
        <div
          className={`ruler${drag === "ruler" ? " dragging" : ""}`}
          data-testid="timeline-ruler"
          aria-label="点击或按住拖动时间刻度定位"
          ref={rulerRef}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            beginScrub("ruler");
            // 按下即定位，保留原有单击定位语义。
            seekFromRuler(e.clientX);
          }}
          onPointerMove={(e) => {
            moveScrub(e);
            // 拖动中隐藏悬停线；静止时跟随指针显示。
            if (!drag) setHoverPct(hoverRatio(e.clientX));
          }}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          onPointerLeave={() => setHoverPct(null)}
        >
          {ticks.minors.map((t) => (
            <div
              key={`minor-${t}`}
              className="ruler-minor"
              style={{ left: `${(100 * t) / d}%` }}
              aria-hidden="true"
            />
          ))}
          {ticks.majors.map((t) => (
            <div
              key={`major-${t}`}
              className={`ruler-major${t === 0 ? " start" : t >= d ? " end" : ""}`}
              style={{ left: `${(100 * t) / d}%` }}
              aria-hidden="true"
            >
              <b>{time(t).slice(0, 5)}</b>
              <em />
            </div>
          ))}
          {range && (
            <>
              <div
                className="range-band"
                data-testid="range-band"
                style={{
                  left: `${(100 * range.inMs) / d}%`,
                  width: `${(100 * (range.outMs - range.inMs)) / d}%`,
                }}
                aria-hidden="true"
              />
              <span
                className="range-flag range-flag-in"
                data-testid="range-in-flag"
                style={{ left: `${(100 * range.inMs) / d}%` }}
                aria-label={`入点 ${time(range.inMs)}`}
                title={`入点 ${time(range.inMs)}`}
              />
              <span
                className="range-flag range-flag-out"
                data-testid="range-out-flag"
                style={{ left: `${(100 * range.outMs) / d}%` }}
                aria-label={`出点 ${time(range.outMs)}`}
                title={`出点 ${time(range.outMs)}`}
              />
            </>
          )}
          {!drag && hoverPct !== null && (
            <div
              className="ruler-hover-line"
              data-testid="ruler-hover-line"
              style={{ left: `${hoverPct * 100}%` }}
              aria-hidden="true"
            />
          )}
        </div>
        <div className="track-label">
          <Film size={14} />
          视频
          <span className="track-switches">
            <TrackToggle
              testid="track-lock-video"
              pressed={tv.lockVideo}
              label="锁定视频轨"
              hint={tv.lockVideo ? "视频轨已锁定，点击解锁" : "锁定视频轨：禁用拖动 / 裁剪 / 编辑"}
              onToggle={() => onToggleTrack?.("lockVideo")}
            >
              {tv.lockVideo ? <Lock size={13} /> : <LockOpen size={13} />}
            </TrackToggle>
          </span>
        </div>
        <div className="track video-track" ref={trackRef}>
          {s.videos.map((v) => {
            // 拖动裁剪 / 移动中只替换这一段的预览值（绝对起点 + 源区间），
            // 其余片段不受牵连——自由摆放允许空隙，位置互不联动。
            const preview = trim?.id === v.id ? trim : null;
            const inMs = preview ? preview.inMs : v.inMs;
            const outMs = preview ? preview.outMs : v.outMs;
            const len = Math.max(0, outMs - inMs);
            const at = preview
              ? preview.startMs
              : move?.id === v.id
                ? move.startMs
                : v.startMs;
            const asset = p.assets.find((a) => a.id === v.assetId);
            const trimming = trim?.id === v.id;
            const reordering = move?.id === v.id;
            // 历史遗留的"滑片"（短于 MIN_CLIP_MS）：不做数据手术，只加警示描边。
            const sliver = isSliver(len);
            return (
              <button
                type="button"
                aria-label={`视频片段 ${asset?.name}`}
                aria-pressed={v.disabled || undefined}
                key={v.id}
                className={`timeline-clip video-clip${active(v.id)}${trimming ? " trimming" : ""}${reordering ? " reordering" : ""}${sliver ? " sliver" : ""}${v.disabled ? " disabled-clip" : ""}`}
                title={
                  v.disabled
                    ? "已停用：播放时跳过该片段（按 V 或右键可启用）"
                    : v.muted
                      ? "已静音：原音轨已分离到音频泳道（撤销分离可还原声音）"
                      : sliver
                        ? "片段过短（<100ms），建议删除或重新裁剪"
                        : undefined
                }
                style={{ left: width(at), width: width(len) }}
                onClick={() => select({ kind: "video", id: v.id })}
                onPointerDown={(e) => beginMove(e, v)}
                onPointerMove={moveMove}
                onPointerUp={endMove}
                onPointerCancel={endMove}
                onContextMenu={(e) => {
                  // 只接管视频片段自身的右键；标尺与播放头区域不受影响。
                  openMenu(e, "video", v.id);
                }}
              >
                {/* 静音角标（「分离音频」伴生）：左上角小喇叭划线，与停用灰化区分。 */}
                {v.muted && (
                  <span
                    className="clip-muted-badge"
                    data-testid="clip-muted-badge"
                    aria-hidden="true"
                    title="已静音：原音轨已分离到音频泳道"
                  >
                    <VolumeX size={10} />
                  </span>
                )}
                <i
                  className="clip-handle clip-handle-l"
                  data-testid="clip-handle-l"
                  aria-hidden="true"
                  onPointerDown={(e) => beginTrim(e, v, "in")}
                  onPointerMove={moveTrim}
                  onPointerUp={endTrim}
                  onPointerCancel={endTrim}
                />
                <div className="film-frames">
                  {Array.from({ length: 6 }, (_, i) => (
                    <SceneArt
                      key={i}
                      art={asset ? assetArt(asset) : "media"}
                      thumb={asset?.thumb}
                    />
                  ))}
                </div>
                <span>{asset?.name}</span>
                <i
                  className="clip-handle clip-handle-r"
                  data-testid="clip-handle-r"
                  aria-hidden="true"
                  onPointerDown={(e) => beginTrim(e, v, "out")}
                  onPointerMove={moveTrim}
                  onPointerUp={endTrim}
                  onPointerCancel={endTrim}
                />
              </button>
            );
          })}
        </div>
        <div className="track-label">
          <Type size={14} />
          字幕
          <span className="track-switches">
            <TrackToggle
              testid="track-hide-subtitles"
              pressed={tv.hideSubtitles}
              label="隐藏字幕轨"
              hint={tv.hideSubtitles ? "字幕轨已隐藏，点击显示" : "隐藏字幕轨：预览不显示字幕"}
              onToggle={() => onToggleTrack?.("hideSubtitles")}
            >
              {tv.hideSubtitles ? <EyeOff size={13} /> : <Eye size={13} />}
            </TrackToggle>
            <TrackToggle
              testid="track-lock-subtitles"
              pressed={tv.lockSubtitles}
              label="锁定字幕轨"
              hint={tv.lockSubtitles ? "字幕轨已锁定，点击解锁" : "锁定字幕轨：禁用拖动 / 裁剪 / 编辑"}
              onToggle={() => onToggleTrack?.("lockSubtitles")}
            >
              {tv.lockSubtitles ? <Lock size={13} /> : <LockOpen size={13} />}
            </TrackToggle>
          </span>
        </div>
        <div className="track">
          {s.subtitles.map((x) => {
            const pv = subMove?.id === x.id
              ? subMove
              : subTrim?.id === x.id
                ? subTrim
                : null;
            const viewStart = pv ? pv.startMs : x.startMs;
            const viewEnd = pv ? pv.endMs : x.endMs;
            const sliver = isSliver(viewEnd - viewStart);
            const editing = subEdit?.id === x.id;
            return (
              <button
                type="button"
                aria-label={`字幕 ${x.text}`}
                aria-pressed={x.disabled || undefined}
                key={x.id}
                className={`timeline-clip subtitle-clip${active(x.id)}${sliver ? " sliver" : ""}${x.disabled ? " disabled-clip" : ""}`}
                title={
                  x.disabled
                    ? "已停用：预览不显示该字幕（按 V 或右键可启用）"
                    : sliver
                      ? "片段过短（<100ms），建议删除或重新裁剪"
                      : editing
                        ? undefined
                        : "拖动整体平移 · 拖边缘裁剪 · 双击编辑文本"
                }
                style={{
                  left: width(viewStart),
                  width: width(viewEnd - viewStart),
                }}
                onPointerDown={(e) => {
                  if (editing) return;
                  beginSubMove(e, x);
                }}
                onPointerMove={moveSubMove}
                onPointerUp={endSubMove}
                onPointerCancel={endSubMove}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  beginSubEdit(x);
                }}
                onClick={() => {
                  if (subSuppressClickRef.current) {
                    subSuppressClickRef.current = false;
                    return;
                  }
                  seek(x.startMs);
                  select({ kind: "subtitle", id: x.id });
                }}
                onContextMenu={(e) => openMenu(e, "subtitle", x.id)}
              >
                {editing ? (
                  <input
                    className="subtitle-inline-edit"
                    data-testid="subtitle-inline-edit"
                    value={subEdit.value}
                    autoFocus
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      setSubEdit({ id: x.id, value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitSubEdit();
                      } else if (e.key === "Escape") {
                        setSubEdit(null);
                      }
                    }}
                    onBlur={() => commitSubEdit()}
                  />
                ) : (
                  x.text
                )}
                <i
                  className="clip-handle clip-handle-l"
                  data-testid="subtitle-handle-l"
                  aria-hidden="true"
                  onPointerDown={(e) => beginSubTrim(e, x, "l")}
                  onPointerMove={moveSubTrim}
                  onPointerUp={endSubTrim}
                  onPointerCancel={endSubTrim}
                />
                <i
                  className="clip-handle clip-handle-r"
                  data-testid="subtitle-handle-r"
                  aria-hidden="true"
                  onPointerDown={(e) => beginSubTrim(e, x, "r")}
                  onPointerMove={moveSubTrim}
                  onPointerUp={endSubTrim}
                  onPointerCancel={endSubTrim}
                />
              </button>
            );
          })}
        </div>
        <div className="track-label">
          <Music2 size={14} />
          音频
          <span className="track-switches">
            <TrackToggle
              testid="track-mute-audio"
              pressed={tv.muteAudio}
              label="静音音频轨"
              hint={tv.muteAudio ? "音频轨已静音，点击取消静音" : "静音音频轨：试玩 / 预览全部音频泳道不发声"}
              onToggle={() => onToggleTrack?.("muteAudio")}
            >
              {tv.muteAudio ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </TrackToggle>
            <TrackToggle
              testid="track-lock-audio"
              pressed={tv.lockAudio}
              label="锁定音频轨"
              hint={tv.lockAudio ? "音频轨已锁定，点击解锁" : "锁定音频轨：禁用全部泳道的拖动 / 裁剪 / 编辑"}
              onToggle={() => onToggleTrack?.("lockAudio")}
            >
              {tv.lockAudio ? <Lock size={13} /> : <LockOpen size={13} />}
            </TrackToggle>
          </span>
        </div>
        <div className="track audio-lanes" ref={audioLanesRef}>
          {Array.from({ length: laneRowCount }, (_, lane) => (
            <div className="audio-lane-row" data-lane={lane} key={lane}>
              {/* 左缘泳道标签：与轨头列的「音频」标题呼应，纵向下移一格即 A2。 */}
              <span
                className="audio-lane-label"
                data-testid={`audio-lane-${lane + 1}`}
                aria-hidden="true"
              >
                A{lane + 1}
              </span>
              {s.audios
                .filter((a) =>
                  a.id === audioMove?.id
                    ? audioMove.lane === lane
                    : audioLaneOf(a.id) === lane,
                )
                .map((a) => {
              const mv = audioMove?.id === a.id ? audioMove : null;
              const tv = audioTrim?.id === a.id ? audioTrim : null;
              const viewStart = mv ? mv.startMs : tv ? tv.startMs : a.startMs;
              const viewLen =
                tv && tv.id === a.id
                  ? tv.outMs - tv.inMs
                  : Math.max(0, a.outMs - a.inMs);
              const sliver = isSliver(viewLen);
              return (
                <button
                  type="button"
                  aria-label={`音频片段 ${a.id}`}
                  aria-pressed={a.disabled || undefined}
                  key={a.id}
                  data-lane={lane}
                  data-clip-id={a.id}
                  className={`timeline-clip audio-clip${active(a.id)}${sliver ? " sliver" : ""}${a.disabled ? " disabled-clip" : ""}`}
                  title={
                    a.disabled
                      ? "已停用：播放时静音（按 V 或右键可启用）"
                      : sliver
                        ? "片段过短（<100ms），建议删除或重新裁剪"
                        : "水平拖动平移 · 纵向拖动换泳道 · 拖边缘裁剪 · 右侧把手调音量"
                  }
                  style={{ left: width(viewStart), width: width(viewLen) }}
                  onPointerDown={(e) => beginAudioMove(e, a)}
                  onPointerMove={moveAudioMove}
                  onPointerUp={endAudioMove}
                  onPointerCancel={endAudioMove}
                  onClick={() => {
                    if (audioSuppressClickRef.current) {
                      audioSuppressClickRef.current = false;
                      return;
                    }
                    select({ kind: "audio", id: a.id });
                  }}
                  onContextMenu={(e) => openMenu(e, "audio", a.id)}
                >
                  <div className="waveform">
                    {Array.from({ length: 80 }, (_, i) => (
                      <i key={i} style={{ height: `${15 + ((i * 31) % 75)}%` }} />
                    ))}
                  </div>
                  <span>走廊环境音 · {Math.round(a.volume * 100)}%</span>
                  <span
                    className="audio-volume-handle"
                    data-testid="audio-volume-handle"
                    role="slider"
                    aria-label="音频音量"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(a.volume * 100)}
                    tabIndex={0}
                    title="上下拖动调节音量（5% 步进，↑/↓ 微调）"
                    onPointerDown={(e) => beginVolume(e, a)}
                    onPointerMove={moveVolume}
                    onPointerUp={endVolume}
                    onPointerCancel={endVolume}
                    onKeyDown={(e) => onVolumeKeyDown(e, a)}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    ♪
                  </span>
                  <i
                    className="clip-handle clip-handle-l"
                    data-testid="audio-handle-l"
                    aria-hidden="true"
                    onPointerDown={(e) => beginAudioTrim(e, a, "l")}
                    onPointerMove={moveAudioTrim}
                    onPointerUp={endAudioTrim}
                    onPointerCancel={endAudioTrim}
                  />
                  <i
                    className="clip-handle clip-handle-r"
                    data-testid="audio-handle-r"
                    aria-hidden="true"
                    onPointerDown={(e) => beginAudioTrim(e, a, "r")}
                    onPointerMove={moveAudioTrim}
                    onPointerUp={endAudioTrim}
                    onPointerCancel={endAudioTrim}
                  />
                </button>
              );
                })}
            </div>
          ))}
        </div>
        <div className="track-label">
          <Diamond size={14} />
          选择
        </div>
        <div className="track event-track">
          {s.choices.map((c) => {
            const dragging = choiceDrag?.id === c.id;
            return (
              <button
                type="button"
                aria-label={`选择点 ${c.prompt}`}
                aria-description="按住可拖拽调整出现时刻，或用 Alt+←/→ 微调 100ms"
                aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                title="按住拖动调整出现时刻（Alt+←/→ 微调 100ms）"
                key={c.id}
                className={`choice-marker${active(c.id)}${dragging ? " dragging" : ""}`}
                style={{ left: width(dragging ? choiceDrag!.atMs : c.atMs) }}
                onPointerDown={(e) => beginChoiceDrag(e, c)}
                onPointerMove={moveChoiceDrag}
                onPointerUp={endChoiceDrag}
                onPointerCancel={endChoiceDrag}
                onClick={() => {
                  if (choiceSuppressClickRef.current) {
                    choiceSuppressClickRef.current = false;
                    return;
                  }
                  select({ kind: "choice", id: c.id });
                }}
                onKeyDown={(e) => onChoiceKeyDown(e, c)}
                onContextMenu={(e) => openMenu(e, "choice", c.id)}
              >
                <span>◆</span>
                <b>{c.prompt}</b>
              </button>
            );
          })}
        </div>
        <div
          className={`playhead${drag === "head" ? " dragging" : ""}`}
          role="slider"
          aria-label="播放位置"
          aria-valuemin={0}
          aria-valuemax={duration(s)}
          aria-valuenow={Math.round(timeMs)}
          aria-valuetext={time(timeMs)}
          tabIndex={0}
          onKeyDown={onHeadKeyDown}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            beginScrub("head");
            e.currentTarget.focus();
          }}
          onPointerMove={moveScrub}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          style={{
            left: `calc(${labelWidth}px + (100% - ${labelWidth}px) * ${Math.min(1, timeMs / d)})`,
          }}
        >
          <i className="playhead-handle" data-testid="playhead-handle" />
          {drag === "head" && (
            <span className="playhead-time" aria-hidden="true">
              {time(timeMs)}
            </span>
          )}
        </div>
        {snapGuide !== null && (
          <div
            className="snap-guide"
            data-testid="snap-guide"
            aria-hidden="true"
            style={{
              left: `calc(${labelWidth}px + (100% - ${labelWidth}px) * ${Math.min(
                1,
                snapGuide / d,
              )})`,
            }}
          />
        )}
      </div>
      {trim && (
        <span
          className="clip-trim-badge"
          data-testid="clip-trim-badge"
          style={{ left: trim.x, top: trim.y }}
          aria-hidden="true"
        >
          {((trim.outMs - trim.inMs) / 1000).toFixed(1)}s
        </span>
      )}
      {choiceDrag && (
        <span
          className="playhead-time choice-drag-time"
          data-testid="choice-drag-time"
          style={{ left: choiceDrag.x, top: choiceDrag.y }}
          aria-hidden="true"
        >
          {time(choiceDrag.atMs)}
        </span>
      )}
      <footer className="timeline-footer">
        <span>毫秒时间轴 · 单视频轨 / 单字幕轨 / 音频多泳道（A1–A4）</span>
        <span className="timeline-keys">
          空格 播放 · Q/W 裁剪 · Ctrl+B 分割 · Ctrl+C/V 复制粘贴 · Del 删除 ·
          Shift+Del 波纹删除 · ←/→ 微移(33ms)
        </span>
        <span>
          {time(timeMs)} <span className="muted">/ {time(duration(s))}</span>
        </span>
      </footer>

      {subTrim && (
        <span
          className="clip-trim-badge"
          data-testid="subtitle-trim-badge"
          style={{ left: subTrim.x, top: subTrim.y }}
          aria-hidden="true"
        >
          {time(subTrim.edge === "l" ? subTrim.startMs : subTrim.endMs)}
        </span>
      )}
      {audioTrim && (
        <span
          className="clip-trim-badge"
          data-testid="audio-trim-badge"
          style={{ left: audioTrim.x, top: audioTrim.y }}
          aria-hidden="true"
        >
          {time(audioTrim.edge === "l" ? audioTrim.startMs : audioTrim.startMs + (audioTrim.outMs - audioTrim.inMs))}
        </span>
      )}
      {volDrag && (
        <span
          className="clip-trim-badge"
          data-testid="volume-drag-badge"
          style={{ left: volDrag.x, top: volDrag.y }}
          aria-hidden="true"
        >
          {Math.round(volDrag.volume * 100)}%
        </span>
      )}
      {menu && menuVideo && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="视频片段操作"
          restoreFocusTo={menu.trigger}
          onClose={() => setMenu(null)}
          items={videoItems(menuVideo, clipStart(menuVideo.id))}
        />
      )}
      {menu && menuSubtitle && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="字幕操作"
          restoreFocusTo={menu.trigger}
          onClose={() => setMenu(null)}
          items={subtitleItems(menuSubtitle)}
        />
      )}
      {menu && menuAudio && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="音频片段操作"
          restoreFocusTo={menu.trigger}
          onClose={() => setMenu(null)}
          items={audioItems(menuAudio)}
        />
      )}
      {menu && menuChoice && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="选择点操作"
          restoreFocusTo={menu.trigger}
          onClose={() => setMenu(null)}
          items={choiceItems(menuChoice)}
        />
      )}
    </section>
  );
}
