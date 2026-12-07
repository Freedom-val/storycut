import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  Diamond,
  Download,
  Film,
  Flag,
  FolderOpen,
  Sparkles,
  GitBranch,
  Home,
  Layers3,
  LayoutGrid,
  LayoutTemplate,
  Music2,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import {
  assetArt,
  assetReferences,
  blankScene,
  demoProject,
  duration,
  STILL_DEFAULT_MS,
  visualOutLimit,
  newProject,
  references,
  clipAt,
  time,
  uid,
  type HomeTrigger,
  type Project,
  type Scene,
  type Selection,
  type Asset,
  type Audio,
  type Subtitle,
  type SubtitleStyle,
  type PanelSkin,
  SUBTITLE_FONT_STACKS,
  type Value,
  type Var,
  type Video,
} from "./model";
import { importMediaFiles, MEDIA_ACCEPT } from "./mediaImport";
import { createVisualFile, visualApiReady } from "./visualGen";
import { explainRequestError, loadAiSettings } from "./aiPlan";
import {
  dropMedia,
  ensureMediaUrl,
  listStoredMedia,
  mediaUrl,
  mediaVersion,
  putMedia,
  subscribeMedia,
} from "./mediaStore";
import { normalizeProject } from "./storage";
import {
  clipCovering,
  clipsWithStart,
  firstFreeStart,
  firstFreeAudioPlacement,
  firstFreeSubtitleStart,
  AUDIO_MAX_PER_SCENE,
  cropAudioEnd,
  cropAudioStart,
  cropIn,
  cropOut,
  cropSubtitleEnd,
  cropSubtitleStart,
  duplicateClip,
  MIN_CLIP_MS,
  moveClip,
  removeClip,
  rippleCloseAudios,
  rippleCloseClips,
  rippleCloseSubtitles,
  sourceOffsetAt,
  spanInterior,
  splitAt,
  splitAudio,
  splitSubtitle,
  splittableClipsAt,
  subtitleSpan,
  audioSpan,
  trimHeadAbs,
  trimTailAbs,
  videoSpan,
  videoOverlaps,
  type ClipRef,
  type ClipSnapshot,
  type ClipSpan,
} from "./clipOps";
import ClipScreen from "./ClipScreen";
import {
  loadEndingRecords,
  loadProjects,
  loadTemplates,
  loadRunSaves,
  olderSnapshot,
  persistProjects,
  persistRunSave,
  persistTemplates,
  recordEndingHit,
  RUN_AUTO_SAVE_SLOT,
  RUN_MANUAL_SLOTS,
  type RunSave,
} from "./storage";
import { checkProject, type Issue } from "./validation";
import {
  choose,
  describeCondition,
  enabled,
  restoredRun,
  seekRun,
  setRunValue,
  snapshotRun,
  startRun,
  exploreRoutes,
  describeRoute,
  tickChoice,
  tickRun,
  warn,
  type DebugEvent,
  type Run,
} from "./runtime";
import PlayerHome, { type HomeStage } from "./PlayerHome";
import AiStudio from "./AiStudio";
import { buildPlayableHtml } from "./playableHtml";
import { loadViewPositions } from "./graphView";
import HomeEditor from "./HomeEditor";
import { renderText } from "./interpolate";
import SceneArt from "./SceneArt";
import StoryCutMark from "./StoryCutMark";
import Inspector, { ValueInput } from "./Inspector";
import Timeline, {
  DEFAULT_TRACK_VIEW,
  seekFromClientX,
  type TrackFlagKey,
  type TrackView,
} from "./Timeline";
import { useTimelineKeys, type TimelineCommand } from "./useTimelineKeys";
import { useHistory } from "./useHistory";
import ContextMenu, { type ContextMenuItem } from "./ContextMenu";
import Graph from "./Graph";
import { Field, Text } from "./Fields";
import TemplateCenter from "./TemplateCenter";

/**
 * 字幕样式 → 单条字幕 span 的内联样式：未设置的字段不输出（继承容器现状外观，
 * 预览 15px / 试玩 16px、居中、底部、无描边）。预览与试玩共用本函数。
 * 描边用八向 1px text-shadow 实现：Chrome/Edge 稳定可用，且不依赖带前缀属性。
 */
function subtitleLine(
  text: string,
  speaker: string | undefined,
  values: Record<string, Value>,
) {
  const name = speaker?.trim();
  return (
    <>
      {name ? <em className="subtitle-speaker">{name}</em> : null}
      {renderText(text, values).text}
    </>
  );
}
function subtitleTextStyle(st: SubtitleStyle | undefined): CSSProperties {
  if (!st) return {};
  const css: CSSProperties = {};
  const stack = st.fontFamily ? SUBTITLE_FONT_STACKS[st.fontFamily] : undefined;
  if (stack) css.fontFamily = stack;
  if (st.size !== undefined) css.fontSize = st.size;
  if (st.color) css.color = st.color;
  if (st.bold) css.fontWeight = 700;
  if (st.italic) css.fontStyle = "italic";
  if (st.underline) css.textDecoration = "underline";
  if (st.align) {
    css.textAlign = st.align;
    css.justifySelf = st.align;
  }
  if (st.strokeColor) {
    const c = st.strokeColor;
    css.textShadow = [
      "1px 0 0",
      "-1px 0 0",
      "0 1px 0",
      "0 -1px 0",
      "1px 1px 0",
      "-1px 1px 0",
      "1px -1px 0",
      "-1px -1px 0",
    ]
      .map((o) => `${o} ${c}`)
      .join(", ");
  }
  return css;
}
/** 字幕垂直位置 → 容器附加类（bottom 为 CSS 缺省，无需类）。 */
const subtitleVposClass = (st: SubtitleStyle | undefined) =>
  st?.vpos && st.vpos !== "bottom" ? ` vpos-${st.vpos}` : "";

function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`logo ${small ? "compact" : ""}`}>
      <span className="logo-mark">
        <StoryCutMark size={small ? 18 : 22} />
      </span>
      <b>StoryCut</b>
      {!small && <span className="logo-version">原型 / 0.1</span>}
    </div>
  );
}
function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const node = ref.current!;
    const getFocus = () =>
      Array.from(
        node.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input,select,textarea,[tabindex="0"]',
        ),
      ).filter((x) => x.offsetParent !== null);
    getFocus()[0]?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      }
      if (e.key === "Tab") {
        const list = getFocus(),
          a = list[0],
          b = list.at(-1);
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          b?.focus();
        } else if (!e.shiftKey && document.activeElement === b) {
          e.preventDefault();
          a?.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" aria-label="关闭弹窗" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
/**
 * 变量分组输入：常用分组下拉（共享 datalist#var-group-options）+ 自由输入。
 * 与 Fields.Text 一致地「失焦或回车提交、Esc 还原」，避免逐字写入撤销历史。
 */
function GroupField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (group: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim();
    if (next !== value) onChange(next);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        list="var-group-options"
        aria-label={label}
        value={draft}
        placeholder="未分组"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setDraft(value);
        }}
      />
    </label>
  );
}
/** 素材删除引用保护的统一文案：给出引用场景数与名称。 */
function referenceWarning(a: Asset, refs: string[]) {  const shown = refs.slice(0, 3).join("、");
  return `不能删除「${a.name}」：仍被 ${refs.length} 个场景引用（${shown}${refs.length > 3 ? " 等" : ""}）。请先在这些场景中移除对应片段。`;
}
/**
 * 素材库缩略图右键菜单的接线点。
 *
 * 「添加到当前场景」直接复用现有 addAsset，始终可用；「重命名素材」「删除素材」
 * 的处理器由素材库任务（wb/assets）提供，本任务不重复实现其逻辑。这里按
 * 「处理器是否存在」动态启用：缺失时菜单项仍然渲染，但保持禁用并用 title
 * 说明原因，避免出现点了没反应的死入口。素材库任务接入时，只需在调用处
 * 传入 onRename / onRemove 两个处理器即可启用。
 */
export function assetMenuItems(handlers: {
  asset: Asset;
  onAddToScene: () => void;
  onRename?: (asset: Asset) => void;
  onRemove?: (asset: Asset) => void;
}): ContextMenuItem[] {
  const { asset: a, onAddToScene, onRename, onRemove } = handlers;
  const pending = "对应功能尚未就绪";
  return [
    { key: "add", label: "添加到当前场景", onSelect: onAddToScene },
    { separator: true, key: "sep" },
    {
      key: "rename",
      label: "重命名素材",
      disabled: !onRename,
      title: onRename ? undefined : pending,
      onSelect: () => onRename?.(a),
    },
    {
      key: "remove",
      label: "删除素材",
      danger: true,
      disabled: !onRemove,
      title: onRemove ? undefined : pending,
      onSelect: () => onRemove?.(a),
    },
  ];
}
function withGraphLayout(p: Project): Project {
  const cached = loadViewPositions(p.id);
  if (!Object.keys(cached).length) return p;
  return { ...p, graphPositions: cached };
}
function downloadJSON(p: Project) {
  const stamped = withGraphLayout(p);
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(stamped, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${p.name}-原型项目.json`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}
/** 备份：把项目与可选的媒体本体打包成单个 JSON 文档（storycut-backup/1）。 */
async function buildBackup(p: Project, includeMedia: boolean) {
  const media: Record<string, string> = {};
  if (includeMedia) {
    const stored = await listStoredMedia();
    const ids = new Set(p.assets.map((a) => a.id));
    for (const { assetId, blob } of stored) {
      if (!ids.has(assetId)) continue;
      media[assetId] = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      });
    }
  }
  return {
    format: "storycut-backup/1",
    exportedAt: new Date().toISOString(),
    project: withGraphLayout(p),
    media,
  };
}



/**
 * 场景列表的视频导入：用文件名去掉扩展名作为新场景的名称。
 * 没有扩展名（或点在开头）时保留原名，不做重名检测。
 */
function sceneNameFromFile(fileName: string) {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}
function sceneGroups(scenes: Scene[]) {
  if (!scenes.some((scene) => scene.chapter?.trim()))
    return [{ name: "", scenes }];
  const order: string[] = [];
  const grouped = new Map<string, Scene[]>();
  for (const scene of scenes) {
    const name = scene.chapter?.trim() || "未分章";
    if (!grouped.has(name)) {
      grouped.set(name, []);
      order.push(name);
    }
    grouped.get(name)!.push(scene);
  }
  return order.map((name) => ({ name, scenes: grouped.get(name)! }));
}
function initialState() {
  const data = loadProjects();
  let active: string | null = null;
  try {
    active = sessionStorage.getItem("storycut.active");
  } catch {
    /* local session is optional */
  }
  return {
    ...data,
    project: data.projects.find((p) => p.id === active) ?? null,
  };
}
/** 可裁剪 / 可分割的片段目标：视频 / 字幕 / 音频三类结构不同，用判别联合统一表达。 */
type ClipTarget =
  | { kind: "video"; ref: ClipRef }
  | { kind: "subtitle"; clip: Subtitle }
  | { kind: "audio"; clip: Audio };

/** 选中对象的片段引用（三类片段皆可）；不是片段或不在当前场景时返回 undefined。 */
function selectedClipTarget(
  sel: Selection | null,
  sc: Scene,
): ClipTarget | undefined {
  if (!sel) return undefined;
  if (sel.kind === "video") {
    const ref = clipsWithStart(sc.videos).find((c) => c.clip.id === sel.id);
    return ref ? { kind: "video", ref } : undefined;
  }
  if (sel.kind === "subtitle") {
    const clip = sc.subtitles.find((x) => x.id === sel.id);
    return clip ? { kind: "subtitle", clip } : undefined;
  }
  if (sel.kind === "audio") {
    const clip = sc.audios.find((x) => x.id === sel.id);
    return clip ? { kind: "audio", clip } : undefined;
  }
  return undefined;
}

/** 目标片段在时间轴上的区间；三类换算统一由 clipOps 提供。 */
function targetSpan(t: ClipTarget): ClipSpan {
  if (t.kind === "video") return videoSpan(t.ref);
  if (t.kind === "subtitle") return subtitleSpan(t.clip);
  return audioSpan(t.clip);
}

/** 目标片段对应的选择对象（前段保留原 id，选中据此保持稳定）。 */
function targetSelection(t: ClipTarget): Selection {
  return t.kind === "video"
    ? { kind: "video", id: t.ref.clip.id }
    : { kind: t.kind, id: t.clip.id };
}

/**
 * 在当前编辑副本里把目标片段就地替换为前后两段（前段保留原 id，后段用新 id）。
 * 三类片段各调各自的纯函数，分割换算全部收敛在 clipOps；同一份实现既服务
 * 「只分割选中的那一个」，也服务「跨多轨一次全切」。
 */
function splitTargetInPlace(sc: Scene, target: ClipTarget, timeMs: number) {
  if (target.kind === "video") {
    const idx = sc.videos.findIndex((x) => x.id === target.ref.clip.id);
    if (idx < 0) return;
    const parts = splitAt(sc.videos[idx], target.ref.startMs, timeMs, uid("vcl_"));
    if (parts) sc.videos.splice(idx, 1, parts[0], parts[1]);
  } else if (target.kind === "subtitle") {
    const idx = sc.subtitles.findIndex((x) => x.id === target.clip.id);
    if (idx < 0) return;
    const parts = splitSubtitle(sc.subtitles[idx], timeMs, uid("sub_"));
    if (parts) sc.subtitles.splice(idx, 1, parts[0], parts[1]);
  } else {
    const idx = sc.audios.findIndex((x) => x.id === target.clip.id);
    if (idx < 0) return;
    const parts = splitAudio(sc.audios[idx], timeMs, uid("acl_"));
    if (parts) sc.audios.splice(idx, 1, parts[0], parts[1]);
  }
}
export default function App() {
  const persistenceFailures = useRef(new Map<string, string>());
  const [boot] = useState(initialState),
    [projects, setProjects] = useState(boot.projects);
  // 模板独立于项目列表：存单独键，首页模板区据此渲染，无模板时整区隐藏。
  const [templates, setTemplates] = useState<Project[]>(
    () => loadTemplates().templates,
  );
  // 首页是「项目首页 / 模板中心」两态视图：不引入路由库，只用视图状态切换。
  const [homeView, setHomeView] = useState<"home" | "templates">("home");
  // 首页滚动容器：切换视图时把滚动位置重置到顶部（模板中心的搜索词随组件卸载重置）。
  const homeScrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    homeScrollRef.current?.scrollTo({ top: 0 });
  }, [homeView]);
  // 项目内容与撤销 / 重做历史栈绑定：变更入口（edit / commitAssets）记一条快照，
  // 打开 / 新建 / 重置项目时清空历史，保存只更新元数据不动历史。
  const history = useHistory(boot.project);
  const project = history.project;
  const [sceneId, setSceneId] = useState(boot.project?.entry ?? ""),
    [selection, setSelection] = useState<Selection | null>(
      boot.project?.entry ? { kind: "scene", id: boot.project.entry } : null,
    ),
    [previewMs, setPreviewMs] = useState(0),
    [previewPlaying, setPreviewPlaying] = useState(false);
  const [visualPrompt, setVisualPrompt] = useState("");
  const [visualBusy, setVisualBusy] = useState("");
  const [sceneQuery, setSceneQuery] = useState("");
  const visualAbortRef = useRef<AbortController | null>(null);
  /** 试玩区间（视图态）：入 / 出点为当前播放头时刻，允许空隙调试；不进模型、导出与撤销。 */
  const [previewRange, setPreviewRange] = useState<{
    inMs: number;
    outMs: number;
  } | null>(null);
  // 编辑器工作区：时间轴 / 剧情图 / AI 编排 / 影游首页。
  const [workspace, setWorkspace] = useState<
    "timeline" | "graph" | "ai" | "home"
  >("timeline"),
    [leftTab, setLeftTab] = useState<"video" | "audio">("video"),
    [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false),
    [dragging, setDragging] = useState(false),
    [assetError, setAssetError] = useState(""),
    [renamingId, setRenamingId] = useState<string | null>(null),
    [renameDraft, setRenameDraft] = useState(""),
    [removing, setRemoving] = useState<Asset | null>(null);
  // 片段剪贴板：App 级状态，单片段深拷贝快照（kind 决定落回的轨）；项目切换清空。
  const [clipboard, setClipboard] = useState<ClipSnapshot | null>(null);
  // 属性剪贴板：本期只有音频音量；与片段剪贴板一起随项目切换清空。
  const [propClipboard, setPropClipboard] = useState<{ volume: number } | null>(
    null,
  );
  const fileRef = useRef<HTMLInputElement>(null);
  // 场景列表的两个导入入口各自持有一个仅限对应类型的选择输入。
  const sceneMediaRef = useRef<HTMLInputElement>(null);
  // 拖拽 / 刮擦期间临时暂停，并记住暂停前的播放状态，松手后据此恢复。
  const wasPlayingRef = useRef(false);
  // 素材库缩略图右键菜单：只保存坐标与触发元素，菜单项按当前素材即时构造。
  const [assetMenu, setAssetMenu] = useState<{
    x: number;
    y: number;
    assetId: string;
    trigger: HTMLElement;
  } | null>(null);
  const [dirty, setDirty] = useState(false),
    [saveError, setSaveError] = useState(""),
    [storageError, setStorageError] = useState(boot.error),
    [toast, setToast] = useState("");
  const [modal, setModal] = useState<
      "create" | "variables" | "export" | "reset" | "rename" | "shortcuts" | null
    >(null),
    [name, setName] = useState(""),
    [nameError, setNameError] = useState("");
  /**
   * 功能磁贴的落地意图：功能磁贴与新建大卡片共用同一个创建弹窗，磁贴在
   * 打开弹窗时记录来源，创建成功、编辑器首帧渲染后按意图直达对应工作区/面板。
   * 弹窗取消（取消按钮 / Esc / 遮罩）即清空，不落任何地；从大卡片、空白卡等
   * 其他入口创建时意图不存在，保持默认时间轴落地。
   */
  const [createLanding, setCreateLanding] = useState<
    "graph" | "ai" | "play" | "home" | null
  >(null);
  /**
   * 功能磁贴的「功能入口」选择弹窗（feat/tile-entry）：磁贴语义从「新建快捷
   * 方式」升级为「打开最近项目进入该功能区，或新建」。recent 按当前排序取
   * 第一项（含内置演示）；空项目列表时不弹选择、直接走新建弹窗。
   */
  const [tileEntry, setTileEntry] = useState<{
    type: "graph" | "ai" | "play" | "home";
    label: string;
    recent: Project;
  } | null>(null);
  // 重命名弹窗的目标项目：与新建弹窗共用 name / nameError 输入状态。
  const [renameTarget, setRenameTarget] = useState<Project | null>(null);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [routeLines, setRouteLines] = useState<string[] | null>(null);
  const [issueFilter, setIssueFilter] = useState<"all" | "block" | "warning">(
    "all",
  );
  const [playMode, setPlayMode] = useState(false),
    [run, setRun] = useState<Run | null>(null),
    [runProject, setRunProject] = useState<Project | null>(null);
  /**
   * 影游首页外壳（Project.home，设计蓝本 §3）：homeStage 非 null 时试玩处于
   * 前导阶段——logo 页 → 内容警告页 → 首页（菜单），点「开始游戏」（start
   * 菜单项）才 startRun 进入试玩舞台；settings / credits 是首页的两个次级页。
   * homeValues 是菜单动作的变量画布（初值 = 项目变量初值，动作即时生效并作为
   * 门控求值输入，开始游戏时整体覆盖 Run.values）。skipHome 是编辑器「跳过
   * 首页」调试开关（会话态），勾选后试玩绕过首页直插入口场景。
   */
  const [homeStage, setHomeStage] = useState<HomeStage | null>(null),
    [homeValues, setHomeValues] = useState<Run["values"]>({}),
    [homeEvents, setHomeEvents] = useState<DebugEvent[]>([]),
    [masterVolume, setMasterVolume] = useState(100),
    [skipHome, setSkipHome] = useState(false);
  /**
   * 玩家存档（每项目 3 手动槽 + 1 检查点 AUTO 槽，storage.ts 独立键）：
   * savesDialog 记录槽位弹窗的打开方式（save / load / 首页 continue），
   * runSaves 是打开时读出的当前项目存档缓存，overwriteSlot 记录待覆盖确认的
   * 槽号（覆盖已占用槽需二次确认）。存档不随重新开始 / 退出试玩清空，
   * 只在被同槽覆盖时消失。
   */
  const [savesDialog, setSavesDialog] = useState<
    "save" | "load" | "continue" | null
  >(null),
    [runSaves, setRunSaves] = useState<RunSave[]>([]),
    [savesError, setSavesError] = useState(""),
    [overwriteSlot, setOverwriteSlot] = useState<number | null>(null),
    /** 结局 / 错误浮层的「回检查点重试」依据：进入定局态时读出的 AUTO 槽快照。 */
    [autoSave, setAutoSave] = useState<RunSave | null>(null);
  /**
   * 轨头开关（对齐剪映轨头 🔒👁🔊）：纯**视图状态**——不进模型、不进导出、不产生
   * 撤销记录；切换即时生效。会话态，重载后回到默认（全部关闭）。
   */
  const [trackView, setTrackView] = useState<TrackView>(DEFAULT_TRACK_VIEW);
  const toggleTrack = (key: TrackFlagKey) =>
    setTrackView((v) => ({ ...v, [key]: !v[key] }));
  const [newVarName, setNewVarName] = useState(""),
    [newVarType, setNewVarType] = useState<"number" | "boolean">("number"),
    [newVarDesc, setNewVarDesc] = useState(""),
    [newVarGroup, setNewVarGroup] = useState(""),
    [varFilter, setVarFilter] = useState(""),
    [varGroupFilter, setVarGroupFilter] = useState("all"),
    [varError, setVarError] = useState(""),
    [downloaded, setDownloaded] = useState(false);
  // 完整备份：勾选后把 IndexedDB 里的媒体本体 base64 打进单个 JSON 文档。
  const [backupMedia, setBackupMedia] = useState(false);
  const [backupBytes, setBackupBytes] = useState<number | null>(null);
  const [packing, setPacking] = useState(false);
  // 首页最近项目：名称/描述子串搜索 + 排序（最近保存 / 名称）。
  const [homeQuery, setHomeQuery] = useState("");
  const [homeSort, setHomeSort] = useState<"recent" | "name">("recent");
  // 重命名弹窗一并维护的项目描述（可选）。
  const [renameDesc, setRenameDesc] = useState("");
  // 编辑器顶栏「文件」菜单与首页「导入备份」的文件输入。
  const [fileMenu, setFileMenu] = useState<{
    x: number;
    y: number;
    trigger: HTMLElement;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const scene = project?.scenes.find((s) => s.id === sceneId);
  const runScene =
    run && runProject
      ? runProject.scenes.find((s) => s.id === run.sceneId)
      : undefined;
  // 试玩视图进度条用：场景悬空（如空项目的 error 运行态）时按 0 处理，不抛错。
  const runDuration = runScene ? duration(runScene) : 0;
  // 试玩当前时刻命中的字幕（校验保证单轨不重叠，正常至多一条；垂直定位取第一条）。
  const runActiveSubs =
    runScene && run
      ? runScene.subtitles.filter(
          (x) =>
            !x.disabled &&
            run.timeMs >= x.startMs &&
            run.timeMs < x.endMs,
        )
      : [];
  const runChoice =
    runScene && run?.choiceId
      ? runScene.choices.find((c) => c.id === run.choiceId)
      : undefined;
  // 当前画面是否由本地导入素材真实播放：两处模式徽标据此如实标注。
  useSyncExternalStore(subscribeMedia, mediaVersion);
  const previewReal = Boolean(
    project &&
      scene &&
      mediaUrl(clipAt(project, scene, previewMs)?.asset?.id ?? ""),
  );
  const runReal = Boolean(
    runProject &&
      runScene &&
      run &&
      mediaUrl(clipAt(runProject, runScene, run.timeMs)?.asset?.id ?? ""),
  );
  const issues = project ? checkProject(project) : [];
  const blocks = issues.filter((i) => i.severity === "block");
  const assetQuery = search.trim().toLowerCase();
  const visibleAssets = (project?.assets ?? []).filter(
    (a) =>
      (leftTab === "video"
        ? a.type === "video" || a.type === "image"
        : a.type === leftTab) &&
      a.name.toLowerCase().includes(assetQuery),
  );
  // ---- 变量面板：分组聚合、筛选与运行值列 ----
  const allVars: Var[] = project?.variables ?? [];
  const varGroupNames = Array.from(
    new Set(
      allVars
        .map((v) => v.group?.trim())
        .filter((g): g is string => Boolean(g)),
    ),
  ).sort((a, b) => a.localeCompare(b, "zh-Hans"));
  const hasUngrouped = allVars.some((v) => !v.group?.trim());
  /** 试玩运行中（存在且未结束）才展示实时「当前值」列。 */
  const varActive = Boolean(
    run && run.status !== "ending" && run.status !== "error",
  );
  const varFilterText = varFilter.trim().toLowerCase();
  const varVisible = allVars.filter((v) => {
    const group = v.group?.trim() ?? "";
    if (varGroupFilter !== "all" && group !== varGroupFilter) return false;
    if (!varFilterText) return true;
    return [v.name, v.desc ?? "", group].some((t) =>
      t.toLowerCase().includes(varFilterText),
    );
  });
  const varBuckets: { key: string; label: string; vars: Var[] }[] = [];
  for (const name of varGroupNames) {
    const vars = varVisible.filter((v) => (v.group?.trim() ?? "") === name);
    if (vars.length) varBuckets.push({ key: name, label: name, vars });
  }
  const ungroupedVars = varVisible.filter((v) => !(v.group?.trim() ?? ""));
  if (ungroupedVars.length)
    varBuckets.push({ key: "__none__", label: "未分组", vars: ungroupedVars });
  const notify = (text: string) => setToast(text);
  /** 预览侧的插值取值：预览不是运行态，用项目初值（与试玩共用同一渲染函数）。 */
  const previewValues = Object.fromEntries(
    (project?.variables ?? []).map((v) => [v.id, v.initial]),
  );
  // 预览当前时刻命中的字幕（与试玩同口径；垂直定位取第一条）。
  const previewActiveSubs = (scene?.subtitles ?? []).filter(
    (x) =>
      !x.disabled &&
      previewMs >= x.startMs &&
      previewMs < x.endMs,
  );
  // 首页最近项目：按名称/描述子串过滤，再按最近（数组序即保存序）或名称排序。
  const query = homeQuery.trim().toLowerCase();
  const visibleProjects = projects
    .filter(
      (p) =>
        !query ||
        p.name.toLowerCase().includes(query) ||
        (p.desc ?? "").toLowerCase().includes(query),
    )
    .sort((a, b) =>
      homeSort === "name" ? a.name.localeCompare(b.name, "zh") : 0,
    );
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 5500);
    return () => clearTimeout(t);
  }, [toast]);
  // 「?」呼出 / 关闭快捷键速查表；输入焦点内与试玩态不响应。
  useEffect(() => {
    if (playMode) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (["input", "textarea", "select"].includes(el.tagName.toLowerCase()) ||
          el.isContentEditable)
      )
        return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      setModal((m) => (m === "shortcuts" ? null : m ? m : "shortcuts"));
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [playMode]);
  /**
   * 项目内容变更入口：深拷贝当前项目 → 应用变更 → 记入撤销历史。
   * 每次调用恰好产生一条历史记录，是时间轴 / 属性面板所有内容编辑的收敛点。
   */
  function edit(fn: (p: Project) => void) {
    if (!project) return;
    const next = structuredClone(project);
    fn(next);
    history.commit(project, next);
    setDirty(true);
    setSaveError("");
  }
  function select(sel: Selection) {
    setSelection(sel);
    setPreviewPlaying(false);
    if (sel.kind === "choice" || sel.kind === "branch") {
      const c = scene?.choices.find(
        (c) => c.id === sel.id || c.branches.some((b) => b.id === sel.id),
      );
      if (c) setPreviewMs(c.atMs);
    }
  }
  function goScene(id: string) {
    setSceneId(id);
    setSelection({ kind: "scene", id });
    setPreviewMs(0);
    setPreviewPlaying(false);
  }
  // ---- 时间轴剪辑命令：快捷键（useTimelineKeys）与工具栏按钮共用的唯一实现 ----
  /**
   * Q / W 裁剪的目标解析：选中的片段（视频 / 字幕 / 音频三类皆可，且播放头严格
   * 位于其内部）优先；未选中（或播放头不在选中片段内部）时取播放头所在的**视频**
   * 片段；两者皆无时返回 undefined，由调用方 toast 且不做任何修改。
   */
  function trimTarget(): ClipTarget | undefined {
    if (!scene) return undefined;
    const picked = selectedClipTarget(selection, scene);
    if (picked && spanInterior(targetSpan(picked), previewMs)) return picked;
    const hit = clipCovering(scene.videos, previewMs);
    return hit ? { kind: "video", ref: hit } : undefined;
  }
  /**
   * Q = 向左裁剪（入点 / 起点裁到播放头）、W = 向右裁剪（出点 / 终点裁到播放头）。
   * 三类片段的换算与 `MIN_CLIP_MS`（100ms）最小片段时长守卫全部走 clipOps 纯函数，
   * 组件内不写第二份：视频沿用 `cropIn` / `cropOut`（源偏移 + 只裁不扩），字幕改绝对
   * 起点 / 终点，音频改绝对起点 / 终点并同步源入点。
   */
  function cropClip(edge: "start" | "end") {
    if (!scene) return;
    const target = trimTarget();
    if (!target) {
      notify("播放头不在任何可裁剪的片段内");
      return;
    }
    const at = previewMs;
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === scene.id);
      if (!sc) return;
      if (target.kind === "video") {
        const v = sc.videos.find((x) => x.id === target.ref.clip.id);
        if (!v) return;
        const offset = sourceOffsetAt(v, target.ref.startMs, at);
        Object.assign(v, edge === "start" ? cropIn(v, offset) : cropOut(v, offset));
      } else if (target.kind === "subtitle") {
        const x = sc.subtitles.find((y) => y.id === target.clip.id);
        if (!x)
          return;
        Object.assign(
          x,
          edge === "start" ? cropSubtitleStart(x, at) : cropSubtitleEnd(x, at),
        );
      } else {
        const a = sc.audios.find((y) => y.id === target.clip.id);
        if (!a) return;
        Object.assign(
          a,
          edge === "start" ? cropAudioStart(a, at) : cropAudioEnd(a, at),
        );
      }
    });
    select(targetSelection(target));
  }
  /**
   * Ctrl/Cmd+B 与工具栏：分隔播放头处的片段。目标解析：选中的片段（三类皆可）且
   * 播放头严格在其内部时**只分割它**；否则分割播放头所在的所有轨片段（视频 /
   * 字幕 / 音频），跨多轨包进**一次** `edit()`，因此撤销一步全部复原。
   * 分割后：只分割一个片段时选中它的前段（保留原 id），跨多轨时回落选中场景。
   */
  function splitClip() {
    if (!scene) return;
    const at = previewMs;
    const picked = selectedClipTarget(selection, scene);
    let targets: ClipTarget[];
    if (picked && spanInterior(targetSpan(picked), at)) {
      targets = [picked];
    } else {
      const hit = splittableClipsAt(
        scene.videos,
        scene.subtitles,
        scene.audios,
        at,
      );
      targets = [
        ...hit.videos.map((ref): ClipTarget => ({ kind: "video", ref })),
        ...hit.subtitles.map((clip): ClipTarget => ({ kind: "subtitle", clip })),
        ...hit.audios.map((clip): ClipTarget => ({ kind: "audio", clip })),
      ];
    }
    if (!targets.length) {
      notify("片段太短，无法分割");
      return;
    }
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === scene.id);
      if (!sc) return;
      for (const target of targets) splitTargetInPlace(sc, target, at);
    });
    select(
      targets.length === 1
        ? targetSelection(targets[0])
        : { kind: "scene", id: scene.id },
    );
  }
  /** Delete / 工具栏：经 confirm 删除选中的视频片段，选中回落到场景。 */
  function removeSelectedClip() {
    if (!scene || selection?.kind !== "video") return;
    const clip = scene.videos.find((v) => v.id === selection.id);
    if (!clip) return;
    const asset = project?.assets.find((a) => a.id === clip.assetId);
    if (
      !window.confirm(
        `确定从时间轴删除片段「${asset?.name ?? "视频"}」吗？删除后可在属性面板重新添加。`,
      )
    )
      return;
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === scene.id);
      if (sc) sc.videos = removeClip(sc.videos, clip.id);
    });
    // 与右键菜单 / 属性面板一致：选中回落到场景，避免指向已删除对象。
    select({ kind: "scene", id: scene.id });
  }
  /** Ctrl/Cmd+D 与工具栏：把选中的视频片段复制一份紧随其后，并选中新片段。 */
  function duplicateSelectedClip() {
    if (!scene || selection?.kind !== "video") return;
    if (!scene.videos.some((v) => v.id === selection.id)) return;
    const id = uid("vcl_");
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === scene.id);
      if (sc) sc.videos = duplicateClip(sc.videos, selection.id, id);
    });
    select({ kind: "video", id });
  }
  /** 轨道锁定判定（轨级视图态）：锁定的轨禁用拖动 / 裁剪 / 编辑与 V 键停用。 */
  const isLocked = (kind: "video" | "subtitle" | "audio") =>
    kind === "video"
      ? trackView.lockVideo
      : kind === "subtitle"
        ? trackView.lockSubtitles
        : trackView.lockAudio;
  /**
   * 停用 / 启用片段（对齐剪映「停用片段 V」）：一次 edit() = 一条撤销记录。
   * 轨道锁定时不生效（与拖动 / 裁剪的拒绝口径一致）。停用片段仍占轨、仍参与
   * 既有重叠校验；只在播放 / 预览中跳过。
   */
  function toggleClipDisabledFor(
    kind: "video" | "subtitle" | "audio",
    id: string,
  ) {
    if (!scene) return;
    if (isLocked(kind)) {
      notify("轨道已锁定，无法停用 / 启用片段");
      return;
    }
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === scene.id);
      if (!sc) return;
      if (kind === "video") {
        const v = sc.videos.find((x) => x.id === id);
        if (v) v.disabled = !v.disabled;
      } else if (kind === "subtitle") {
        const x = sc.subtitles.find((y) => y.id === id);
        if (x) x.disabled = !x.disabled;
      } else {
        const a = sc.audios.find((y) => y.id === id);
        if (a) a.disabled = !a.disabled;
      }
    });
  }
  /** V 键：停用 / 启用**当前选中**的片段（三类皆可）。 */
  function toggleSelectedDisabled() {
    if (!selection) {
      notify("请先选中一个片段，再按 V 停用 / 启用");
      return;
    }
    if (
      selection.kind !== "video" &&
      selection.kind !== "subtitle" &&
      selection.kind !== "audio"
    ) {
      notify("请先选中一个片段，再按 V 停用 / 启用");
      return;
    }
    toggleClipDisabledFor(selection.kind, selection.id);
  }
  // ---- 片段剪贴板：复制 / 剪切 / 粘贴 / 波纹删除 / 属性复制粘贴 ----
  // 快捷键（useTimelineKeys）与三类右键菜单共用下面这批命令，不存在第二份实现。
  /** 按类型 + id 在当前场景里定位片段，统一走 ClipTarget 判别；找不到返回 undefined。 */
  function clipById(kind: "video" | "subtitle" | "audio", id: string): ClipTarget | undefined {
    if (!scene) return undefined;
    if (kind === "video") {
      const ref = clipsWithStart(scene.videos).find((c) => c.clip.id === id);
      return ref ? { kind: "video", ref } : undefined;
    }
    if (kind === "subtitle") {
      const clip = scene.subtitles.find((x) => x.id === id);
      return clip ? { kind: "subtitle", clip } : undefined;
    }
    const clip = scene.audios.find((a) => a.id === id);
    return clip ? { kind: "audio", clip } : undefined;
  }
  /** 轨道锁定守卫：剪贴板的写命令（剪切 / 波纹删除 / 粘贴入轨）统一在此拒绝。 */
  function guardLocked(kind: "video" | "subtitle" | "audio"): boolean {
    if (isLocked(kind)) {
      notify("轨道已锁定，无法编辑该轨片段");
      return true;
    }
    return false;
  }
  /** 删除 / 剪切与波纹删除的 confirm 文案：删除沿用既有口径，波纹注明左移语义。 */
  function clipConfirmText(t: ClipTarget, ripple: boolean): string {
    if (t.kind === "video") {
      const asset = project?.assets.find((a) => a.id === t.ref.clip.assetId);
      const name = asset?.name ?? "视频";
      return ripple
        ? `确定波纹删除片段「${name}」吗？后续片段将左移闭合空隙。`
        : `确定从时间轴删除片段「${name}」吗？删除后可在属性面板重新添加。`;
    }
    if (t.kind === "subtitle")
      return ripple
        ? `确定波纹删除字幕「${t.clip.text}」吗？后续片段将左移闭合空隙。`
        : `确定删除字幕「${t.clip.text}」吗？删除后可重新添加。`;
    return ripple
      ? "确定波纹删除该音频片段吗？后续片段将左移闭合空隙。"
      : "确定删除该音频片段吗？删除后可重新添加。";
  }
  /** 复制片段进剪贴板：整段深拷贝快照（含全部字段），不影响当前选中与历史。 */
  function copyClip(kind: "video" | "subtitle" | "audio", id: string) {
    const t = clipById(kind, id);
    if (!t) return;
    setClipboard(
      t.kind === "video"
        ? { kind: "video", payload: structuredClone(t.ref.clip) }
        : t.kind === "subtitle"
          ? { kind: "subtitle", payload: structuredClone(t.clip) }
          : { kind: "audio", payload: structuredClone(t.clip) },
    );
  }
  /** 剪切 = 复制 + 删除：confirm 通过后快照进剪贴板，删除沿用既有选中回落。 */
  function cutClip(kind: "video" | "subtitle" | "audio", id: string) {
    const t = clipById(kind, id);
    if (!t || !scene) return;
    if (guardLocked(kind)) return;
    if (!window.confirm(clipConfirmText(t, false))) return;
    copyClip(kind, id);
    const sid = scene.id;
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === sid);
      if (!sc) return;
      if (t.kind === "video") sc.videos = removeClip(sc.videos, id);
      else if (t.kind === "subtitle")
        sc.subtitles = sc.subtitles.filter((x) => x.id !== id);
      else sc.audios = sc.audios.filter((x) => x.id !== id);
    });
    select({ kind: "scene", id: sid });
  }
  /**
   * 粘贴到播放头：按快照类型落回对应轨，起点 = 播放头。视频用 `firstFreeStart`
   * 找首个容纳空隙；字幕 / 音频与同轨既有片段重叠时右移到首个不重叠位置。
   * 新 id 用 uid，停用类字段随快照保留；一次 edit()（一条撤销），完成后选中新片段。
   */
  function pasteClipboardClip() {
    if (!scene || !clipboard) return;
    const snapshot = clipboard;
    if (guardLocked(snapshot.kind)) return;
    // 快照引用的素材已在本项目删除时拒绝粘贴（字幕没有素材引用，不受限）。
    if (
      (snapshot.kind === "video" &&
        !project?.assets.some((a) => a.id === snapshot.payload.assetId)) ||
      (snapshot.kind === "audio" &&
        !project?.assets.some((a) => a.id === snapshot.payload.assetId))
    ) {
      notify("片段引用的素材已删除，无法粘贴");
      return;
    }
    const at = previewMs;
    const sid = scene.id;
    // 泳道版式的粘贴守卫：补上音频条数上限（修复旧已知限制「粘贴不校验音频
    // 条数上限」）；音频落位改用跨泳道最早空位（天然不与任何轨重叠）。
    if (snapshot.kind === "audio" && scene.audios.length >= AUDIO_MAX_PER_SCENE) {
      notify("每个场景最多 8 条音频片段。");
      return;
    }
    let newId = "";
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === sid);
      if (!sc) return;
      if (snapshot.kind === "video") {
        const v = snapshot.payload;
        newId = uid("vcl_");
        sc.videos.push({
          ...v,
          id: newId,
          startMs: firstFreeStart(
            sc.videos,
            null,
            at,
            Math.max(0, v.outMs - v.inMs),
          ),
        });
      } else if (snapshot.kind === "subtitle") {
        const x = snapshot.payload;
        newId = uid("sub_");
        const start = firstFreeSubtitleStart(
          sc.subtitles,
          at,
          Math.max(0, x.endMs - x.startMs),
        );
        sc.subtitles.push({
          ...x,
          id: newId,
          startMs: start,
          endMs: start + Math.max(0, x.endMs - x.startMs),
        });
      } else {
        const a = snapshot.payload;
        newId = uid("acl_");
        // 不携带快照里的 lane：粘贴落到 first-fit 自动轨（由推导兜底渲染）。
        const { lane: _lane, ...withoutLane } = a;
        sc.audios.push({
          ...withoutLane,
          id: newId,
          startMs: firstFreeAudioPlacement(
            sc.audios,
            at,
            Math.max(0, a.outMs - a.inMs),
          ).startMs,
        });
      }
    });
    if (!newId) return;
    select({ kind: snapshot.kind, id: newId });
    notify("已粘贴");
  }
  /** 波纹删除：删除片段后同轨后续片段左移闭合空隙（换算收敛在 clipOps）。 */
  function rippleDeleteClip(kind: "video" | "subtitle" | "audio", id: string) {
    const t = clipById(kind, id);
    if (!t || !scene) return;
    if (guardLocked(kind)) return;
    if (!window.confirm(clipConfirmText(t, true))) return;
    const sid = scene.id;
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === sid);
      if (!sc) return;
      if (t.kind === "video") sc.videos = rippleCloseClips(sc.videos, id);
      else if (t.kind === "subtitle")
        sc.subtitles = rippleCloseSubtitles(sc.subtitles, id);
      else sc.audios = rippleCloseAudios(sc.audios, id);
    });
    select({ kind: "scene", id: sid });
  }
  /** 复制属性（本期只有音频音量）：字幕 / 视频无可复制属性，静默忽略。 */
  function copyClipProps(kind: "video" | "subtitle" | "audio", id: string) {
    if (kind !== "audio" || !scene) return;
    const a = scene.audios.find((x) => x.id === id);
    if (!a) return;
    setPropClipboard({ volume: a.volume });
    notify("已复制音量");
  }
  /** 粘贴属性：把快照音量应用到目标音频，一次 edit()，toast「已应用音量」。 */
  function pasteClipProps(kind: "video" | "subtitle" | "audio", id: string) {
    if (kind !== "audio" || !scene || !propClipboard) return;
    const a = scene.audios.find((x) => x.id === id);
    if (!a) return;
    const volume = propClipboard.volume;
    if (Math.abs(a.volume - volume) < 1e-6) return;
    const sid = scene.id;
    edit((p) => {
      const target = p.scenes
        .find((x) => x.id === sid)
        ?.audios.find((x) => x.id === id);
      if (target) target.volume = volume;
    });
    select({ kind: "audio", id });
    notify("已应用音量");
  }
  /**
   * 撤销 / 重做后校验当前场景与选中：选中对象被回放掉时回落到所在场景，
   * 场景本身不存在时回落到项目入口，避免出现悬空选中。
   */
  function reconcileAfterHistory(restored: Project) {
    const sid = restored.scenes.some((s) => s.id === sceneId)
      ? sceneId
      : (restored.entry ?? restored.scenes[0]?.id ?? "");
    if (sid !== sceneId) setSceneId(sid);
    if (!selection) return;
    const alive =
      selection.kind === "scene"
        ? restored.scenes.some((s) => s.id === selection.id)
        : restored.scenes.some(
            (s) =>
              (selection.kind === "video" &&
                s.videos.some((v) => v.id === selection.id)) ||
              (selection.kind === "subtitle" &&
                s.subtitles.some((x) => x.id === selection.id)) ||
              (selection.kind === "audio" &&
                s.audios.some((x) => x.id === selection.id)) ||
              (selection.kind === "choice" &&
                s.choices.some((c) => c.id === selection.id)) ||
              (selection.kind === "branch" &&
                s.choices.some((c) =>
                  c.branches.some((b) => b.id === selection.id),
                )),
          );
    if (!alive) {
      setSelection({ kind: "scene", id: sid });
      setPreviewPlaying(false);
    }
  }
  /** Ctrl/Cmd+Z：回放上一帧快照。试玩状态独立于项目，不受撤销影响。 */
  function undoEdit() {
    const restored = history.undo();
    if (!restored) return;
    reconcileAfterHistory(restored);
    setDirty(true);
    setSaveError("");
  }
  /** Ctrl/Cmd+Y 与 Ctrl/Cmd+Shift+Z：重做被撤销的一帧。 */
  function redoEdit() {
    const restored = history.redo();
    if (!restored) return;
    reconcileAfterHistory(restored);
    setDirty(true);
    setSaveError("");
  }
  /** 快捷键命令分发：把按键映射到上面同一批命令，不存在第二份剪辑逻辑。 */
  function runTimelineCommand(command: TimelineCommand) {
    if (command === "crop-in") cropClip("start");
    else if (command === "crop-out") cropClip("end");
    else if (command === "split") splitClip();
    else if (command === "remove") removeSelectedClip();
    else if (command === "duplicate") duplicateSelectedClip();
    else if (command === "toggle-disabled") toggleSelectedDisabled();
    else if (command === "undo") undoEdit();
    else if (command === "redo") redoEdit();
    else if (command === "copy" || command === "cut") {
      // 复制 / 剪切只对选中的三类片段生效；场景 / 选择点等选中对象静默忽略。
      const sel = selection;
      if (
        sel &&
        (sel.kind === "video" || sel.kind === "subtitle" || sel.kind === "audio")
      ) {
        if (command === "copy") copyClip(sel.kind, sel.id);
        else cutClip(sel.kind, sel.id);
      }
    } else if (command === "paste") pasteClipboardClip();
    else if (command === "copy-props") {
      // 属性快捷键仅当选中音频时生效，否则静默忽略。
      if (selection?.kind === "audio") copyClipProps("audio", selection.id);
    } else if (command === "paste-props") {
      // 仅当选中音频且剪贴板已有属性时生效，否则静默忽略。
      if (selection?.kind === "audio" && propClipboard)
        pasteClipProps("audio", selection.id);
    } else if (command === "ripple-delete") {
      const sel = selection;
      if (
        sel &&
        (sel.kind === "video" || sel.kind === "subtitle" || sel.kind === "audio")
      )
        rippleDeleteClip(sel.kind, sel.id);
    }
  }
  // 时间轴剪辑快捷键在此一处接入；试玩模式下整体失效，试玩状态不受影响。
  useTimelineKeys({
    enabled: !playMode && Boolean(project),
    run: runTimelineCommand,
    togglePlay: () => {
      if (scene && previewMs >= duration(scene)) setPreviewMs(0);
      setPreviewPlaying((x) => !x);
    },
    onRangeIn: setRangeIn,
    onRangeOut: setRangeOut,
  });
  /** 设入点（I / 工具栏）：入点 = 当前播放头；不得越过已设出点，否则 toast 拒绝。 */
  function setRangeIn() {
    if (!scene) return;
    const t = previewMs;
    if (previewRange && t >= previewRange.outMs) {
      notify("出点需大于入点");
      return;
    }
    setPreviewRange({ inMs: t, outMs: previewRange?.outMs ?? duration(scene) });
    notify(`已设入点 ${time(t)}`);
  }
  /** 设出点（O / 工具栏）：出点 = 当前播放头；不得早于已设入点（默认 0）。 */
  function setRangeOut() {
    if (!scene) return;
    const t = previewMs;
    const inMs = previewRange?.inMs ?? 0;
    if (t <= inMs) {
      notify("出点需大于入点");
      return;
    }
    setPreviewRange({ inMs, outMs: t });
    notify(`已设出点 ${time(t)}`);
  }
  /** 清除区间：恢复全片播放。 */
  function clearRange() {
    setPreviewRange(null);
    notify("已清除试玩区间");
  }
  // ---- 预览画面直编（所见即所得）：点选 / 拖动平移 / 边缘裁剪，只做视频片段 ----
  // 守卫与提交全部复用时间轴同一套 clipOps 纯函数与阈值：平移 = moveClip +
  // videoOverlaps（重叠拒绝回弹 + toast），边裁 = trimHeadAbs / trimTailAbs
  // （前/后片段硬边界、素材边界、MIN_CLIP_MS）。拖动中临时暂停预览并显示
  // 时间气泡；松手**保持暂停**（不自动恢复，与刮擦的恢复语义不同），
  // 一次 edit() 提交 = 一步撤销。
  const PREVIEW_MOVE_THRESHOLD_PX = 4;
  /** 预览直编的拖动中状态：驱动提示浮层（模式文案 + 实时候选时刻）。 */
  const [previewDrag, setPreviewDrag] = useState<{
    mode: "move" | "in" | "out";
    label: string;
  } | null>(null);
  const previewDragRef = useRef<{
    id: string;
    mode: "move" | "in" | "out";
    pointerId: number;
    startX: number;
    moved: boolean;
    /** 按下瞬间的原始片段：位移一律从它出发计算，避免在演化值上叠加。 */
    orig: Video;
    /** 平移：按下瞬间指针相对片段起点的偏移（毫秒），保证抓取点不跳。 */
    grabOffsetMs: number;
    /** 按下瞬间的画面宽度 ↔ 场景总时长比例（拖动中冻结）。 */
    msPerPx: number;
    /** 裁剪硬边界：左缘不得越过前一片段终点，右缘不得越过后一片段起点。 */
    prevEnd: number;
    nextStart: number;
    maxOut: number;
    /** 当前候选（未提交）；平移只落 startMs，边裁含 in / out。 */
    candidate: { startMs: number; inMs: number; outMs: number };
  } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** 拖动开始前的共同准备：命中片段、换算比例、邻界硬边界。 */
  function beginPreviewDrag(
    e: ReactPointerEvent<HTMLElement>,
    ref: ClipRef,
    mode: "move" | "in" | "out",
  ): boolean {
    if (e.button !== 0) return false;
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || !scene) return false;
    const v = ref.clip;
    const len = Math.max(0, v.outMs - v.inMs);
    const end = ref.startMs + len;
    let prevEnd = 0;
    let nextStart = Number.POSITIVE_INFINITY;
    for (const other of scene.videos) {
      if (other.id === v.id) continue;
      const otherEnd = other.startMs + Math.max(0, other.outMs - other.inMs);
      if (otherEnd <= ref.startMs + 1) prevEnd = Math.max(prevEnd, otherEnd);
      if (other.startMs >= end - 1) nextStart = Math.min(nextStart, other.startMs);
    }
    // 与时间轴一致的拖动前暂停：记住播放状态；松手后不恢复（保持暂停）。
    wasPlayingRef.current = previewPlaying;
    setPreviewPlaying(false);
    previewDragRef.current = {
      id: v.id,
      mode,
      pointerId: e.pointerId,
      startX: e.clientX,
      moved: false,
      orig: v,
      grabOffsetMs: ((e.clientX - box.left) / box.width) * duration(scene) - ref.startMs,
      msPerPx: duration(scene) / box.width,
      prevEnd,
      nextStart,
      maxOut: visualOutLimit(
        project?.assets.find((a) => a.id === v.assetId),
        v.outMs,
      ),
      candidate: { startMs: ref.startMs, inMs: v.inMs, outMs: v.outMs },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    select({ kind: "video", id: v.id });
    return true;
  }
  function movePreviewDrag(e: ReactPointerEvent<HTMLElement>) {
    const t = previewDragRef.current;
    if (!t || e.pointerId !== t.pointerId) return;
    if (!t.moved) {
      if (Math.abs(e.clientX - t.startX) < PREVIEW_MOVE_THRESHOLD_PX) return;
      t.moved = true;
      setPreviewDrag({ mode: t.mode, label: "" });
    }
    if (t.mode === "move") {
      // 平移：指针在画面上的位置按「画面宽 ↔ 场景总时长」换算，减去抓取偏移。
      const box = stageRef.current?.getBoundingClientRect();
      if (!box || box.width <= 0 || !scene) return;
      const pointerMs = ((e.clientX - box.left) / box.width) * duration(scene);
      const raw = Math.max(0, Math.round(pointerMs - t.grabOffsetMs));
      t.candidate = { startMs: raw, inMs: t.orig.inMs, outMs: t.orig.outMs };
      setPreviewDrag({ mode: "move", label: time(raw) });
      return;
    }
    // 边裁：从原始片段出发的位移交给我们已有的纯函数收口（clamp 天然守卫）。
    const delta = (e.clientX - t.startX) * t.msPerPx;
    if (t.mode === "in") {
      const head = trimHeadAbs(t.orig, delta, t.prevEnd);
      t.candidate = { ...head, outMs: t.orig.outMs };
      setPreviewDrag({ mode: "in", label: time(head.inMs) });
    } else {
      const endMs = t.orig.startMs + (t.orig.outMs - t.orig.inMs) + delta;
      const tail = trimTailAbs(t.orig, endMs, t.maxOut, t.nextStart);
      t.candidate = {
        startMs: t.orig.startMs,
        inMs: t.orig.inMs,
        outMs: tail.outMs,
      };
      setPreviewDrag({ mode: "out", label: time(tail.outMs) });
    }
    e.preventDefault();
  }
  function endPreviewDrag(e?: ReactPointerEvent<HTMLElement>) {
    const t = previewDragRef.current;
    if (!t) return;
    previewDragRef.current = null;
    setPreviewDrag(null);
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    // 松手保持暂停：抹掉记录，后续刮擦不会把拖动前的播放状态带回来。
    wasPlayingRef.current = false;
    if (!t.moved) return; // 未越过阈值：只是点选，零数据变更
    const { startMs, inMs, outMs } = t.candidate;
    if (
      startMs === t.orig.startMs &&
      inMs === t.orig.inMs &&
      outMs === t.orig.outMs
    )
      return;
    // 自由摆放「禁止重叠」：平移落点与任何其他片段相交即回弹（不提交），toast 说明。
    if (
      t.mode === "move" &&
      videoOverlaps(scene?.videos ?? [], t.id, startMs)
    ) {
      notify("片段不能重叠，请移动到空白位置。");
      return;
    }
    edit((proj) => {
      const target = proj.scenes
        .find((x) => x.id === sceneId)
        ?.videos.find((x) => x.id === t.id);
      if (!target) return;
      Object.assign(target, moveClip(target, startMs));
      target.inMs = inMs;
      target.outMs = outMs;
    });
  }
  /** 预览画面键盘微调：←/→ 平移选中片段（Shift ±1000ms），重叠拒绝不改数据。 */
  function nudgeSelectedClip(e: ReactKeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (!selection || selection.kind !== "video" || !scene) return;
    const clip = scene.videos.find((v) => v.id === selection.id);
    if (!clip) return;
    e.preventDefault();
    const step = (e.shiftKey ? 1000 : 33) * (e.key === "ArrowLeft" ? -1 : 1);
    const target = moveClip(clip, clip.startMs + step);
    if (target.startMs === clip.startMs) return;
    if (videoOverlaps(scene.videos, clip.id, target.startMs)) {
      notify("片段不能重叠，请移动到空白位置。");
      return;
    }
    edit((proj) => {
      const v = proj.scenes
        .find((x) => x.id === sceneId)
        ?.videos.find((x) => x.id === clip.id);
      if (v) Object.assign(v, moveClip(v, target.startMs));
    });
  }
  /** 当前播放头命中的视频片段：驱动预览画面左右裁剪热区的显隐。 */
  const stageHit = scene ? clipCovering(scene.videos, previewMs) : undefined;
  /** 演示项目打开即复原：丢弃内存中的任何编辑，列表与打开对象都用内置原稿。 */
  function openDemo() {
    const p = demoProject();
    setProjects((prev) => [p, ...prev.filter((x) => x.id !== "prj_inn_demo")]);
    open(p);
  }
  function open(p: Project) {
    // 打开 / 新建 / 重置项目时清空撤销历史，历史不跨项目回放。
    history.reset(structuredClone(p));
    goScene(p.entry ?? p.scenes[0]?.id ?? "");
    setWorkspace("timeline");
    setDirty(persistenceFailures.current.has(p.id));
    setSaveError(persistenceFailures.current.get(p.id) ?? "");
    setIssuesOpen(false);
    setRun(null);
    setRunProject(null);
    // 区间随项目切换清空：它是调试视图状态，不跨项目延续。
    setPreviewRange(null);
    setPlayMode(false);
    // 剪贴板是 App 级会话状态：项目切换一律清空，不跨项目粘贴。
    setClipboard(null);
    setPropClipboard(null);
    try {
      sessionStorage.setItem("storycut.active", p.id);
    } catch {
      /* optional */
    }
  }
  function save(silent = false): Project | null {
    if (!project) return null;
    const next = {
      ...withGraphLayout(project),
      revision: project.revision + (dirty ? 1 : 0),
      savedAt: new Date().toISOString(),
    };
    const all = [next, ...projects.filter((p) => p.id !== next.id)];
    setProjects(all);
    try {
      persistProjects(all);
      persistenceFailures.current.delete(next.id);
      // 保存只更新 revision / savedAt 等元数据，不进入撤销历史。
      history.replace(next);
      setDirty(false);
      setSaveError("");
      setStorageError("");
      if (!silent) notify("项目已保存到当前浏览器");
      return next;
    } catch (e) {
      const message = `保存失败：${e instanceof Error ? e.message : "本地存储不可用"}`;
      persistenceFailures.current.set(next.id, message);
      setSaveError(message);
      setStorageError(
        `${message}。编辑仍保留在当前会话，刷新前请下载 JSON 备份。`,
      );
      setDirty(true);
      notify("保存失败，编辑仍保留在内存。可以下载原型 JSON 备份。");
      return null;
    }
  }
  function home() {
    if (dirty) save(true);
    history.reset(null);
    setPreviewPlaying(false);
    setPlayMode(false);
    // 返回首页一律落在项目首页视图，不滞留在模板中心。
    setHomeView("home");
    try {
      sessionStorage.removeItem("storycut.active");
    } catch {
      /* optional */
    }
  }
  function create() {
    if (!name.trim()) {
      setNameError("请输入项目名称");
      return;
    }
    const p = newProject(name.trim());
    const all = [p, ...projects];
    setProjects(all);
    try {
      persistProjects(all);
      setStorageError("");
    } catch (e) {
      persistenceFailures.current.set(p.id, "保存失败：新项目仅保留在当前会话");
      setStorageError(
        `新项目尚未保存：${e instanceof Error ? e.message : "本地存储不可用"}`,
      );
    }
    open(p);
    setModal(null);
    notify("项目已创建，先新增场景，再从素材库导入素材。");
  }
  /** 关闭新建弹窗：取消 / Esc / 遮罩一律同时清掉磁贴落地意图，不创建不落地。 */
  function closeCreateModal() {
    setModal(null);
    setCreateLanding(null);
  }
  /**
   * 功能磁贴入口：有项目时弹「打开最近项目 / 新建」选择弹窗；空项目列表
   * （首页空态）没有可打开的对象，直接走既有新建弹窗。最近项目按当前排序
   * 取第一项（与列表展示同一排序口径，含内置演示）。
   */
  function beginTileEntry(
    type: "graph" | "ai" | "play" | "home",
    label: string,
  ) {
    if (!projects.length) {
      setName("");
      setNameError("");
      setCreateLanding(type);
      setModal("create");
      return;
    }
    const recent =
      homeSort === "name"
        ? [...projects].sort((a, b) => a.name.localeCompare(b.name, "zh"))[0]
        : projects[0];
    setTileEntry({ type, label, recent });
  }
  /** 选择弹窗主按钮：打开最近项目并按磁贴意图落对应工作区（复用 createLanding
   * 消费链路——它保证晚于 open() 的工作区重置）。演示走 openDemo（打开即复原）。 */
  function openRecentForTile() {
    if (!tileEntry) return;
    const { type, recent } = tileEntry;
    setTileEntry(null);
    setCreateLanding(type);
    if (recent.id === "prj_inn_demo") openDemo();
    else open(recent);
  }
  /**
   * 落地意图消费：在「项目已进入编辑器」的首个渲染帧后执行，确保晚于 open()
   * 里的 workspace / playMode 重置，也不与编辑器挂载动画抢首帧。时间轴是默认
   * 落地无需处理；剧情分支切剧情图；AI 编排切到 AI 工作区；试玩调试不改默认
   * 落地——空项目（无场景）startRun 无法直接运行，原地提示先补素材与场景；
   * 功能磁贴的「打开最近项目」落到非空项目时直接可用，无需提示。
   */
  useEffect(() => {
    if (!createLanding || !project) return;
    if (createLanding === "graph") setWorkspace("graph");
    else if (createLanding === "ai") setWorkspace("ai");
    else if (createLanding === "home") setWorkspace("home");
    else if (createLanding === "play" && !project.scenes.length)
      notify("先添加素材与场景，再试玩调试。");
    setCreateLanding(null);
  }, [createLanding, project]);
  /**
   * 首页项目列表的统一写入口：副本 / 删除 / 使用模板都走「写列表 → 持久化 →
   * 失败登记」这一条路径，复用与 save() 相同的错误反馈，不另起分支。
   */
  function commitProjects(all: Project[], failId: string, failMsg: string) {
    setProjects(all);
    try {
      persistProjects(all);
      persistenceFailures.current.delete(failId);
      setStorageError("");
      return true;
    } catch (e) {
      persistenceFailures.current.set(failId, failMsg);
      setStorageError(
        `${failMsg}：${e instanceof Error ? e.message : "本地存储不可用"}`,
      );
      notify("保存失败，改动仍保留在当前会话。");
      return false;
    }
  }
  /** 卡片操作：打开重命名弹窗，输入框预填当前名，校验沿用新建弹窗的规则。 */
  function beginRename(p: Project) {
    setRenameTarget(p);
    setName(p.name);
    setNameError("");
    setRenameDesc(p.desc ?? "");
    setModal("rename");
  }
  function confirmProjectRename() {
    if (!renameTarget) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError("请输入项目名称");
      return;
    }
    const desc = renameDesc.trim();
    const all = projects.map((p) =>
      p.id === renameTarget.id
        ? { ...p, name: trimmed, desc: desc || undefined }
        : p,
    );
    commitProjects(all, renameTarget.id, "重命名未保存：仅保留在当前会话");
    // 从编辑器内重命名时同步打开中的项目，顶栏名称即时更新。
    if (project && project.id === renameTarget.id)
      history.replace({ ...project, name: trimmed, desc: desc || undefined });
    setModal(null);
    setRenameTarget(null);
    notify("项目已重命名");
  }
  /** 统计当前项目可打包的媒体体积，供导出弹窗展示与体积预警。 */
  async function prepareBackupEstimate(p: Project) {
    setBackupBytes(null);
    const stored = await listStoredMedia();
    const ids = new Set(p.assets.map((a) => a.id));
    const bytes = stored
      .filter((m) => ids.has(m.assetId))
      .reduce((n, m) => n + m.blob.size, 0);
    setBackupBytes(bytes);
  }

  /** 单页可玩 HTML：嵌入工程和已导入的媒体。 */
  async function downloadPlayable(p: Project) {
    setPacking(true);
    try {
      const backup = await buildBackup(p, true);
      const html = buildPlayableHtml(backup.project, backup.media);
      const url = URL.createObjectURL(
        new Blob([html], { type: "text/html" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `${p.name}-可玩页面.html`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      setDownloaded(true);
    } finally {
      setPacking(false);
    }
  }

  async function downloadBackup(p: Project) {
    setPacking(true);
    try {
      const backup = await buildBackup(p, backupMedia);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `${p.name}-完整备份.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      setDownloaded(true);
    } finally {
      setPacking(false);
    }
  }

  /**
   * 导入完整备份：媒体写回 IndexedDB 后，以新项目 id 落入项目列表。
   * 素材 id 一并重映射，避免覆盖本机其他项目里同 id 的媒体本体。
   */
  async function importBackupFile(file: File) {
    let data: {
      format?: string;
      project?: Project;
      media?: Record<string, string>;
    };
    try {
      data = JSON.parse(await file.text());
    } catch {
      notify("导入失败：文件不是有效的 JSON。");
      return;
    }
    const p = data?.project;
    if (
      data?.format !== "storycut-backup/1" ||
      !p ||
      typeof p.name !== "string" ||
      !Array.isArray(p.scenes) ||
      !Array.isArray(p.assets)
    ) {
      notify("导入失败：不是有效的 StoryCut 完整备份。");
      return;
    }
    const idMap = new Map<string, string>();
    const assets = p.assets.map((a) => {
      const fresh = uid("ast");
      idMap.set(a.id, fresh);
      return { ...a, id: fresh };
    });
    const scenes = structuredClone(p.scenes).map((s) => ({
      ...s,
      videos: s.videos.map((v) => ({
        ...v,
        assetId: idMap.get(v.assetId) ?? v.assetId,
      })),
      audios: s.audios.map((a) => ({
        ...a,
        assetId: idMap.get(a.assetId) ?? a.assetId,
      })),
    }));
    let mediaMiss = 0;
    for (const [oldId, dataUrl] of Object.entries(data.media ?? {})) {
      const fresh = idMap.get(oldId);
      if (!fresh || !dataUrl.startsWith("data:")) continue;
      try {
        const blob = await (await fetch(dataUrl)).blob();
        if (!(await putMedia(fresh, blob))) mediaMiss += 1;
      } catch {
        mediaMiss += 1;
      }
    }
    const restored: Project = {
      ...p,
      id: uid("prj"),
      name: `${p.name} · 导入`,
      revision: 0,
      savedAt: new Date().toISOString(),
      assets,
      scenes,
    };
    // 旧备份可能没有视频 startMs：入列前按顺序拼接语义迁移到自由摆放。
    normalizeProject(restored);
    const all = [restored, ...projects];
    commitProjects(all, restored.id, "导入未保存：仅保留在当前会话");
    notify(
      mediaMiss > 0
        ? `导入完成，但 ${mediaMiss} 个媒体未能恢复（可能超出本地存储配额）。`
        : `导入完成：「${restored.name}」`,
    );
  }
  /** 创建副本：深拷贝并换新项目 id；内部场景 / 片段 / 变量 id 保持不变。 */
  function duplicateProject(p: Project) {
    const copy: Project = {
      ...structuredClone(p),
      id: uid("prj"),
      name: `${p.name} · 副本`,
      revision: 0,
      savedAt: new Date().toISOString(),
    };
    const all = [copy, ...projects];
    if (commitProjects(all, copy.id, "副本未保存：仅保留在当前会话"))
      notify("已创建副本");
  }
  /** 删除项目：清列表、清失败记录、清活动会话；内置演示项目没有此操作。 */
  function removeProject(p: Project) {
    if (!window.confirm(`确定删除项目「${p.name}」吗？此操作不可恢复。`))
      return;
    commitProjects(
      projects.filter((x) => x.id !== p.id),
      p.id,
      "删除未保存：仅保留在当前会话",
    );
    persistenceFailures.current.delete(p.id);
    try {
      if (sessionStorage.getItem("storycut.active") === p.id)
        sessionStorage.removeItem("storycut.active");
    } catch {
      /* optional */
    }
    notify("已删除");
  }
  /** 存为模板：深拷贝为独立文档，id 用 tpl 前缀，同名模板允许并存。 */
  function saveAsTemplate(p: Project) {
    const tpl: Project = {
      ...structuredClone(p),
      id: uid("tpl"),
      savedAt: new Date().toISOString(),
    };
    const next = [tpl, ...templates];
    setTemplates(next);
    notify(
      persistTemplates(next) ? "已存为模板" : "模板保存失败：本地存储不可用",
    );
  }
  /** 使用模板：深拷贝为新项目并直接进入编辑器；模板本身不被消耗。 */
  function useTemplate(t: Project) {
    const p: Project = {
      ...structuredClone(t),
      id: uid("prj"),
      name: `${t.name} · 新项目`,
      revision: 0,
      savedAt: new Date().toISOString(),
    };
    const all = [p, ...projects];
    commitProjects(all, p.id, "模板创建的项目未保存：仅保留在当前会话");
    open(p);
    notify("已从模板创建项目");
  }
  function removeTemplate(t: Project) {
    if (!window.confirm(`确定删除模板「${t.name}」吗？此操作不可恢复。`)) return;
    const next = templates.filter((x) => x.id !== t.id);
    setTemplates(next);
    notify(
      persistTemplates(next) ? "已删除模板" : "模板保存失败：本地存储不可用",
    );
  }
  function addScene() {
    if (!project) return;
    const s = blankScene(project.scenes.length + 1);
    edit((p) => {
      p.scenes.push(s);
      if (!p.entry) p.entry = s.id;
    });
    goScene(s.id);
  }
  function addAsset(a: Asset) {
    if (!scene) {
      notify("请先新增一个场景，再添加素材。");
      return;
    }
    if (a.type === "audio" && scene.audios.length >= AUDIO_MAX_PER_SCENE) {
      notify("每个场景最多 8 条音频片段。");
      return;
    }
    const visual = a.type === "video" || a.type === "image";
    const id = uid(visual ? "vcl" : "acl");
    const span = a.type === "image" ? STILL_DEFAULT_MS : a.durationMs;
    edit((p) => {
      const s = p.scenes.find((s) => s.id === sceneId)!;
      if (visual) {
        // 自由摆放：新片段追加到当前场景所有片段之后（第一个空隙/末尾）。
        // 图片没有容器时长，按默认 5 秒停在画面上，之后可在属性里改。
        s.videos.push({
          id,
          assetId: a.id,
          startMs: firstFreeStart(s.videos, null, duration(s), span),
          inMs: 0,
          outMs: span,
        });
        if (s.videos.length === 1 && a.art) s.art = a.art;
      } else {
        // 泳道版式：跨泳道找最早空位（首次添加落 A1 起点 0）；不写 lane，
        // 保持自动推导——后续片段增删时仍能自适应腾挪。
        s.audios.push({
          id,
          assetId: a.id,
          startMs: firstFreeAudioPlacement(
            s.audios,
            0,
            Math.min(a.durationMs, duration(s) || a.durationMs),
          ).startMs,
          inMs: 0,
          outMs: Math.min(a.durationMs, duration(s) || a.durationMs),
          volume: 0.25,
        });
      }
    });
    select({ kind: visual ? "video" : "audio", id });
    notify(`已添加「${a.name}」至 ${scene.name}`);
  }
  /** 一句话交给已配置的出图 / 出视频接口，结果作为片段落到当前场景。 */
  async function generateVisual(kind: "image" | "video") {
    if (!scene) {
      notify("先选中一个场景，再让这句话落到画面上。");
      return;
    }
    const sentence = visualPrompt.trim();
    if (!sentence) {
      notify("先写一句要出现的画面。");
      return;
    }
    const settings = loadAiSettings();
    if (!visualApiReady(settings)) {
      notify("先在 AI 编排里填好接口地址并保存。画面和视频由你接的模型生成。");
      return;
    }
    visualAbortRef.current?.abort("cancel");
    const controller = new AbortController();
    visualAbortRef.current = controller;
    const sceneTarget = scene.id;
    setVisualBusy(kind === "image" ? "正在生成画面…" : "正在生成视频…");
    try {
      const file = await createVisualFile(sentence, kind, settings, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const { imported, failures } = await importMediaFiles([file]);
      if (!imported.length) {
        throw new Error(failures[0]?.reason || "生成结果无法读取");
      }
      const item = imported[0];
      const stored = await putMedia(item.asset.id, item.file);
      const clipId = uid("vcl");
      const span =
        item.asset.type === "image" ? STILL_DEFAULT_MS : item.asset.durationMs;
      const ok = commitAssets((p) => {
        p.assets.push(item.asset);
        const target = p.scenes.find((itemScene) => itemScene.id === sceneTarget);
        if (!target) return;
        target.videos.push({
          id: clipId,
          assetId: item.asset.id,
          startMs: firstFreeStart(target.videos, null, duration(target), span),
          inMs: 0,
          outMs: span,
        });
      }, stored
        ? `已把「${item.asset.name}」放到当前场景，可以撤销`
        : "已放到当前场景，但这次没能写入本地库，刷新后需要重新生成");
      if (ok) select({ kind: "video", id: clipId });
    } catch (reason) {
      if (controller.signal.aborted && controller.signal.reason === "cancel") {
        notify("已取消生成。");
      } else {
        notify(explainRequestError(reason, "生成失败"));
      }
    } finally {
      if (visualAbortRef.current === controller) visualAbortRef.current = null;
      setVisualBusy("");
    }
  }
  /**
   * 素材库的导入 / 改名 / 删除是离散操作，改完立即写入 localStorage，
   * 刷新后元数据仍在；写入失败（如配额超限）给出明确提示，不静默丢数据。
   */
  function commitAssets(fn: (p: Project) => void, note: string): boolean {
    if (!project) return false;
    const draft = structuredClone(project);
    fn(draft);
    const next: Project = {
      ...draft,
      revision: draft.revision + 1,
      savedAt: new Date().toISOString(),
    };
    const all = [next, ...projects.filter((p) => p.id !== next.id)];
    setProjects(all);
    // 素材导入 / 改名 / 删除同样是用户可见变更：一次调用记一条历史。
    history.commit(project, next);
    try {
      persistProjects(all);
      persistenceFailures.current.delete(next.id);
      setDirty(false);
      setSaveError("");
      setStorageError("");
      notify(note);
      return true;
    } catch (e) {
      const message = `保存失败：${e instanceof Error ? e.message : "本地存储不可用"}`;
      persistenceFailures.current.set(next.id, message);
      setDirty(true);
      setSaveError(message);
      setStorageError(
        `${message}。素材改动仍保留在当前会话，刷新前请下载 JSON 备份。`,
      );
      notify("保存失败，素材改动仍保留在当前会话。");
      return false;
    }
  }
  async function importFiles(files: File[]) {
    if (!project || !files.length) return;
    setAssetError("");
    setImporting(true);
    try {
      const { imported, failures } = await importMediaFiles(files);
      // 文件本体写入 IndexedDB 后才算导入完成，刷新 / 重开项目仍可真实播放。
      const stored = await Promise.all(
        imported.map((item) => putMedia(item.asset.id, item.file)),
      );
      const unpersisted = stored.filter((ok) => !ok).length;
      const records = imported.map((item) => item.asset);
      const parts: string[] = [];
      if (records.length) parts.push(`已导入 ${records.length} 个素材`);
      if (unpersisted)
        parts.push(`${unpersisted} 个未能写入本地库，刷新后需重新导入`);
      if (failures.length) {
        const detail = failures
          .slice(0, 3)
          .map((f) => `${f.name}（${f.reason}）`)
          .join("、");
        parts.push(
          `跳过 ${failures.length} 个文件：${detail}${failures.length > 3 ? " 等" : ""}`,
        );
      }
      if (!parts.length) parts.push("没有选择文件");
      const message = parts.join("；");
      setAssetError(failures.length || unpersisted ? message : "");
      if (records.length)
        commitAssets((p) => {
          p.assets.push(...records);
        }, message);
      else notify(message);
    } finally {
      setImporting(false);
    }
  }
  /**
   * 场景列表的导入提示：沿用素材库导入的文案结构（已导入 / 未能写入 / 跳过）。
   * 两处流程共用，避免出现第二份拼接逻辑。
   */
  function importSummary(
    imported: number,
    unpersisted: number,
    failures: { name: string; reason: string }[],
    subject: string,
  ) {
    const parts: string[] = [];
    if (imported) parts.push(subject);
    if (unpersisted)
      parts.push(`${unpersisted} 个未能写入本地库，刷新后需重新导入`);
    if (failures.length) {
      const detail = failures
        .slice(0, 3)
        .map((f) => `${f.name}（${f.reason}）`)
        .join("、");
      parts.push(
        `跳过 ${failures.length} 个文件：${detail}${failures.length > 3 ? " 等" : ""}`,
      );
    }
    if (!parts.length) parts.push("没有选择文件");
    return parts.join("；");
  }
  /**
   * 场景列表的统一导入：一次可选任意视频 + 音频混合文件，探测后按素材类型自动
   * 分流——视频逐个新建场景（文件名去扩展名为场景名，素材登记、片段入轨），音频
   * 进当前场景（片段的 startMs / inMs / outMs 换算与 volume 默认值照抄 addAsset，
   * 与素材库点击添加产出的片段结构完全一致）。素材记录复用素材库导入的同一构造
   * 代码（importMediaFiles），整批包进一次 commitAssets，一次导入恰好一条撤销记录。
   */
  async function importSceneMedia(files: File[]) {
    if (!project || !files.length) return;
    setImporting(true);
    try {
      const { imported, failures } = await importMediaFiles(files);
      const videos = imported.filter((item) => item.asset.type === "video");
      const pictures = imported.filter((item) => item.asset.type === "image");
      const targetName =
        project.scenes.find((s) => s.id === sceneId)?.name ?? "";
      // 音频守卫与 addAsset 同口径，混合入口下在分流时校验：无当前场景或当前
      // 场景音频已达上限时，音频不入轨也不登记素材（文件不写入本地库，避免留下
      // 无主二进制），同批视频照常导入，不整批失败。
      let audios = imported.filter((item) => item.asset.type === "audio");
      let audioNote = "";
      const targetScene = project.scenes.find((s) => s.id === sceneId);
      if (audios.length) {
        if (!targetScene) {
          audioNote = "音频未导入：请先新增一个场景，再添加素材。";
          audios = [];
        } else if (
          targetScene.audios.length + audios.length >
          AUDIO_MAX_PER_SCENE
        ) {
          // 上限守卫整批拒绝（与素材库单条口径一致）：只放得下部分时也全拦，
          // 避免「一批导入落一半」造成误解；同批视频照常导入。
          audioNote = `音频未导入：每个场景最多 8 条音频片段。`;
          audios = [];
        }
      }
      const kept = [...videos, ...pictures, ...audios];
      const stored = await Promise.all(
        kept.map((item) => putMedia(item.asset.id, item.file)),
      );
      const videoRecords = videos.map((item) => item.asset);
      const pictureRecords = pictures.map((item) => item.asset);
      const audioRecords = audios.map((item) => item.asset);
      const visualRecords = [...videoRecords, ...pictureRecords];
      const records = [...visualRecords, ...audioRecords];
      const visualNote = [
        videoRecords.length ? `${videoRecords.length} 个视频` : "",
        pictureRecords.length ? `${pictureRecords.length} 张图片` : "",
      ]
        .filter(Boolean)
        .join("、");
      const subject =
        visualRecords.length && audioRecords.length
          ? `已导入 ${visualNote}（各建一个场景）、${audioRecords.length} 段音频`
          : visualRecords.length
            ? pictureRecords.length && !videoRecords.length
              ? `已导入 ${pictureRecords.length} 张图片并新建 ${pictureRecords.length} 个场景`
              : videoRecords.length && !pictureRecords.length
                ? `已导入 ${videoRecords.length} 个视频并新建 ${videoRecords.length} 个场景`
                : `已导入 ${visualNote}并新建 ${visualRecords.length} 个场景`
            : `已导入 ${audioRecords.length} 个音频至 ${targetName}`;
      const summary = importSummary(
        records.length,
        stored.filter((ok) => !ok).length,
        failures,
        subject,
      );
      // 探测全部失败时 importSummary 回退为「没有选择文件」；音频被守卫拦截属于
      // 已选择但未导入，此时以守卫说明为准。
      const message =
        records.length || failures.length
          ? [summary, audioNote].filter(Boolean).join("；")
          : (audioNote || summary);
      if (!records.length) {
        notify(message);
        return;
      }
      // 场景对象连同 id 先生成，提交后据此选中新批次第一个场景。
      const created = visualRecords.map((asset, index) => {
        const scene = blankScene(project.scenes.length + index + 1);
        scene.name = sceneNameFromFile(asset.name);
        return { scene, asset };
      });
      commitAssets((p) => {
        p.assets.push(...records);
        for (const { scene, asset } of created) {
          scene.videos.push({
            id: uid("vcl"),
            assetId: asset.id,
            startMs: 0,
            inMs: 0,
            outMs: asset.type === "image" ? STILL_DEFAULT_MS : asset.durationMs,
          });
          // 与 addAsset 一致：首个视频采纳素材插画；导入素材没有插画时保留占位。
          if (scene.videos.length === 1 && asset.art) scene.art = asset.art;
          p.scenes.push(scene);
          // 原本无场景时，入口规则沿用 addScene 的现有行为。
          if (!p.entry) p.entry = scene.id;
        }
        const s = p.scenes.find((x) => x.id === sceneId);
        if (!s) return;
        for (const a of audioRecords) {
          // 逐条跨泳道找最早空位（前一条入轨后占位变化，后一条据此腾挪），
          // 换算与默认音量照抄 addAsset，与素材库点击添加产出的片段结构一致。
          const outMs = Math.min(a.durationMs, duration(s) || a.durationMs);
          s.audios.push({
            id: uid("acl"),
            assetId: a.id,
            startMs: firstFreeAudioPlacement(s.audios, 0, outMs).startMs,
            inMs: 0,
            outMs,
            volume: 0.25,
          });
        }
      }, message);
      // 纯音频批次不新建场景：保持当前选中不变（与原音频入口行为一致）。
      if (created.length) goScene(created[0].scene.id);
    } finally {
      setImporting(false);
    }
  }
  function requestRemove(a: Asset) {
    if (!project) return;
    const refs = assetReferences(project, a.id);
    if (refs.length) {
      setAssetError(referenceWarning(a, refs));
      return;
    }
    setAssetError("");
    setRemoving(a);
  }
  function confirmRemove() {
    if (!removing || !project) return;
    const target = removing;
    const refs = assetReferences(project, target.id);
    setRemoving(null);
    if (refs.length) {
      setAssetError(referenceWarning(target, refs));
      return;
    }
    setAssetError("");
    const saved = commitAssets((p) => {
      p.assets = p.assets.filter((a) => a.id !== target.id);
    }, `已删除素材「${target.name}」。`);
    // 记录删除成功后再清掉 IndexedDB 里的文件本体，避免留下无主二进制。
    if (saved) void dropMedia(target.id);
  }
  function startRename(a: Asset) {
    setAssetError("");
    setRenamingId(a.id);
    setRenameDraft(a.name);
  }
  function confirmRename(a: Asset) {
    const name = renameDraft.trim();
    if (!name) {
      setAssetError("素材名称不能为空，原名称未修改。");
      return;
    }
    setRenamingId(null);
    setAssetError("");
    if (name === a.name) return;
    commitAssets((p) => {
      p.assets.find((x) => x.id === a.id)!.name = name;
    }, `已重命名为「${name}」。`);
  }
  function addChoice() {
    if (!scene || !duration(scene)) {
      notify("先向场景添加视频，再添加选择点。");
      return;
    }
    if (previewMs >= duration(scene)) {
      notify("选择点必须在场景结束前，请向前定位。");
      return;
    }
    if (scene.choices.some((c) => c.atMs === previewMs)) {
      notify("当前时刻已有选择点，请调整时间后添加。");
      return;
    }
    const id = uid("cho");
    edit((p) =>
      p.scenes
        .find((s) => s.id === sceneId)!
        .choices.push({
          id,
          atMs: previewMs,
          prompt: "接下来怎么做？",
          branches: ["选项 A", "选项 B"].map((text) => ({
            id: uid("bra"),
            text,
            target: null,
            condition: null,
            actions: [],
          })),
        }),
    );
    select({ kind: "choice", id });
  }
  function addSubtitle() {
    if (!scene || !duration(scene)) {
      notify("先添加视频素材，再添加字幕。");
      return;
    }
    const d = duration(scene);
    const start = previewMs,
      end = Math.min(d, start + 1000);
    if (
      end <= start ||
      scene.subtitles.some((x) => start < x.endMs && end > x.startMs)
    ) {
      notify("当前位置没有可用的字幕区间，请移动到不重叠的位置。");
      return;
    }
    const id = uid("sub");
    edit((p) =>
      p.scenes
        .find((s) => s.id === sceneId)!
        .subtitles.push({ id, text: "新的字幕", startMs: start, endMs: end }),
    );
    select({ kind: "subtitle", id });
  }
  function locate(i: Issue) {
    if (i.sceneId) {
      goScene(i.sceneId);
      if (i.selection) {
        setSelection(i.selection);
        const s = project!.scenes.find((s) => s.id === i.sceneId)!;
        const c = s.choices.find(
          (c) =>
            c.id === i.selection!.id ||
            c.branches.some((b) => b.id === i.selection!.id),
        );
        setPreviewMs(c?.atMs ?? 0);
      }
    } else if (i.code.startsWith("HOME_")) setWorkspace("home");
    else setModal("variables");
    // 首页诊断定位到「首页」工作区；其余诊断仍回到时间轴。
    if (!i.code.startsWith("HOME_")) setWorkspace("timeline");
  }
  function startPlay() {
    if (!project) return;
    // 入口缺失（无场景 / 入口悬空）不在此拦截：startRun 会返回结构化 error
    // 运行态，由 PLAYBACK ERROR 浮层呈现引导文案；其余阻断仍先定位修复再试玩。
    const fatal = blocks.filter((b) => b.code !== "ENTRY_MISSING");
    if (fatal.length) {
      setIssuesOpen(true);
      notify(`有 ${fatal.length} 个阻断问题，请定位修复后试玩。`);
      return;
    }
    setPreviewPlaying(false);
    const snapshot = structuredClone(project);
    setRunProject(snapshot);
    setModal(null);
    // 影游首页：配置了 home 且未勾选「跳过首页」时，试玩直接进入首页本体
    // （标题 / 菜单）；「开始游戏」菜单项触发前导链（logo → 警告 → 入口场景）。
    if (snapshot.home && !skipHome) {
      setHomeValues(
        Object.fromEntries(snapshot.variables.map((v) => [v.id, v.initial])),
      );
      setHomeEvents([]);
      setHomeStage("home");
      setPlayMode(true);
      return;
    }
    setRun(startRun(snapshot));
    setPlayMode(true);
  }
  function restoreOlderSnapshot() {
    if (!project) return;
    const prev = olderSnapshot(project.id, project.revision, project.savedAt);
    if (!prev) {
      notify("没有更早的自动备份。");
      return;
    }
    const when = prev.savedAt ? new Date(prev.savedAt).toLocaleString() : "更早";
    if (
      !window.confirm(
        `恢复到 ${when} 的自动备份「${prev.name}」？当前内容可以用撤销回到这一步之前。`,
      )
    )
      return;
    history.commit(project, normalizeProject(structuredClone(prev)));
    setDirty(true);
    notify("已恢复自动备份，记得再保存一次。");
  }
  /** 首页事件（「首页:点击××」）：仅首页 / 前导阶段，进场景后不再追加。 */
  function logHomeClick(detail: string) {
    setHomeEvents((es) => [
      ...es,
      {
        seq: (es.at(-1)?.seq ?? 0) + 1,
        timeMs: 0,
        sceneId: "home",
        type: "首页:点击",
        detail,
      },
    ]);
  }
  /** 「开始游戏」：startRun 后用首页动作后的变量画布覆盖运行初值。 */
  function beginGameFromHome() {
    if (!runProject) return;
    const r = startRun(runProject);
    setRun({ ...r, values: { ...r.values, ...homeValues } });
    setHomeStage(null);
  }
  /** start 菜单项的前导链：配置了 logo 先看 logo，其次警告页，直接开始游戏。 */
  function beginIntroChain() {
    const home = runProject?.home;
    if (home?.logoText) setHomeStage("logo");
    else if (home?.warning) setHomeStage("warning");
    else beginGameFromHome();
  }
  /**
   * 前导页继续：logo → 视配置进警告页；警告页继续 / 跳过 → 进游戏。任一途径
   * 都写入「看过前导」标记（storycut.prototype.intro-seen.<projectId>，跨会话
   * 持久）——之后警告页出现「跳过」。
   */
  function continueIntro(kind: "logo" | "warning-continue" | "warning-skip") {
    // 「看过前导」标记只在玩家抵达过警告页后写入（logo 继续不算）——
    // 首次进入警告页不可跳，之后可跳。
    if (runProject && kind !== "logo") {
      try {
        localStorage.setItem(
          `storycut.prototype.intro-seen.${runProject.id}`,
          "1",
        );
      } catch {
        /* 本地标记可选，失败不影响流程 */
      }
    }
    if (kind === "logo") {
      const home = runProject?.home;
      if (home?.warning) setHomeStage("warning");
      else beginGameFromHome();
    } else beginGameFromHome();
  }
  /** 首页热区点击：先执行动作（变量画布），再按类型分流。gallery 为二期占位，
   * 渲染层已过滤，不会到达这里；continue 打开首页的继续游戏槽位浮层。 */
  function runHomeMenuItem(item: HomeTrigger) {
    const next = { ...homeValues };
    for (const a of item.actions ?? []) {
      const v = runProject?.variables.find((x) => x.id === a.variableId);
      if (!v || typeof a.value !== v.type) continue;
      next[a.variableId] =
        a.op === "add"
          ? (typeof next[a.variableId] === "number"
              ? (next[a.variableId] as number)
              : 0) + (a.value as number)
          : a.value;
    }
    setHomeValues(next);
    // 面板皮肤可用性（三期）：图在 + 有区域即视为已设计（绑定为整体），
    // 此时 load / settings 热区进入皮肤面板；否则回落既有浮层。
    const panelSkinReady = (skin?: PanelSkin) =>
      Boolean(
        skin?.regions?.length &&
          skin.imageAssetId &&
          mediaUrl(skin.imageAssetId),
      );
    if (item.type === "start") beginIntroChain();
    else if (item.type === "settings") {
      if (panelSkinReady(runProject?.home?.panels?.settings))
        setHomeStage("panel-settings");
      else setHomeStage("settings");
    } else if (item.type === "credits") setHomeStage("credits");
    else if (item.type === "gallery") setHomeStage("gallery");
    // continue / load 语义拆分（菜单重构）：继续 = 一键恢复最新存档；
    // 读取存档 = 槽位浮层（或可设计读档面板，三期）。
    else if (item.type === "continue") resumeNewestSave();
    else if (item.type === "load") {
      if (panelSkinReady(runProject?.home?.panels?.load))
        setHomeStage("panel-load");
      else openSaves("load");
    }
  }
  /**
   * 一键继续（continue 菜单项）：取本项目全部存档槽（手动 0-2 + AUTO 检查点 3）
   * 中 savedAt 最新的一条，经既有读档校验链直接恢复；校验失败 toast 并回退首页
   * （backHomeOnReject 语义），无存档时菜单项已置灰、正常不会到达。
   */
  function resumeNewestSave() {
    if (!runProject) return;
    const saves = loadRunSaves().saves.filter(
      (s) => s.projectId === runProject.id,
    );
    if (!saves.length) return;
    const newest = saves.reduce((a, b) => (a.savedAt >= b.savedAt ? a : b));
    loadFromSlot(newest, true);
  }
  /** 退出首页外壳：回编辑器（run 尚未创建，无试玩状态需要清理）。 */
  function exitHome() {
    setHomeStage(null);
    setPlayMode(false);
  }
  // 仅进行中的游玩可存档；ending / error 已成定局，存档按钮禁用。
  const canSaveRun = Boolean(
    run && ["playing", "paused", "choice"].includes(run.status),
  );
  // 结局图鉴达成（二期 §3.2③）：到达「已登记图鉴」的结局即 upsert 记录
  // （按 projectId+sceneId 去重、保留最早 hitAt）。ending 态下 run 引用稳定，
  // 不会重复触发；未登记 gallery 的结局不记录。
  useEffect(() => {
    if (!run || !runProject || run.status !== "ending") return;
    const scene = runProject.scenes.find((s) => s.id === run.sceneId);
    if (scene?.completion.type === "ending" && scene.completion.gallery)
      recordEndingHit(runProject.id, run.sceneId);
  }, [run, runProject]);
  /**
   * 结局浮层的图鉴角标：本次到达「已登记结局」时计算（当前到达计入），未登记
   * 或非结局态为 null。总数 = 该项目登记了图鉴的结局个数。
   */
  const endingGalleryBadge = (() => {
    if (!run || !runProject || run.status !== "ending") return null;
    const scene = runProject.scenes.find((s) => s.id === run.sceneId);
    if (scene?.completion.type !== "ending" || !scene.completion.gallery)
      return null;
    const reached = new Set(
      loadEndingRecords()
        .filter((r) => r.projectId === runProject.id)
        .map((r) => r.sceneId),
    );
    reached.add(run.sceneId);
    return {
      unlocked: reached.size,
      total: runProject.scenes.filter(
        (s) => s.completion.type === "ending" && s.completion.gallery,
      ).length,
    };
  })();
  // 首页底图 / 面板皮肤水合（三期图像映射）：项目打开 / home 配置变化时，
  // 从 IndexedDB 按需水合 blob 地址（刷新后 mediaUrl 为空，靠此恢复）。
  const homeImageIds = [
    project?.home?.imageAssetId,
    project?.home?.panels?.load?.imageAssetId,
    project?.home?.panels?.settings?.imageAssetId,
  ].filter((id): id is string => Boolean(id));
  useEffect(() => {
    for (const id of homeImageIds) void ensureMediaUrl(id);
  }, [project?.id, homeImageIds.join("|")]);
  /** 首页图鉴数据（二期）：已登记结局（项目场景序）与本机达成 sceneId 集合。 */
  const homeGalleryEntries = runProject
    ? runProject.scenes.filter(
        (s) => s.completion.type === "ending" && s.completion.gallery,
      )
    : [];
  const homeGalleryUnlocked = new Set(
    runProject
      ? loadEndingRecords()
          .filter((r) => r.projectId === runProject.id)
          .map((r) => r.sceneId)
      : [],
  );
  /** 打开槽位弹窗（存 / 读 / 首页继续共用）：现场读键，按当前项目过滤，坏数据只提示不炸。 */
  function openSaves(mode: "save" | "load" | "continue") {
    if (!runProject) return;
    const res = loadRunSaves();
    setRunSaves(res.saves.filter((s) => s.projectId === runProject.id));
    setSavesError(res.error);
    setOverwriteSlot(null);
    setSavesDialog(mode);
  }
  function saveToSlot(slot: number) {
    if (!run || !runProject || !canSaveRun) return;
    const ok = persistRunSave({
      projectId: runProject.id,
      slot,
      savedAt: new Date().toISOString(),
      run: snapshotRun(run),
    });
    if (!ok) {
      notify("存档写入失败：本地存储不可用。");
      return;
    }
    setSavesDialog(null);
    notify(`已存入存档槽 ${slot + 1}。`);
  }
  /**
   * 读档：语义校验失败一律 toast 说明并拒绝，当前游玩不受影响。判定条件：
   * projectId 匹配、快照场景仍存在、choice 快照的选择点仍在该场景里（项目
   * 可能已被编辑）。成功后恢复为 paused（choice 保持 choice，选项按当前变量
   * 重新求值），并向试玩日志追加一条「读档」事件。存 / 读都以正在游玩的
   * runProject 为归属与校验对象。
   *
   * backHomeOnReject（首页「继续游戏」一键恢复 / 结局浮层「回检查点重试」）：
   * 拒绝时回退玩家首页——项目配置了首页回到首页，否则退出试玩回编辑器（无首页
   * 可回）。成功路径统一 setHomeStage(null)：首页菜单经此进入试玩舞台，试玩内
   * 该值为空无副作用。
   */
  function loadFromSlot(save: RunSave, backHomeOnReject = false) {
    if (!runProject) return;
    const reject = (message: string) => {
      notify(message);
      if (backHomeOnReject) {
        if (runProject.home) setHomeStage("home");
        else setPlayMode(false);
      }
    };
    if (save.projectId !== runProject.id) {
      reject("读档被拒：该存档属于其他项目。");
      return;
    }
    const scene = runProject.scenes.find((s) => s.id === save.run.sceneId);
    if (!scene) {
      reject("读档被拒：存档里的场景已不在当前项目中。");
      return;
    }
    if (
      save.run.status === "choice" &&
      !scene.choices.some((c) => c.id === save.run.choiceId)
    ) {
      reject("读档被拒：存档里的选择点已不在当前项目中。");
      return;
    }
    const restored = restoredRun(save.run);
    setRun({
      ...restored,
      events: [
        ...restored.events,
        {
          seq: (restored.events.at(-1)?.seq ?? 0) + 1,
          timeMs: restored.timeMs,
          sceneId: restored.sceneId,
          type: "读档",
          detail: `恢复到场景「${scene.name}」`,
        },
      ],
    });
    setSavesDialog(null);
    setHomeStage(null);
    notify(`已读档：恢复到「${scene.name}」。`);
  }
  /** 「重新开始」防误触二次确认：清空当前进度回到入口，需确认后才执行。 */
  function restartRun() {
    if (!runProject) return;
    if (!window.confirm("重新开始将清空当前进度（存档槽不受影响），确定吗？"))
      return;
    setRun(startRun(runProject));
  }
  // ---- 检查点自动档：开启后每次场景进入（含 startRun 的入口与 seek / 读档
  // 带来的场景切换）覆盖写 AUTO 槽，静默不弹提示，只在调试事件流记一条。
  // 定局态（ending / error）不写——AUTO 槽保留最后一个可恢复的剧情现场。
  // 触发键是场景进入本身（sceneId / visit 变化）：状态在场景内切换
  // （playing→choice→paused）不重写，事件不会重复。 ----
  useEffect(() => {
    if (!playMode || !run || !runProject) return;
    if (!runProject.home?.checkpoint) return;
    if (!["playing", "paused", "choice"].includes(run.status)) return;
    // 结局型场景进入即成定局：不写检查点，AUTO 槽保留最后一个剧情现场供重试。
    const st = runProject.scenes.find((s) => s.id === run.sceneId);
    if (!st || st.completion.type === "ending") return;
    const ok = persistRunSave({
      projectId: runProject.id,
      slot: RUN_AUTO_SAVE_SLOT,
      savedAt: new Date().toISOString(),
      run: snapshotRun(run),
    });
    if (!ok) return; // 本地存储不可用：静默失败，不打断游玩。
    setRun((r) => {
      if (!r || r.sceneId !== run.sceneId || r.visit !== run.visit) return r;
      return {
        ...r,
        // 与 runtime 的 log() 同款 500 条截尾，事件流体积上限一致。
        events: [
          ...r.events,
          {
            seq: (r.events.at(-1)?.seq ?? 0) + 1,
            timeMs: r.timeMs,
            sceneId: r.sceneId,
            type: "检查点",
            detail: "检查点已保存",
          },
        ].slice(-500),
      };
    });
  }, [playMode, run?.sceneId, run?.visit, runProject]);
  // 结局 / 错误浮层的重试依据：进入定局态时读一次 AUTO 槽（有本局可恢复快照才显示按钮）。
  useEffect(() => {
    if (!run || !runProject) {
      setAutoSave(null);
      return;
    }
    if (!["ending", "error"].includes(run.status)) {
      setAutoSave(null);
      return;
    }
    const auto = loadRunSaves().saves.find(
      (s) => s.projectId === runProject.id && s.slot === RUN_AUTO_SAVE_SLOT,
    );
    setAutoSave(auto ?? null);
  }, [run?.status, runProject]);
  useEffect(() => {
    if (!playMode || !runProject) return;
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now(),
        delta = Math.min(500, now - previous);
      previous = now;
      setRun((r) => {
        if (!r) return r;
        if (r.status === "choice") {
          if (document.hidden) return r;
          return tickChoice(runProject, r, delta);
        }
        const next = tickRun(runProject, r, delta);
        // 试玩区间循环：仅当运行仍在设区间的场景内、且本次推进**越过**出点时，
        // 回绕到入点并清空已触发选择（区间内的选择点每一圈都重新武装）。
        // 结局 / 跳转 / 出错让位给状态机本身（next.status 或 sceneId 已变化）。
        const range = previewRange;
        if (!range || next.status !== "playing") return next;
        if (r.sceneId !== sceneId || next.sceneId !== r.sceneId) return next;
        if (r.timeMs < range.outMs && next.timeMs >= range.outMs)
          return { ...next, timeMs: range.inMs, consumed: [] };
        return next;
      });
    }, 50);
    return () => clearInterval(timer);
  }, [playMode, runProject, previewRange, sceneId]);
  // 试玩进度条回看（ui/play-ux）：指针按下 / 拖动 / 键盘统一走 runtime.seekRun，
  // 仅 playing / paused 可拖（choice / ending / error 由 seekRun 门控并呈禁用观感）。
  // 场景时长复用组件顶部的 runDuration（空场景按 0 处理）。
  const playSeekable =
    run !== null && ["playing", "paused"].includes(run.status);
  const playProgressRef = useRef<HTMLDivElement | null>(null);
  const seekPlayToMs = (ms: number) =>
    setRun((r) =>
      runProject && r ? seekRun(runProject, r, ms) : r,
    );
  const seekPlayFromClientX = (clientX: number) => {
    const box = playProgressRef.current?.getBoundingClientRect();
    if (!box || !runProject) return;
    seekPlayToMs(
      seekFromClientX(
        clientX,
        box.left,
        box.width,
        Math.max(1, runDuration - 1),
      ),
    );
  };
  const onPlaySeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!playSeekable) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekPlayFromClientX(e.clientX);
  };
  const onPlaySeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    // 悬挂的指针捕获会把后续物理点击重定向到进度条（暂停按钮等收不到），
    // 松手后显式释放；重复释放无副作用。
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 指针已释放时忽略 */
    }
  };
  const onPlaySeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!playSeekable || !(e.buttons & 1)) return;
    seekPlayFromClientX(e.clientX);
  };
  const onPlaySeekKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!playSeekable || !run) return;
    const step = e.shiftKey ? 1000 : 33;
    if (e.key === "ArrowRight") seekPlayToMs(run.timeMs + step);
    else if (e.key === "ArrowLeft") seekPlayToMs(run.timeMs - step);
    else return;
    e.preventDefault();
  };
  /**
   * 试玩文本插值的未定义变量 → 运行警告事件（severity=warning，复用既有事件
   * 机制）。同一次游玩同一变量只记一次（按事件明细去重）；重新开始后事件随新
   * Run 清空，警告可再次出现。插值是显示层：既有事件的文本保持渲染前原值。
   */
  const interpMissing = (() => {
    if (!run || !runProject) return "";
    const texts: string[] = [];
    const scene = runProject.scenes.find((x) => x.id === run.sceneId);
    if (scene && run.status !== "ending") {
      for (const x of scene.subtitles)
        if (!x.disabled && run.timeMs >= x.startMs && run.timeMs < x.endMs)
          texts.push(x.text);
      if (run.status === "choice") {
        const c = scene.choices.find((x) => x.id === run.choiceId);
        if (c) {
          texts.push(c.prompt);
          for (const b of c.branches) texts.push(b.text);
        }
      }
    }
    if (run.status === "ending") texts.push(run.ending);
    const missing = new Set<string>();
    for (const t of texts)
      for (const id of renderText(t, run.values).missing) missing.add(id);
    return [...missing].sort().join("\n");
  })();
  useEffect(() => {
    if (!interpMissing || !run) return;
    setRun((r) => {
      if (!r) return r;
      const fresh = interpMissing
        .split("\n")
        .filter(
          (id) =>
            !r.events.some(
              (e) => e.type === "插值警告" && e.detail.includes(`{{${id}}}`),
            ),
        );
      if (!fresh.length) return r;
      const next = structuredClone(r);
      for (const id of fresh)
        warn(next, `插值变量 {{${id}}} 未定义，已渲染为空串。`);
      return next;
    });
    // run 每帧推进都会重算缺失集，但去重后无新增即返回原引用，不会渲染循环。
  }, [interpMissing, run]);
  useEffect(() => {
    if (!previewPlaying || !scene) return;
    let previous = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const delta = Math.min(500, now - previous);
      previous = now;
      setPreviewMs((ms) => {
        const range = previewRange;
        const raw = ms + delta;
        // 预览同样尊重区间：越过出点回绕入点继续播（循环调试）；
        // 刮擦到区间外照常自由查看，从区间外播放则一路播到出点回绕。
        if (range && ms < range.outMs && raw >= range.outMs) return range.inMs;
        const next = Math.min(duration(scene), raw);
        if (next >= duration(scene)) setPreviewPlaying(false);
        return next;
      });
    }, 50);
    return () => clearInterval(timer);
  }, [previewPlaying, scene, previewRange]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "s" &&
        project &&
        !playMode
      ) {
        e.preventDefault();
        save();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  });
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
  function resetDemo() {
    const p = demoProject();
    const all = [p, ...projects.filter((p) => p.id !== "prj_inn_demo")];
    setProjects(all);
    try {
      persistProjects(all);
      persistenceFailures.current.delete(p.id);
      setStorageError("");
    } catch (e) {
      persistenceFailures.current.set(
        p.id,
        "保存失败：重置结果仅保留在当前会话",
      );
      setStorageError(
        `重置数据尚未保存：${e instanceof Error ? e.message : "本地存储不可用"}`,
      );
    }
    if (project?.id === p.id) open(p);
    setModal(null);
    notify("内置演示项目已恢复为内置原稿。");
  }
  const sceneSelect = (s: Scene) => (
    <button
      key={s.id}
      className={`scene-list-item ${sceneId === s.id ? "active" : ""}`}
      onClick={() => goScene(s.id)}
    >
      <SceneArt art={s.art} />
      <div>
        <strong>{s.name}</strong>
        <small>
          {(duration(s) / 1000).toFixed(1)} 秒{" "}
          {project?.entry === s.id && "· 入口"}
        </small>
      </div>
      {sceneId === s.id && <ChevronRight size={14} />}
    </button>
  );
  const issuesPanel = (
    <section className="issues panel">
      <div className="panel-heading">
        <div>
          <ShieldCheck size={15} />
          <strong>问题检查</strong>
          <span className="issue-tabs">
            {(["all", "block", "warning"] as const).map((f) => (
              <button
                key={f}
                className={issueFilter === f ? "active" : ""}
                onClick={() => setIssueFilter(f)}
              >
                {{ all: "全部", block: "阻断", warning: "警告" }[f]}{" "}
                {f === "all"
                  ? issues.length
                  : issues.filter((i) => i.severity === f).length}
              </button>
            ))}
          </span>
        </div>
        <button
          className="icon-btn"
          aria-label="收起问题面板"
          onClick={() => setIssuesOpen(false)}
        >
          <X size={14} />
        </button>
      </div>
      <div className="issue-list">
        <button
          type="button"
          className="subtle full"
          data-testid="route-explore"
          onClick={() => {
            if (!project) return;
            setRouteLines(describeRoute(project, exploreRoutes(project)));
          }}
        >
          用播放规则走一遍结局
        </button>
        {routeLines && (
          <div className="route-report" data-testid="route-report">
            {routeLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
        {issues.length === 0 ? (
          <div className="check-success">
            <CheckCircle2 size={20} />
            <div>
              <strong>当前项目检查通过</strong>
              <small>
                入口、素材引用、时间区间与变量类型均有效，可开始试玩。
              </small>
            </div>
          </div>
        ) : (
          issues
            .filter((i) => issueFilter === "all" || i.severity === issueFilter)
            .map((i, n) => (
              <button
                key={`${i.code}-${n}`}
                className={`issue-row ${i.severity}`}
                onClick={() => locate(i)}
              >
                <TriangleAlert size={15} />
                <span className="severity">
                  {i.severity === "block" ? "阻断" : "警告"}
                </span>
                <div>
                  <strong>{i.message}</strong>
                  <small>
                    {i.code} · {i.selection?.id ?? "项目"}
                  </small>
                </div>
                <span>
                  定位 <ArrowRight size={13} />
                </span>
              </button>
            ))
        )}
      </div>
    </section>
  );
  /** 结局数量：卡片信息行与模板卡片共用同一口径。 */
  const endingsOf = (p: Project) =>
    p.scenes.filter((s) => s.completion.type === "ending").length;
  const savedLabel = (p: Project) =>
    p.savedAt
      ? new Date(p.savedAt).toLocaleDateString("zh-CN", {
          timeZone: "Asia/Shanghai",
        })
      : "未编辑";
  /** 项目卡片操作条：演示项目用「重置演示」替代「删除」。 */
  const projectActions = (p: Project) => (
    <div
      className="project-actions"
      role="group"
      aria-label={`${p.name} 项目操作`}
    >
      <button
        type="button"
        className="card-action"
        aria-label="打开项目"
        onClick={() => (p.id === "prj_inn_demo" ? openDemo() : open(p))}
      >
        <FolderOpen size={15} />
      </button>
      <button
        type="button"
        className="card-action"
        aria-label="重命名项目"
        onClick={() => beginRename(p)}
      >
        <Pencil size={15} />
      </button>
      <button
        type="button"
        className="card-action"
        aria-label="创建项目副本"
        onClick={() => duplicateProject(p)}
      >
        <Copy size={15} />
      </button>
      <button
        type="button"
        className="card-action"
        aria-label="存为模板"
        onClick={() => saveAsTemplate(p)}
      >
        <BookmarkPlus size={15} />
      </button>
      {p.id === "prj_inn_demo" ? (
        <button
          type="button"
          className="card-action"
          aria-label="重置演示"
          onClick={() => resetDemo()}
        >
          <RotateCcw size={15} />
        </button>
      ) : (
        <button
          type="button"
          className="card-action danger"
          aria-label="删除项目"
          onClick={() => removeProject(p)}
        >
          <Trash2 size={15} />
        </button>
      )}
    </div>
  );
  const projectCard = (p: Project) => (
    <div className="project-card-wrap" key={p.id}>
      <button
        className="project-card"
        onClick={() => (p.id === "prj_inn_demo" ? openDemo() : open(p))}
      >
        <div className="project-cover">
          <SceneArt
            art={p.scenes[0]?.art ?? "media"}
            thumb={p.scenes[0]?.thumb}
          />
          <span className="project-tag">
            {p.id === "prj_inn_demo" ? "内置演示" : "本地项目"}
          </span>
          <span className="project-open">
            <ArrowRight size={20} />
          </span>
        </div>
        <div className="project-card-info">
          <strong>{p.name}</strong>
          <div>
            <span>
              {p.scenes.length} 个场景 · {endingsOf(p)} 个结局
            </span>
            <span>{savedLabel(p)}</span>
{p.desc && <small className="card-desc">{p.desc}</small>}
          </div>
        </div>
      </button>
      {projectActions(p)}
    </div>
  );
  const templateCard = (t: Project) => (
    <div className="project-card-wrap" key={t.id}>
      <div className="project-card template-card">
        <div className="project-cover">
          <SceneArt
            art={t.scenes[0]?.art ?? "media"}
            thumb={t.scenes[0]?.thumb}
          />
          <span className="project-tag">模板</span>
        </div>
        <div className="project-card-info">
          <strong>{t.name}</strong>
          <div>
            <span>
              {t.scenes.length} 个场景 · {endingsOf(t)} 个结局
            </span>
          </div>
        </div>
      </div>
      <div
        className="project-actions"
        role="group"
        aria-label={`${t.name} 模板操作`}
      >
        <button
          type="button"
          className="card-action"
          data-testid="template-use"
          aria-label="使用模板"
          onClick={() => useTemplate(t)}
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          className="card-action danger"
          aria-label="删除模板"
          onClick={() => removeTemplate(t)}
        >
          <Trash2 size={15} />
        </button>
      </div>
    </div>
  );
  return (
    <div className={`app ${!project ? "home-app" : ""}`} ref={homeScrollRef}>
      {!project ? (
        <>
          <div className="home-shell">
            <aside className="home-sidebar">
              <div className="sidebar-brand">
                <StoryCutMark size={20} />
                <b>StoryCut</b>
              </div>
              <nav className="sidebar-nav" aria-label="首页导航">
                <span className="sidebar-group">创作</span>
                <button
                  type="button"
                  className={`sidebar-item${homeView === "home" ? " active" : ""}`}
                  aria-current={homeView === "home" ? "page" : undefined}
                  title="项目首页"
                  aria-label="首页"
                  onClick={() => setHomeView("home")}
                >
                  <Home size={15} />
                  <span>首页</span>
                </button>
                <button
                  type="button"
                  className="sidebar-item"
                  data-testid="template-center-open"
                  title="浏览与使用项目模板"
                  aria-label="模板中心"
                  onClick={() => setHomeView("templates")}
                >
                  <LayoutGrid size={15} />
                  <span>模板中心</span>
                </button>
                <button
                  type="button"
                  className="sidebar-item"
                  title="打开《示例影游》内置演示项目"
                  aria-label="打开演示项目"
                  onClick={openDemo}
                >
                  <Play size={15} />
                  <span>打开演示项目</span>
                </button>
                <span className="sidebar-group">资源</span>
                <button
                  type="button"
                  className="sidebar-item"
                  data-testid="import-backup"
                  title="从完整备份文件恢复项目与媒体"
                  aria-label="导入备份"
                  onClick={() => importInputRef.current?.click()}
                >
                  <FolderOpen size={15} />
                  <span>导入备份</span>
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  data-testid="import-backup-input"
                  accept=".json,application/json"
                  style={{ display: "none" }}
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void importBackupFile(file);
                  }}
                />
              </nav>
            </aside>
            {homeView === "templates" ? (
              // 模板中心：独立视图，复用既有 templateCard 渲染，行为与首页模板区一致。
              <TemplateCenter
                templates={templates}
                renderCard={templateCard}
                onBack={() => setHomeView("home")}
              />
            ) : (
              <main className="home-main">
                <header className="home-header">
                  <div>
                    <span className="eyebrow">YOUR STORY, YOUR CUT</span>
                    <h1>创作工作台</h1>
                  </div>
                  <span className="chip">
                    <span className="local-dot" />
                    本地保存
                  </span>
                </header>
                {storageError && <div className="error-banner">{storageError}</div>}
                <button
                  type="button"
                  className="home-create-card"
                  data-testid="home-create"
                  aria-label="新建项目"
                  onClick={() => {
                    setName("");
                    setNameError("");
                    setModal("create");
                  }}
                >
                  <span className="create-plus">
                    <Plus size={30} />
                  </span>
                  <strong>新建项目</strong>
                  <small>从零开始，导入素材编排第一个互动场景</small>
                </button>
                <div className="feature-tiles" role="list" aria-label="功能一览">
                  <button
                    type="button"
                    className="feature-tile"
                    data-testid="feature-tile-home"
                    title="进入首页设计（打开最近项目或新建）"
                    onClick={() => beginTileEntry("home", "首页设计")}
                  >
                    <LayoutTemplate size={18} />
                    <span>首页设计</span>
                  </button>
                  <button
                    type="button"
                    className="feature-tile"
                    data-testid="feature-tile-graph"
                    title="进入剧情图（打开最近项目或新建）"
                    onClick={() => beginTileEntry("graph", "剧情分支")}
                  >
                    <GitBranch size={18} />
                    <span>剧情分支</span>
                  </button>
                  <button
                    type="button"
                    className="feature-tile"
                    data-testid="feature-tile-ai"
                    title="进入 AI 编排（打开最近项目或新建）"
                    onClick={() => beginTileEntry("ai", "AI编排")}
                  >
                    <Sparkles size={18} />
                    <span>AI编排</span>
                  </button>
                  <button
                    type="button"
                    className="feature-tile"
                    data-testid="feature-tile-play"
                    title="进入试玩调试（打开最近项目或新建）"
                    onClick={() => beginTileEntry("play", "试玩调试")}
                  >
                    <Play size={18} />
                    <span>试玩调试</span>
                  </button>
                  <button
                    type="button"
                    className="feature-tile"
                    title="浏览项目模板"
                    onClick={() => setHomeView("templates")}
                  >
                    <LayoutGrid size={18} />
                    <span>模板中心</span>
                  </button>
                  <button
                    type="button"
                    className="feature-tile"
                  title="打开内置演示项目"
                  onClick={openDemo}
                >
                  <Clapperboard size={18} />
                  <span>演示项目</span>
                  </button>
                </div>
                {templates.length > 0 && (
                  <>
                    <div className="section-header">
                      <h2>
                        模板 <span>{templates.length}</span>
                      </h2>
                      <div className="section-header-side">
                        <small>从项目另存为模板 · 可反复使用</small>
                        <button
                          className="text-btn section-more"
                          data-testid="template-center-more"
                          onClick={() => setHomeView("templates")}
                        >
                          更多模板 <ChevronRight size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="project-grid">{templates.map(templateCard)}</div>
                  </>
                )}
                <div className="section-header">
                  <h2>
                    最近项目 <span>{projects.length}</span>
                  </h2>
                  <small>
                    {homeQuery.trim()
                      ? `${visibleProjects.length} 个匹配 · 共 ${projects.length} 个项目`
                      : `${projects.length} 个项目 · 保存在当前浏览器`}
                  </small>
                  <label className="search home-search">
                    <Search size={14} />
                    <input
                      aria-label="搜索项目"
                      placeholder="搜索项目…"
                      value={homeQuery}
                      onChange={(e) => setHomeQuery(e.target.value)}
                      data-testid="project-search"
                    />
                  </label>
                  <span className="sort-chips" role="group" aria-label="项目排序">
                    <button
                      type="button"
                      className={homeSort === "recent" ? "sort-btn on" : "sort-btn"}
                      aria-pressed={homeSort === "recent"}
                      onClick={() => setHomeSort("recent")}
                    >
                      最近
                    </button>
                    <button
                      type="button"
                      className={homeSort === "name" ? "sort-btn on" : "sort-btn"}
                      aria-pressed={homeSort === "name"}
                      onClick={() => setHomeSort("name")}
                    >
                      名称
                    </button>
                  </span>
                </div>
                {projects.length > 0 &&
                homeQuery.trim() &&
                visibleProjects.length === 0 ? (
                  <div className="home-empty" data-testid="project-search-empty">
                    <span className="home-empty-icon">
                      <Search size={24} />
                    </span>
                    <strong>没有匹配的项目</strong>
                    <p>换个关键词，或清除搜索条件再试。</p>
                    <button className="subtle" onClick={() => setHomeQuery("")}>
                      清除搜索
                    </button>
                  </div>
                ) : projects.length === 0 ? (
                  <div className="home-empty">
                    <span className="home-empty-icon">
                      <Clapperboard size={26} />
                    </span>
                    <strong>还没有任何项目</strong>
                    <p>
                      新建一个空白项目，或从模板开始，你的故事会保存在当前浏览器中。
                    </p>
                    <button
                      className="primary"
                      onClick={() => {
                        setName("");
                        setNameError("");
                        setModal("create");
                      }}
                    >
                      <Plus size={17} />
                      新建空白项目
                    </button>
                  </div>
                ) : (
                  <div className="project-grid">
                    <button
                      className="new-project-card"
                      onClick={() => {
                        setName("");
                        setNameError("");
                        setModal("create");
                      }}
                    >
                      <span>
                        <Plus size={27} />
                      </span>
                      <strong>新建空白项目</strong>
                      <small>从第一个镜头开始</small>
                    </button>
                    {visibleProjects.map(projectCard)}
                  </div>
                )}
                <footer className="home-footer">
                  <span>STORYCUT · 为互动叙事而生</span>
                  <button className="text-btn" onClick={() => setModal("reset")}>
                    <RotateCcw size={13} />
                    重置内置演示项目
                  </button>
                </footer>
              </main>
            )}
          </div>
        </>
      ) : playMode && homeStage && runProject ? (
        <>
          <header className="app-header">
            <Logo small />
            <span className="header-divider" />
            <b>{project.name}</b>
            <span className="chip purple">试玩模式 · 影游首页</span>
            <div className="header-spacer" />
            <button className="primary" onClick={exitHome}>
              <ArrowLeft size={14} />
              退出试玩
            </button>
          </header>
          <div className="play-layout">
            <main className="play-main">
              <PlayerHome
                project={runProject}
                stage={homeStage}
                setStage={setHomeStage}
                values={homeValues}
                onMenuItem={runHomeMenuItem}
                onIntro={continueIntro}
                onLog={logHomeClick}
                trackView={trackView}
                toggleTrack={toggleTrack}
                introSeen={(() => {
                  try {
                    return Boolean(
                      localStorage.getItem(
                        `storycut.prototype.intro-seen.${runProject.id}`,
                      ),
                    );
                  } catch {
                    return false;
                  }
                })()}
                /** 「继续游戏」置灰依据：手动槽或检查点任一有本项目的存档。
                 * 与 introSeen 同款现场读取：首页期间存档不会变化，读一次即准。 */
                hasSaves={(() => {
                  try {
                    return loadRunSaves().saves.some(
                      (s) => s.projectId === runProject.id,
                    );
                  } catch {
                    return false;
                  }
                })()}
                masterVolume={masterVolume}
                onMasterVolume={setMasterVolume}
                galleryEntries={homeGalleryEntries}
                unlocked={homeGalleryUnlocked}
                /** 面板槽位部件的动态数据源：首页期间存档不变，渲染时读一次。 */
                saves={(() => {
                  try {
                    return loadRunSaves().saves.filter(
                      (s) => s.projectId === runProject.id,
                    );
                  } catch {
                    return [];
                  }
                })()}
                /** 面板槽位点击恢复：走既有读档校验链；失败 toast 留在面板
                 * （backHomeOnReject=false），成功进入试玩舞台。 */
                onRestoreSlot={(save) => loadFromSlot(save, false)}
              />
            </main>
            <aside className="debug-panel panel">
              <div className="panel-heading">
                <span>
                  <SlidersHorizontal size={15} />
                  运行调试
                </span>
                <span className="chip purple">LIVE</span>
              </div>
              <div className="debug-section">
                <span className="eyebrow">CURRENT STATE</span>
                <dl>
                  <dt>当前阶段</dt>
                  <dd data-testid="home-stage-name">
                    {
                      {
                        logo: "前导 · logo 页",
                        warning: "前导 · 内容警告",
                        home: "影游首页",
                        settings: "首页 · 设置",
                        credits: "首页 · 制作名单",
                        gallery: '首页 · 结局图鉴',
                        'panel-load': '面板 · 读档',
                        'panel-settings': '面板 · 设置',
                      }[homeStage]
                    }
                  </dd>
                  <dt>状态</dt>
                  <dd data-testid="home-waiting">等待首页操作</dd>
                </dl>
              </div>
              {/* 首页等待态不渲染变量画布（对玩家首页是无关噪音）：门控求值仍在
                  内部按 homeValues 进行，开始游戏时的变量覆盖语义不变。 */}
              <div className="event-heading">
                事件记录 <span>{homeEvents.length} 个事件</span>
              </div>
              <div className="event-list">
                {[...homeEvents].reverse().map((e) => (
                  <div className="debug-event" key={e.seq}>
                    <span className="event-dot" />
                    <div>
                      <div>
                        <strong>{e.type}</strong>
                        <small>#{e.seq}</small>
                      </div>
                      <p>{e.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </>
      ) : playMode && run && runProject ? (
        <>
          <header className="app-header">
            <Logo small />
            <span className="header-divider" />
            <b>{project.name}</b>
            <span className="chip purple">
              {dirty ? "未保存试玩" : "试玩模式"}
            </span>
            <div className="header-spacer" />
            <button
              className="subtle"
              onClick={restartRun}
            >
              <RotateCcw size={14} />
              重新开始
            </button>
            <button className="primary" onClick={() => setPlayMode(false)}>
              <ArrowLeft size={14} />
              退出试玩
            </button>
          </header>
          <div className="play-layout">
            <main className="play-main">
              <div className="play-topline">
                <span>
                  <span className="local-dot" />{" "}
                  {runReal ? "真实媒体播放" : "演示播放"}
                </span>
                <span>
                  正在体验 · {runScene?.name}
                </span>
              </div>
              <div
                className={`game-screen${
                  ["choice", "ending", "error"].includes(run.status)
                    ? " choosing"
                    : ""
                }`}
                {...(run.status === "choice"
                  ? { "data-testid": "stage-choosing" }
                  : {})}
              >
                <ClipScreen
                  project={runProject}
                  scene={runScene}
                  timeMs={run.timeMs}
                  playing={run.status === "playing"}
                  variant="play"
                  muteAudio={trackView.muteAudio}
                  carried={run.carried}
                />
                {(runScene?.fadeInMs ?? 0) > 0 && (
                  <div
                    key={`${run.sceneId}-${run.visit}`}
                    className="scene-fade"
                    data-testid="scene-fade"
                    style={{ animationDuration: `${runScene?.fadeInMs}ms` }}
                  />
                )}
                {run.status !== "ending" && (
                  <div
                    className={`game-subtitle${subtitleVposClass(runActiveSubs[0]?.style)}`}
                    data-testid="game-subtitle"
                  >
                    {!trackView.hideSubtitles &&
                      runActiveSubs.map((s) => (
                        <span key={s.id} style={subtitleTextStyle(s.style)}>
                          {subtitleLine(s.text, s.speaker, run.values)}
                        </span>
                      ))}
                  </div>
                )}
                {run.status === "choice" && runChoice && (
                  <div className="game-choice">
                    <span className="eyebrow">THE CHOICE IS YOURS</span>
                    <h2>{renderText(runChoice.prompt, run.values).text}</h2>
                    {(runChoice.timeoutMs ?? 0) > 0 && (
                      <div
                        className="choice-timer"
                        data-testid="choice-timer"
                        role="timer"
                        aria-label={`${Math.max(1, Math.ceil(((runChoice.timeoutMs ?? 0) - (run.choiceElapsedMs ?? 0)) / 1000))} 秒`}
                      >
                        <span>
                          {Math.max(
                            0,
                            Math.ceil(
                              ((runChoice.timeoutMs ?? 0) - (run.choiceElapsedMs ?? 0)) /
                                1000,
                            ),
                          )}{" "}
                          秒
                        </span>
                        <i>
                          <b
                            style={{
                              width: `${Math.max(
                                0,
                                Math.min(
                                  100,
                                  (100 *
                                    ((runChoice.timeoutMs ?? 0) -
                                      (run.choiceElapsedMs ?? 0))) /
                                    (runChoice.timeoutMs || 1),
                                ),
                              )}%`,
                            }}
                          />
                        </i>
                      </div>
                    )}
                    <div className="game-options">
                      {runChoice.branches.map((b, i) => {
                        const open = enabled(b.condition, run.values);
                        const reason = describeCondition(
                          runProject.variables,
                          b.condition,
                          run.values,
                        );
                        return (
                          <button
                            key={b.id}
                            disabled={!open}
                            title={open ? undefined : `条件未满足：${reason}`}
                            onClick={() =>
                              setRun((r) =>
                                r ? choose(runProject, r, b.id) : r,
                              )
                            }
                          >
                            <span>{String.fromCharCode(65 + i)}</span>
                            <strong>{renderText(b.text, run.values).text}</strong>
                            {!open ? <small>条件未满足</small> : <ArrowRight size={17} />}
                          </button>
                        );
                      })}
                    </div>
                    <p>播放已暂停，等待你的选择</p>
                  </div>
                )}
                {(run.status === "ending" || run.status === "error") && (
                  <div className="ending-overlay">
                    <span className="ending-emblem">
                      {run.status === "ending" ? (
                        <Flag size={27} />
                      ) : (
                        <TriangleAlert size={27} />
                      )}
                    </span>
                    <span className="eyebrow">
                      {run.status === "ending" ? "THE END" : "PLAYBACK ERROR"}
                    </span>
                    <h1 data-testid="ending-title">
                      {run.status === "ending"
                        ? renderText(run.ending, run.values).text
                        : run.ending}
                    </h1>
                    <p>
                      {run.status === "ending"
                        ? "一个选择，一段属于你的故事。"
                        : "返回编辑器调整条件后，再重新试玩。"}
                    </p>
                    {endingGalleryBadge && (
                      <span
                        className="ending-gallery-badge"
                        data-testid="ending-gallery-badge"
                      >
                        图鉴已解锁 {endingGalleryBadge.unlocked} /{" "}
                        {endingGalleryBadge.total}
                      </span>
                    )}
                    {run.status === "ending" &&
                      (() => {
                        const endingScene = runProject.scenes.find(
                          (x) => x.id === run.sceneId,
                        );
                        const config =
                          endingScene?.completion.type === "ending"
                            ? endingScene.completion.recap
                            : undefined;
                        if (!config || !run.recap) return null;
                        return (
                          <div
                            className="ending-recap"
                            data-testid="ending-recap"
                          >
                            <span className="eyebrow">JOURNEY RECAP</span>
                            <h3>旅程回顾</h3>
                            {config.showChoices !== false &&
                              run.recap.choices.length > 0 && (
                                <ol className="recap-choices">
                                  {run.recap.choices.map((c, i) => (
                                    <li
                                      key={`${c.choiceId}-${i}`}
                                      data-testid={`recap-item-${i}`}
                                    >
                                      <span>
                                        {runProject.scenes.find(
                                          (x) => x.id === c.sceneId,
                                        )?.name ?? c.sceneId}
                                      </span>
                                      <i aria-hidden="true">→</i>
                                      <span>{c.prompt}</span>
                                      <i aria-hidden="true">→</i>
                                      <strong>{c.text}</strong>
                                    </li>
                                  ))}
                                </ol>
                              )}
                            {run.recap.variables.length > 0 && (
                              <dl className="recap-variables">
                                {run.recap.variables.map((rv) => (
                                  <div
                                    key={rv.id}
                                    data-testid={`recap-item-var-${rv.id}`}
                                  >
                                    <dt>
                                      {runProject.variables.find(
                                        (v) => v.id === rv.id,
                                      )?.name ?? rv.id}
                                    </dt>
                                    {/* 定案：回顾终值按原始值渲染，不经插值（FR-021/022 联动）。 */}
                                    <dd>{String(rv.value)}</dd>
                                  </div>
                                ))}
                              </dl>
                            )}
                          </div>
                        );
                      })()}
            <button
              className="primary"
              onClick={restartRun}
            >
              <RotateCcw size={16} />
              重新开始
            </button>
            {runProject.home?.checkpoint && autoSave && (
              <button
                className="subtle"
                data-testid="retry-checkpoint"
                onClick={() => loadFromSlot(autoSave, true)}
              >
                <RotateCcw size={14} />
                回检查点重试
              </button>
            )}
            <button
              className="text-btn"
              onClick={() => setPlayMode(false)}
            >
              返回编辑器 <ArrowRight size={14} />
            </button>
                  </div>
                )}
              </div>
              <div className="play-controls">
                <button
                  className="icon-btn"
                  aria-label={
                    run.status === "playing" ? "暂停试玩" : "继续试玩"
                  }
                  disabled={!["playing", "paused"].includes(run.status)}
                  onClick={() =>
                    setRun((r) =>
                      r
                        ? {
                            ...r,
                            status:
                              r.status === "playing" ? "paused" : "playing",
                          }
                        : r,
                    )
                  }
                >
                  {run.status === "playing" ? (
                    <Pause size={19} />
                  ) : (
                    <Play size={19} />
                  )}
                </button>
                <span className="mono" data-testid="run-time">
                  {time(run.timeMs)}
                </span>
                <div
                  className={`play-progress${playSeekable ? " seekable" : ""}`}
                  data-testid="run-seek"
                  role="slider"
                  aria-label="试玩进度"
                  aria-valuemin={0}
                  aria-valuemax={Math.max(1, runDuration)}
                  aria-valuenow={Math.round(run.timeMs)}
                  aria-valuetext={time(run.timeMs)}
                  aria-disabled={playSeekable ? undefined : "true"}
                  tabIndex={playSeekable ? 0 : -1}
                  ref={playProgressRef}
                  onPointerDown={onPlaySeekPointerDown}
                  onPointerMove={onPlaySeekPointerMove}
                  onPointerUp={onPlaySeekPointerUp}
                  onKeyDown={onPlaySeekKeyDown}
                >
                  <i
                    style={{
                      width: `${(100 * run.timeMs) / Math.max(1, runDuration)}%`,
                    }}
                  />
                </div>
                <span className="muted">{time(runDuration)}</span>
                <span className="chip">
                  {
                    {
                      playing: "播放中",
                      paused: "已暂停",
                      choice: "等待选择",
                      ending: "已到达结局",
                      error: "运行错误",
                    }[run.status]
                  }
                </span>
                <button
                  className="subtle"
                  data-testid="play-save"
                  disabled={!canSaveRun}
                  onClick={() => openSaves("save")}
                >
                  <Save size={13} />
                  存档
                </button>
                <button
                  className="subtle"
                  data-testid="play-load"
                  onClick={() => openSaves("load")}
                >
                  <FolderOpen size={13} />
                  读档
                </button>
              </div>
              <p className="play-note">
                本地导入素材按真实文件播放；演示素材为模拟画面与媒体时钟。运行变量独立于项目初值。
              </p>
            </main>
            <aside className="debug-panel panel">
              <div className="panel-heading">
                <span>
                  <SlidersHorizontal size={15} />
                  运行调试
                </span>
                <span className="chip purple">LIVE</span>
              </div>
              <div className="debug-section">
                <span className="eyebrow">CURRENT STATE</span>
                <dl>
                  <dt>当前场景</dt>
                  <dd data-testid="run-scene">
                    {runProject.scenes.find((s) => s.id === run.sceneId)?.name}
                  </dd>
                  <dt>逻辑时间</dt>
                  <dd data-testid="run-time-ms">{Math.round(run.timeMs)} ms</dd>
                  <dt>循环区间</dt>
                  <dd data-testid="run-range">
                    {previewRange && run.sceneId === sceneId
                      ? `循环 ${time(previewRange.inMs)} – ${time(previewRange.outMs)}`
                      : "全片"}
                  </dd>
                  <dt>场景访问</dt>
                  <dd>#{run.visit}</dd>
                </dl>
              </div>
              <div className="debug-section">
                <div className="section-label">
                  当前变量 <small>实时运行值</small>
                </div>
                {runProject.variables.map((v) => (
                  <div className="runtime-variable" key={v.id}>
                    <span>
                      <i
                        className={
                          v.type === "number" ? "number-icon" : "boolean-icon"
                        }
                      >
                        {v.type === "number" ? "#" : "⊙"}
                      </i>
                      {v.name}
                    </span>
                    <span className="runtime-value">
                      <b data-testid={`run-${v.id}`}>
                        {String(run.values[v.id])}
                      </b>
                      {run.status !== "ending" &&
                        run.status !== "error" &&
                        (v.type === "boolean" ? (
                          <button
                            type="button"
                            className="text-btn"
                            aria-label={`切换 ${v.name}`}
                            onClick={() =>
                              setRun((r) =>
                                r
                                  ? setRunValue(
                                      runProject,
                                      r,
                                      v.id,
                                      !Boolean(r.values[v.id]),
                                    )
                                  : r,
                              )
                            }
                          >
                            切换
                          </button>
                        ) : (
                          <input
                            className="runtime-edit"
                            aria-label={`改写 ${v.name}`}
                            type="number"
                            value={Number(run.values[v.id])}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (!Number.isFinite(n)) return;
                              setRun((r) =>
                                r ? setRunValue(runProject, r, v.id, n) : r,
                              );
                            }}
                          />
                        ))}
                    </span>
                  </div>
                ))}
              </div>
              <div className="event-heading">
                事件记录 <span>{run.events.length} 个事件</span>
              </div>
              <div className="event-list">
                {[...run.events].reverse().map((e) => (
                  <div className={`debug-event event-${e.type}`} key={e.seq}>
                    <span className="event-dot" />
                    <div>
                      <div>
                        <strong>{e.type}</strong>
                        {e.severity === "warning" && (
                          <em className="warn-mark">警告</em>
                        )}
                        <small>
                          #{e.seq} · {time(e.timeMs)}
                        </small>
                      </div>
                      <p>{e.detail}</p>
                      <small>{e.sceneId}</small>
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </>
      ) : (
        <>
          <header className="app-header">
            <button
              className="icon-btn"
              aria-label="返回项目首页"
              onClick={home}
            >
              <ArrowLeft size={17} />
            </button>
            <Logo small />
            <span className="header-divider" />
            <b className="project-name">{project.name}</b>
            <span
              className={`save-state ${saveError ? "error" : dirty ? "unsaved" : ""}`}
              aria-live="polite"
            >
              <i />
              {saveError ? "保存失败" : dirty ? "未保存" : "已保存"}
            </span>
            <div className="header-spacer" />
            <button
              type="button"
              className="subtle"
              data-testid="file-menu"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setFileMenu({
                  x: rect.left,
                  y: rect.bottom + 6,
                  trigger: e.currentTarget,
                });
              }}
            >
              文件
              <ChevronDown size={13} />
            </button>
            <button
              aria-label="检查"
              className={`subtle ${blocks.length ? "has-issues" : ""}`}
              onClick={() => {
                setIssuesOpen(true);
                setIssueFilter("all");
              }}
            >
              <ShieldCheck size={14} />
              检查
              {blocks.length > 0 && (
                <span className="count-badge">{blocks.length}</span>
              )}
            </button>
            <div className="play-launch">
              <label
                className={`skip-home-toggle${skipHome ? " on" : ""}`}
                title="调试：跳过影游首页，直接进入入口场景"
              >
                <input
                  type="checkbox"
                  data-testid="skip-home-toggle"
                  checked={skipHome}
                  onChange={(e) => setSkipHome(e.target.checked)}
                />
                <i className="skip-home-track" aria-hidden="true" />
                <span>跳过首页</span>
              </label>
              <button className="primary" onClick={startPlay}>
                <Play size={14} />
                试玩
              </button>
            </div>
            {fileMenu && (
              <ContextMenu
                x={fileMenu.x}
                y={fileMenu.y}
                label="文件菜单"
                restoreFocusTo={fileMenu.trigger}
                onClose={() => setFileMenu(null)}
                items={[
                  {
                    key: "save",
                    label: "保存",
                    icon: <Save size={13} />,
                    onSelect: () => save(),
                  },
                  {
                    key: "rename",
                    label: "重命名与描述",
                    icon: <Pencil size={13} />,
                    onSelect: () => beginRename(project),
                  },
                  {
                    key: "template",
                    label: "存为模板",
                    icon: <Layers3 size={13} />,
                    onSelect: () => saveAsTemplate(project),
                  },
                  { separator: true, key: "sep" },
                  {
                    key: "restore-snapshot",
                    label: "恢复上一份自动备份",
                    icon: <RotateCcw size={13} />,
                    onSelect: restoreOlderSnapshot,
                  },
                  {
                    key: "export",
                    label: "导出原型 JSON",
                    icon: <Download size={13} />,
                    onSelect: () => {
                      setModal("export");
                      setDownloaded(false);
                      setBackupMedia(false);
                      void prepareBackupEstimate(project);
                    },
                  },
                ]}
              />
            )}
          </header>
          <div className="editor-layout">
            <nav className="tool-rail">
              <button
                aria-label="时间轴工作区"
                className={workspace === "timeline" ? "active" : ""}
                onClick={() => setWorkspace("timeline")}
              >
                <Film size={20} />
                <span>编排</span>
              </button>
              <button
                aria-label="剧情图工作区"
                className={workspace === "graph" ? "active" : ""}
                onClick={() => setWorkspace("graph")}
              >
                <GitBranch size={20} />
                <span>剧情</span>
              </button>
              <button
                aria-label="首页工作区"
                className={workspace === "home" ? "active" : ""}
                onClick={() => setWorkspace("home")}
              >
                <LayoutTemplate size={20} />
                <span>首页</span>
              </button>
              <button
                aria-label="AI编排工作区"
                className={workspace === "ai" ? "active" : ""}
                onClick={() => setWorkspace("ai")}
              >
                <Sparkles size={20} />
                <span>AI</span>
              </button>
              <button
                aria-label="打开变量面板"
                onClick={() => setModal("variables")}
              >
                <SlidersHorizontal size={20} />
                <span>变量</span>
              </button>
              <button
                aria-label="打开问题面板"
                onClick={() => setIssuesOpen((x) => !x)}
              >
                <ShieldCheck size={20} />
                <span>检查</span>
              </button>
              <div className="rail-spacer" />
              <button
                aria-label="重置演示项目"
                onClick={() => setModal("reset")}
              >
                <RotateCcw size={18} />
                <span>重置</span>
              </button>
            </nav>
            <aside
              className={`library panel${dragging ? " dragging" : ""}`}
              onDragOver={(e) => e.preventDefault()}
              onDragEnter={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node))
                  setDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void importFiles(Array.from(e.dataTransfer?.files ?? []));
              }}
            >
              <div className="panel-heading">
                <span>
                  <Layers3 size={15} />
                  素材库
                </span>
                <span className="muted">{project.assets.length}</span>
              </div>
              <div className="library-tabs">
                <button
                  className={leftTab === "video" ? "active" : ""}
                  onClick={() => setLeftTab("video")}
                >
                  <Film size={13} />
                  视频
                </button>
                <button
                  className={leftTab === "audio" ? "active" : ""}
                  onClick={() => setLeftTab("audio")}
                >
                  <Music2 size={13} />
                  音频
                </button>
              </div>
              <label className="search">
                <Search size={14} />
                <input
                  aria-label="搜索素材"
                  placeholder="搜索素材…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <div className="library-import">
                <button
                  className="subtle full"
                  disabled={importing}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={13} />
                  {importing ? "导入中…" : "导入视频 / 音频"}
                </button>
                <input
                  ref={fileRef}
                  className="file-input"
                  type="file"
                  multiple
                  accept={MEDIA_ACCEPT}
                  tabIndex={-1}
                  aria-label="导入素材文件"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    void importFiles(files);
                  }}
                />
              </div>
              {assetError && (
                <div role="alert" className="error-banner library-error">
                  {assetError}
                </div>
              )}
              <div className="asset-list">
                {visibleAssets.map((a) => (
                  <div className="asset-row" key={a.id}>
                    {renamingId === a.id ? (
                      <form
                        className="asset-rename"
                        onSubmit={(e) => {
                          e.preventDefault();
                          confirmRename(a);
                        }}
                      >
                        <input
                          autoFocus
                          className="asset-rename-input"
                          aria-label="素材新名称"
                          maxLength={80}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingId(null);
                            }
                          }}
                        />
                        <button
                          type="submit"
                          className="icon-btn"
                          aria-label="确认重命名"
                        >
                          <Check size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="取消重命名"
                          onClick={() => setRenamingId(null)}
                        >
                          <X size={14} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          className="asset-item"
                          aria-label={`添加素材 ${a.name}`}
                          onClick={() => addAsset(a)}
                          onContextMenu={(e) => {
                            // 缩略图右键：打开素材操作菜单，不影响左侧单击添加。
                            e.preventDefault();
                            setAssetMenu({
                              x: e.clientX,
                              y: e.clientY,
                              assetId: a.id,
                              trigger: e.currentTarget,
                            });
                          }}
                        >
                          <div className="asset-thumb">
                            <SceneArt art={assetArt(a)} thumb={a.thumb} />
                            <span>
                              <Plus size={15} />
                            </span>
                          </div>
                          <div>
                            <strong>{a.name}</strong>
                            <small>
                              {a.type === "image"
                                ? "图片 · "
                                : `${(a.durationMs / 1000).toFixed(1)}s · `}
                              {a.art
                                ? "演示素材"
                                : `本地导入 · ${a.source ?? a.name}`}
                            </small>
                          </div>
                        </button>
                        <div className="asset-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`重命名素材 ${a.name}`}
                            onClick={() => startRename(a)}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            aria-label={`删除素材 ${a.name}`}
                            onClick={() => requestRemove(a)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
                {!visibleAssets.length && (
                  <p className="empty-small">没有找到匹配素材</p>
                )}
              </div>
              <p className="library-hint">
                点击素材添加到当前场景 · 图片会作为静止画面放上视频轨 · 也可把文件拖到此处导入
              </p>
              <div className="scene-list-heading">
                <span>
                  场景列表 <small>{project.scenes.length}</small>
                </span>
                <div className="scene-list-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    data-testid="scene-import-media"
                    aria-label="导入媒体"
                    aria-busy={importing}
                    title={importing ? "导入中…" : "导入视频 / 图片 / 音频"}
                    disabled={importing}
                    onClick={() => sceneMediaRef.current?.click()}
                  >
                    <Film size={16} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="新增场景"
                    onClick={addScene}
                  >
                    <Plus size={16} />
                  </button>
                </div>
                <input
                  ref={sceneMediaRef}
                  className="file-input"
                  type="file"
                  multiple
                  accept={MEDIA_ACCEPT}
                  tabIndex={-1}
                  aria-label="导入媒体文件"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    void importSceneMedia(files);
                  }}
                />
              </div>
              <input
                className="scene-filter"
                aria-label="搜索场景"
                placeholder="搜索场景或章节"
                value={sceneQuery}
                onChange={(e) => setSceneQuery(e.target.value)}
              />
              <div className="scene-list">
                {sceneGroups(
                  project.scenes.filter((scene) => {
                    const q = sceneQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      scene.name.toLowerCase().includes(q) ||
                      (scene.chapter ?? "").toLowerCase().includes(q)
                    );
                  }),
                ).map((group) => (
                  <div key={group.name || "ungrouped"}>
                    {group.name && (
                      <div className="scene-chapter" data-testid="scene-chapter">
                        {group.name}
                      </div>
                    )}
                    {group.scenes.map(sceneSelect)}
                  </div>
                ))}
                {!project.scenes.length && (
                  <div className="empty-small">
                    还没有场景
                    <button className="subtle full" onClick={addScene}>
                      <Plus size={13} />
                      新增第一个场景
                    </button>
                    <button
                      className="subtle full scene-import-empty"
                      data-testid="scene-import-media-empty"
                      disabled={importing}
                      onClick={() => sceneMediaRef.current?.click()}
                    >
                      <Film size={13} />
                      导入媒体创建第一个场景
                    </button>
                  </div>
                )}
              </div>
              <div className="library-bottom">
                <Flag size={12} />
                入口：
                {project.scenes.find((s) => s.id === project.entry)?.name ??
                  "尚未设置"}
              </div>
            </aside>
            <main className="editor-center">
              {workspace === "home" ? (
                <HomeEditor project={project} edit={edit} notify={notify} />
              ) : (
                <>
              <div className="workspace-tabs">
                <div>
                  <button
                    className={workspace === "timeline" ? "active" : ""}
                    onClick={() => setWorkspace("timeline")}
                  >
                    <Film size={14} />
                    时间轴
                  </button>
                  <button
                    className={workspace === "graph" ? "active" : ""}
                    onClick={() => setWorkspace("graph")}
                  >
                    <GitBranch size={14} />
                    剧情图
                  </button>
                  <button
                    className={workspace === "ai" ? "active" : ""}
                    data-testid="workspace-ai"
                    onClick={() => setWorkspace("ai")}
                  >
                    <Sparkles size={14} />
                    AI编排
                  </button>
                </div>
                <button
                  className="text-btn"
                  onClick={() => setModal("variables")}
                >
                  <SlidersHorizontal size={13} />
                  {project.variables.length} 个变量
                </button>
              </div>
              {workspace === "graph" ? (
                <Graph
                  project={project}
                  activeSceneId={sceneId}
                  selection={selection}
                  goScene={goScene}
                  openHome={() => setWorkspace("home")}
                  branchSelect={(sid, id) => {
                    const s = project.scenes.find((s) => s.id === sid)!;
                    setSceneId(sid);
                    setSelection({ kind: "branch", id });
                    setPreviewMs(
                      s.choices.find((c) =>
                        c.branches.some((b) => b.id === id),
                      )!.atMs,
                    );
                    setPreviewPlaying(false);
                  }}
                  branchConnect={(branchId, targetId) => {
                    const source = project.scenes.find((s) =>
                      s.choices.some((c) =>
                        c.branches.some((b) => b.id === branchId),
                      ),
                    );
                    const target = project.scenes.find(
                      (s) => s.id === targetId,
                    );
                    if (!source || !target || source.id === target.id) return;
                    edit((p) => {
                      p.scenes.forEach((s) =>
                        s.choices.forEach((c) =>
                          c.branches.forEach((b) => {
                            if (b.id === branchId) {
                              b.target = targetId;
                              delete b.stay;
                            }
                          }),
                        ),
                      );
                    });
                    setSceneId(source.id);
                    setSelection({ kind: "branch", id: branchId });
                    notify(`已把分支连接到「${target.name}」`);
                  }}
                  clearSelection={() => setSelection(null)}
                  notify={notify}
                />
              ) : workspace === "ai" ? (
                <AiStudio
                  project={project}
                  scene={scene}
                  edit={edit}
                  goScene={goScene}
                  notify={notify}
                />
              ) : scene ? (
                <>
                  <section className="preview panel">
                    <div className="panel-heading">
                      <span>
                        <span className="local-dot" />
                        场景预览 <b>{scene.name}</b>
                      </span>
                      <span className="muted">16:9</span>
                    </div>
                    <div
                      ref={stageRef}
                      className="preview-screen"
                      tabIndex={0}
                      data-testid="preview-stage"
                      aria-label="预览画面编辑区"
                      onKeyDown={(e) => {
                        if (e.code === "Space") {
                          e.preventDefault();
                          setPreviewPlaying((x) => !x);
                        }
                        nudgeSelectedClip(e);
                      }}
                      onPointerDown={(e) => {
                        // 空隙（黑场）点选不改变选中；命中片段则点选并进入潜在拖动。
                        const hit = clipCovering(scene.videos, previewMs);
                        if (hit) beginPreviewDrag(e, hit, "move");
                      }}
                      onPointerMove={movePreviewDrag}
                      onPointerUp={endPreviewDrag}
                      onPointerCancel={endPreviewDrag}
                    >
                      <ClipScreen
                        project={project}
                        scene={scene}
                        timeMs={previewMs}
                        playing={previewPlaying}
                        muteAudio={trackView.muteAudio}
                      />
                      {stageHit && (
                        <>
                          <div
                            className="preview-edge-zone"
                            data-testid="preview-edge-in"
                            aria-hidden="true"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const hit = clipCovering(scene.videos, previewMs);
                              if (hit) beginPreviewDrag(e, hit, "in");
                            }}
                            onPointerMove={movePreviewDrag}
                            onPointerUp={endPreviewDrag}
                            onPointerCancel={endPreviewDrag}
                          />
                          <div
                            className="preview-edge-zone right"
                            data-testid="preview-edge-out"
                            aria-hidden="true"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              const hit = clipCovering(scene.videos, previewMs);
                              if (hit) beginPreviewDrag(e, hit, "out");
                            }}
                            onPointerMove={movePreviewDrag}
                            onPointerUp={endPreviewDrag}
                            onPointerCancel={endPreviewDrag}
                          />
                        </>
                      )}
                      {previewDrag && (
                        <div
                          className="preview-drag-hint"
                          data-testid="preview-drag-hint"
                          aria-hidden="true"
                        >
                          <span>
                            {previewDrag.mode === "move"
                              ? "拖动调整片段位置"
                              : previewDrag.mode === "in"
                                ? "拖动裁剪入点"
                                : "拖动裁剪出点"}
                          </span>
                          <b className="mono">{previewDrag.label}</b>
                        </div>
                      )}
                      <div className="scene-slate">
                        <span>
                          SCENE{" "}
                          {String(
                            project.scenes.findIndex((s) => s.id === sceneId) +
                              1,
                          ).padStart(2, "0")}
                        </span>
                        <strong>{scene.name}</strong>
                      </div>
                      <div
                        className={`preview-subtitle${subtitleVposClass(previewActiveSubs[0]?.style)}`}
                        data-testid="preview-subtitle"
                      >
                        {!trackView.hideSubtitles &&
                          previewActiveSubs.map((s) => (
                            <span key={s.id} style={subtitleTextStyle(s.style)}>
                              {subtitleLine(s.text, s.speaker, previewValues)}
                            </span>
                          ))}
                      </div>
                      {scene.choices.some((c) => c.atMs === previewMs) && (
                        <div className="preview-choice-hint">
                          <Diamond size={14} />
                          {renderText(
                            scene.choices.find((c) => c.atMs === previewMs)
                              ?.prompt ?? "",
                            previewValues,
                          ).text}
                          <small>选择点预览</small>
                        </div>
                      )}
                    </div>
                    <form
                      className={`visual-gen${visualBusy ? " is-busy" : ""}`}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void generateVisual("image");
                      }}
                    >
                      <label className="visual-gen-field">
                        <Sparkles size={14} />
                        <input
                          data-testid="visual-prompt"
                          aria-label="一句话画面"
                          placeholder="一句话描述要出现的画面，生成后会落到当前场景"
                          value={visualPrompt}
                          disabled={Boolean(visualBusy)}
                          onChange={(event) => setVisualPrompt(event.target.value)}
                        />
                      </label>
                      <div className="visual-gen-actions">
                        {visualBusy ? (
                          <>
                            <span className="visual-gen-status" data-testid="visual-status">
                              {visualBusy}
                            </span>
                            <button
                              type="button"
                              className="subtle"
                              data-testid="visual-cancel"
                              onClick={() => visualAbortRef.current?.abort("cancel")}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="submit"
                              className="subtle"
                              data-testid="visual-still"
                              title="生成一张静帧并放到当前场景"
                            >
                              静帧
                            </button>
                            <button
                              type="button"
                              className="primary"
                              data-testid="visual-video"
                              title="生成一小段视频并放到当前场景"
                              onClick={() => void generateVisual("video")}
                            >
                              视频
                            </button>
                          </>
                        )}
                      </div>
                      {!visualBusy && !visualApiReady(loadAiSettings()) && (
                        <button
                          type="button"
                          className="visual-gen-setup"
                          data-testid="visual-setup"
                          onClick={() => setWorkspace("ai")}
                        >
                          先去 AI 编排保存接口
                        </button>
                      )}
                    </form>
                    <div className="preview-controls">
                      <button
                        className="icon-btn"
                        aria-label={previewPlaying ? "暂停预览" : "播放预览"}
                        onClick={() => {
                          if (previewMs >= duration(scene)) setPreviewMs(0);
                          setPreviewPlaying((x) => !x);
                        }}
                      >
                        {previewPlaying ? (
                          <Pause size={17} />
                        ) : (
                          <Play size={17} />
                        )}
                      </button>
                      <span className="mono" data-testid="preview-time">
                        {time(previewMs)}
                      </span>
                      <input
                        type="range"
                        aria-label="预览位置"
                        min={0}
                        max={Math.max(1, duration(scene))}
                        value={Math.min(previewMs, duration(scene))}
                        onChange={(e) => {
                          setPreviewMs(Number(e.target.value));
                          setPreviewPlaying(false);
                        }}
                      />
                      <span className="muted mono">
                        {time(duration(scene))}
                      </span>
                      <span className="preview-mode">
                        {previewReal ? "真实媒体播放" : "演示播放"}
                      </span>
                    </div>
                  </section>
                  <Timeline
                    scene={scene}
                    project={project}
                    timeMs={previewMs}
                    selection={selection}
                    seek={(ms) => {
                      setPreviewMs(ms);
                      setPreviewPlaying(false);
                    }}
                    playing={previewPlaying}
                    onScrubStart={() => {
                      wasPlayingRef.current = previewPlaying;
                      setPreviewPlaying(false);
                    }}
                    onScrubEnd={() => {
                      if (wasPlayingRef.current) setPreviewPlaying(true);
                      wasPlayingRef.current = false;
                    }}
                    select={select}
                    edit={edit}
                    tools={{
                      undo: undoEdit,
                      redo: redoEdit,
                      canUndo: history.canUndo,
                      canRedo: history.canRedo,
                      split: splitClip,
                      duplicate: duplicateSelectedClip,
                      remove: removeSelectedClip,
                      // 向左 / 向右裁剪与 Q / W 走同一条命令通道，不存在第二份实现。
                      trimIn: () => runTimelineCommand("crop-in"),
                      trimOut: () => runTimelineCommand("crop-out"),
                      // 停用 / 启用片段：菜单项与 V 键共用同一份实现。
                      toggleDisabled: toggleSelectedDisabled,
                      toggleDisabledFor: toggleClipDisabledFor,
                    }}
                    track={trackView}
                    onToggleTrack={toggleTrack}
                    playFrom={(ms) => {
                      // 与预览播放按钮一致：定位后继续播放。
                      setPreviewMs(ms);
                      setPreviewPlaying(true);
                    }}
                    addChoice={addChoice}
                    addSubtitle={addSubtitle}
                    notify={notify}
                    range={previewRange}
                    onRangeIn={setRangeIn}
                    onRangeOut={setRangeOut}
                    onRangeClear={clearRange}
                    clipboard={{
                      kind: clipboard?.kind ?? null,
                      hasProps: propClipboard !== null,
                      copy: copyClip,
                      cut: cutClip,
                      paste: pasteClipboardClip,
                      copyProps: copyClipProps,
                      pasteProps: pasteClipProps,
                      rippleDelete: rippleDeleteClip,
                    }}
                  />
                  <div className="story-strip">
                    <span>
                      <GitBranch size={14} />
                      故事结构
                    </span>
                    {project.scenes.map((s) => (
                      <button
                        className={s.id === sceneId ? "active" : ""}
                        key={s.id}
                        onClick={() => goScene(s.id)}
                      >
                        {project.entry === s.id && <Flag size={11} />} {s.name}
                        {s.completion.type === "ending" && (
                          <small>{s.completion.text}</small>
                        )}
                      </button>
                    ))}
                    <button
                      className="text-btn"
                      onClick={() => setWorkspace("graph")}
                    >
                      查看剧情图
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </>
              ) : (
                <section className="editor-empty panel">
                  <span className="empty-icon">
                    <Clapperboard size={36} />
                  </span>
                  <h2>你的故事还没有第一个镜头</h2>
                  <p>
                    创建一个场景，然后从左侧素材库添加演示素材。
                    <br />
                    你可以编辑字幕、设置选择点，再连接不同结局。
                  </p>
                  <button className="primary" onClick={addScene}>
                    <Plus size={16} />
                    新增场景
                  </button>
                </section>
              )}
              {issuesOpen && issuesPanel}
                </>
              )}
            </main>
            <Inspector
              project={project}
              scene={scene}
              selection={selection}
              edit={edit}
              select={select}
              goScene={goScene}
              notify={notify}
            />
          </div>
          <footer className="editor-status">
            <span>
              <span className="local-dot" />
              浏览器本地原型 <span className="status-separator">|</span>
              {saveError || storageError || "模拟媒体 · 编辑数据与试玩状态独立"}
            </span>
            <button
              className="text-btn"
              onClick={() => setIssuesOpen((x) => !x)}
            >
              {blocks.length ? (
                <>
                  <TriangleAlert size={12} />
                  {blocks.length} 个阻断
                </>
              ) : issues.some((issue) => issue.severity === "warning") ? (
                <>
                  <TriangleAlert size={12} />
                  {issues.filter((issue) => issue.severity === "warning").length} 个警告
                </>
              ) : (
                <>
                  <Check size={12} />
                  检查通过
                </>
              )}
              <ChevronDown size={12} />
            </button>
          </footer>
          {assetMenu &&
            (() => {
              const a = project.assets.find(
                (x) => x.id === assetMenu.assetId,
              );
              if (!a) return null;
              return (
                <ContextMenu
                  x={assetMenu.x}
                  y={assetMenu.y}
                  label="素材操作"
                  restoreFocusTo={assetMenu.trigger}
                  onClose={() => setAssetMenu(null)}
                  items={assetMenuItems({
                    asset: a,
                    onAddToScene: () => addAsset(a),
                  })}
                />
              );
            })()}
        </>
      )}
      {modal === "create" && (
        <Modal
          title="创建新项目"
          subtitle="给故事起一个名字，从空白场景开始。"
          onClose={closeCreateModal}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label="项目名称">
              <input
                autoFocus
                aria-label="项目名称"
                placeholder="例如：夜晚的来信"
                value={name}
                maxLength={60}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError("");
                }}
              />
              {nameError && <small className="error">{nameError}</small>}
            </Field>
            <div className="create-info">
              <Film size={21} />
              <div>
                <strong>空白项目 · 16:9</strong>
                <small>从零开始：导入你的视频与音频，编排第一个场景。</small>
              </div>
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="subtle"
                onClick={closeCreateModal}
              >
                取消
              </button>
              <button type="submit" className="primary">
                创建项目 <ArrowRight size={15} />
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "rename" && renameTarget && (
        <Modal
          title="重命名与描述"
          subtitle="用一个清晰的名字和一句话，标记这段故事。"
          onClose={() => {
            setModal(null);
            setRenameTarget(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmProjectRename();
            }}
          >
            <Field label="项目名称">
              <input
                autoFocus
                aria-label="项目名称"
                placeholder="例如：夜晚的来信"
                value={name}
                maxLength={60}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError("");
                }}
              />
              {nameError && <small className="error">{nameError}</small>}
            </Field>
            <Field label="项目描述（可选）">
              <textarea
                aria-label="项目描述"
                placeholder="一句话说明这个故事，会显示在首页卡片上。"
                value={renameDesc}
                maxLength={120}
                rows={2}
                onChange={(e) => setRenameDesc(e.target.value)}
              />
            </Field>
            <div className="modal-actions">
              <button
                type="button"
                className="subtle"
                onClick={() => {
                  setModal(null);
                  setRenameTarget(null);
                }}
              >
                取消
              </button>
              <button type="submit" className="primary">
                保存名称 <ArrowRight size={15} />
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "shortcuts" && (
        <Modal
          title="快捷键速查"
          subtitle="与剪映对齐的时间轴操作习惯；按 ? 随时呼出本表。"
          wide
          onClose={() => setModal(null)}
        >
          <div className="shortcut-grid" data-testid="shortcuts-modal">
            <section>
              <h4>时间轴</h4>
              <ul>
                <li><kbd>空格</kbd>播放 / 暂停预览</li>
                <li><kbd>Q</kbd>向左裁剪（入点 / 起点到播放头）</li>
                <li><kbd>W</kbd>向右裁剪（出点 / 终点到播放头）</li>
                <li><kbd>Ctrl/Cmd + B</kbd>在播放头处分割片段</li>
                <li><kbd>Ctrl/Cmd + D</kbd>克隆选中片段</li>
                <li><kbd>Ctrl/Cmd + C</kbd>复制选中片段</li>
                <li><kbd>Ctrl/Cmd + X</kbd>剪切选中片段（复制并删除）</li>
                <li><kbd>Ctrl/Cmd + V</kbd>粘贴到播放头</li>
                <li><kbd>Ctrl/Cmd + Shift + C / V</kbd>复制 / 粘贴音频属性（音量）</li>
                <li><kbd>Delete / Backspace</kbd>删除选中片段（保留空隙）</li>
                <li><kbd>Shift + Delete</kbd>波纹删除（后续片段左移闭合空隙）</li>
                <li><kbd>← / →</kbd>微移 33ms（约一帧）</li>
                <li><kbd>Shift + ← / →</kbd>微移 1 秒</li>
                <li><kbd>Home / End</kbd>跳到场景首 / 尾</li>
                <li><kbd>Ctrl/Cmd + Z</kbd>撤销</li>
                <li><kbd>Ctrl/Cmd + Y</kbd>重做</li>
              </ul>
            </section>
            <section>
              <h4>剧情图</h4>
              <ul>
                <li><kbd>Ctrl/Cmd + 滚轮</kbd>以光标为中心缩放</li>
                <li><kbd>滚轮</kbd>上下平移</li>
                <li><kbd>Shift + 滚轮</kbd>左右平移</li>
                <li><kbd>拖拽空白</kbd>平移画布</li>
                <li><kbd>拖拽节点</kbd>移动场景</li>
                <li><kbd>拖拽分支端口</kbd>连接到目标场景</li>
              </ul>
            </section>
            <section>
              <h4>通用</h4>
              <ul>
                <li><kbd>?</kbd>呼出 / 关闭本速查表</li>
                <li><kbd>Esc</kbd>关闭弹层与菜单</li>
              </ul>
            </section>
          </div>
        </Modal>
      )}
      {modal === "variables" && project && (
        <Modal
          title="变量与状态"
          subtitle="配置项目初值，分支通过稳定 ID 引用变量。"
          wide
          onClose={() => setModal(null)}
        >
          <div className="var-toolbar">
            <Field label="筛选变量">
              <input
                aria-label="筛选变量"
                placeholder="按名称 / 描述 / 分组筛选…"
                value={varFilter}
                onChange={(e) => setVarFilter(e.target.value)}
              />
            </Field>
            <div className="var-group-chips" role="group" aria-label="分组快速筛选">
              <button
                type="button"
                className={`chip ${varGroupFilter === "all" ? "active" : ""}`}
                aria-pressed={varGroupFilter === "all"}
                onClick={() => setVarGroupFilter("all")}
              >
                全部
              </button>
              {varGroupNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`chip ${varGroupFilter === name ? "active" : ""}`}
                  aria-pressed={varGroupFilter === name}
                  onClick={() => setVarGroupFilter(name)}
                >
                  {name}
                </button>
              ))}
              {hasUngrouped && (
                <button
                  type="button"
                  className={`chip ${varGroupFilter === "__none__" ? "active" : ""}`}
                  aria-pressed={varGroupFilter === "__none__"}
                  onClick={() => setVarGroupFilter("__none__")}
                >
                  未分组
                </button>
              )}
            </div>
          </div>
          <datalist id="var-group-options">
            {varGroupNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {!varBuckets.length ? (
            <div className="empty-small">
              {allVars.length
                ? "没有符合条件的变量。"
                : "还没有变量，先在下方新增一个。"}
            </div>
          ) : (
            varBuckets.map((bucket) => (
              <section className="var-group" key={bucket.key}>
                <div className="var-group-head" data-testid={`var-group-${bucket.key}`}>
                  <span>{bucket.label}</span>
                  <small>{bucket.vars.length} 个</small>
                </div>
                <div
                  className={`variable-table ${varActive ? "has-now" : ""}`}
                >
                  <div className="variable-table-head">
                    <span>变量名称</span>
                    <span>类型</span>
                    <span>项目初值</span>
                    {varActive && <span>当前值</span>}
                    <span>描述</span>
                    <span>分组</span>
                    <span />
                  </div>
                  {bucket.vars.map((v) => (
                    <div className="variable-table-row" key={v.id}>
                      <Text
                        label={`${v.name}变量名称`}
                        value={v.name}
                        nonempty
                        onChange={(name) =>
                          edit((p) => {
                            p.variables.find((x) => x.id === v.id)!.name = name;
                          })
                        }
                      />
                      <span className={`type-badge ${v.type}`}>{v.type}</span>
                      <ValueInput
                        label={`${v.name}初值`}
                        variable={v}
                        value={v.initial}
                        change={(value) =>
                          edit((p) => {
                            p.variables.find((x) => x.id === v.id)!.initial =
                              value;
                          })
                        }
                      />
                      {varActive && (
                        <code
                          className="runtime-value"
                          data-testid={`now-${v.id}`}
                        >
                          {run?.values[v.id] === undefined
                            ? "—"
                            : String(run.values[v.id])}
                        </code>
                      )}
                      <Text
                        label={`${v.name}描述`}
                        value={v.desc ?? ""}
                        onChange={(text) => {
                          const next = text.trim();
                          edit((p) => {
                            const target = p.variables.find(
                              (x) => x.id === v.id,
                            )!;
                            if (next) target.desc = next;
                            else delete target.desc;
                          });
                        }}
                      />
                      <GroupField
                        label={`${v.name}分组`}
                        value={v.group ?? ""}
                        onChange={(group) =>
                          edit((p) => {
                            const target = p.variables.find(
                              (x) => x.id === v.id,
                            )!;
                            if (group) target.group = group;
                            else delete target.group;
                          })
                        }
                      />
                      <button
                        className="icon-btn danger"
                        aria-label={`删除变量 ${v.name}`}
                        onClick={() => {
                          const refs = references(project, v.id);
                          if (refs.length) {
                            setVarError(
                              `不能删除「${v.name}」：仍被 ${refs.join("、")} 引用。请先清除条件及变量操作。`,
                            );
                            return;
                          }
                          edit((p) => {
                            p.variables = p.variables.filter(
                              (x) => x.id !== v.id,
                            );
                          });
                          setVarError("");
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
          {varError && (
            <div role="alert" className="error-banner">
              {varError}
            </div>
          )}
          <form
            className="new-variable"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newVarName.trim()) {
                setVarError("新增变量名称不能为空。");
                return;
              }
              if (project.variables.some((v) => v.name === newVarName.trim())) {
                setVarError("变量名称已存在，请使用不同名称。");
                return;
              }
              const group = newVarGroup.trim();
              const desc = newVarDesc.trim();
              edit((p) =>
                p.variables.push({
                  id: uid("var"),
                  name: newVarName.trim(),
                  type: newVarType,
                  initial: newVarType === "number" ? 0 : false,
                  ...(desc ? { desc } : {}),
                  ...(group ? { group } : {}),
                }),
              );
              setNewVarName("");
              setNewVarDesc("");
              setNewVarGroup("");
              setVarError("");
            }}
          >
            <Field label="新增变量名称">
              <input
                aria-label="新增变量名称"
                value={newVarName}
                placeholder="例如：信任度"
                onChange={(e) => setNewVarName(e.target.value)}
              />
            </Field>
            <Field label="变量类型">
              <select
                value={newVarType}
                onChange={(e) =>
                  setNewVarType(e.target.value as "number" | "boolean")
                }
              >
                <option value="number">number · 数值</option>
                <option value="boolean">boolean · 布尔</option>
              </select>
            </Field>
            <Field label="新增变量描述">
              <input
                aria-label="新增变量描述"
                value={newVarDesc}
                placeholder="选填"
                onChange={(e) => setNewVarDesc(e.target.value)}
              />
            </Field>
            <Field label="新增变量分组">
              <input
                list="var-group-options"
                aria-label="新增变量分组"
                value={newVarGroup}
                placeholder="选填 · 可自由输入"
                onChange={(e) => setNewVarGroup(e.target.value)}
              />
            </Field>
            <button type="submit" className="primary">
              <Plus size={14} />
              新增变量
            </button>
          </form>
          <div className="info-note">
            数值需要有限数字；布尔只接受 true /
            false。新试玩从项目初值开始，运行值不会覆盖初值。
          </div>
          <div className="modal-actions">
            <button className="primary" onClick={() => setModal(null)}>
              完成
            </button>
          </div>
        </Modal>
      )}
      {modal === "export" && project && (
        <Modal
          title="导出原型项目"
          subtitle="检查故事结构，下载可供评审和备份的项目数据。"
          wide
          onClose={() => setModal(null)}
        >
          <div className="export-steps">
            <span className="active">
              <i>1</i>检查项目
            </span>
            <ChevronRight size={15} />
            <span className="active">
              <i>2</i>确认摘要
            </span>
            <ChevronRight size={15} />
            <span className={downloaded ? "active" : ""}>
              <i>3</i>下载 JSON
            </span>
          </div>
          <div
            className={`export-check ${blocks.length ? "warning" : "success"}`}
          >
            {blocks.length ? (
              <TriangleAlert size={23} />
            ) : (
              <CheckCircle2 size={23} />
            )}
            <div>
              <strong>
                {blocks.length
                  ? `${blocks.length} 个阻断问题，需要修复后才能完整试玩`
                  : "结构检查通过"}
              </strong>
              <p>
                {issues.filter((i) => i.severity === "warning").length} 个警告 ·
                可下载原型 JSON 保留当前编辑数据
              </p>
            </div>
            <button
              className="subtle"
              onClick={() => {
                setModal(null);
                setIssuesOpen(true);
              }}
            >
              查看检查
            </button>
          </div>
          <div className="export-summary">
            <div>
              <span>项目</span>
              <strong>{project.name}</strong>
            </div>
            <div>
              <span>场景 / 选择点</span>
              <strong>
                {project.scenes.length} /{" "}
                {project.scenes.reduce((n, s) => n + s.choices.length, 0)}
              </strong>
            </div>
            <div>
              <span>素材 / 变量</span>
              <strong>
                {project.assets.length} / {project.variables.length}
              </strong>
            </div>
            <div>
              <span>编辑状态</span>
              <strong>
                {dirty
                  ? "未保存编辑（将包含在下载中）"
                  : `已保存 · 修订 ${project.revision}`}
              </strong>
            </div>
          </div>
          <div className="export-scope">
            <Download size={20} />
            <div>
              <strong>本轮交付：原型项目 JSON</strong>
              <p>
                包含场景、时间轴、分支与变量配置，格式为 storycut-prototype/1。
                <br />
                「下载可玩页面」会生成一份单页 HTML，嵌入当前媒体，打开即可试玩。
                <br />
                本轮没有生成正式 Web
                游戏发布包，不包含真实媒体文件或独立播放器。
              </p>
            </div>
          </div>
          <label className="export-option">
            <input
              type="checkbox"
              checked={backupMedia}
              onChange={(e) => setBackupMedia(e.target.checked)}
              data-testid="backup-media-toggle"
            />
            <span>
              <strong>包含媒体本体（完整备份）</strong>
              <small>
                {backupBytes === null
                  ? "正在统计本地媒体体积…"
                  : backupBytes === 0
                    ? "当前项目没有本地导入的媒体；演示素材不包含媒体文件。"
                    : `将打包约 ${(backupBytes / 1048576).toFixed(1)} MB 媒体，可在其他浏览器导入恢复。`}
              </small>
            </span>
          </label>
          {downloaded && (
            <p className="download-status" role="status">
              <CheckCircle2 size={16} />
              原型 JSON 已生成并已发起浏览器下载，请在浏览器下载列表确认。
            </p>
          )}
          <div className="modal-actions">
            <button className="subtle" onClick={() => setModal(null)}>
              返回编辑
            </button>
            <button
              className="subtle"
              data-testid="download-playable"
              disabled={packing}
              onClick={() => void downloadPlayable(project)}
            >
              下载可玩页面
            </button>
            <button
              className="primary"
              disabled={packing}
              onClick={() => {
                if (backupMedia) void downloadBackup(project);
                else {
                  downloadJSON(project);
                  setDownloaded(true);
                }
              }}
            >
              <Download size={15} />
              {packing
                ? "打包中…"
                : backupMedia
                  ? "下载完整备份"
                  : "下载原型项目 JSON"}
            </button>
          </div>
        </Modal>
      )}
      {modal === "reset" && (
        <Modal
          title="重置内置演示项目"
          subtitle="恢复《示例影游》的默认素材、字幕、变量与全部分支结构。"
          onClose={() => setModal(null)}
        >
          <div className="info-note">
            此操作会替换内置演示项目的当前编辑记录，其他新建项目保留。需要留存修改时，请先下载原型
            JSON。
          </div>
          <div className="modal-actions">
            <button className="subtle" onClick={() => setModal(null)}>
              取消
            </button>
            <button className="primary" onClick={resetDemo}>
              <RotateCcw size={14} />
              恢复演示初始数据
            </button>
          </div>
        </Modal>
      )}
      {tileEntry && (
        <Modal
          title={tileEntry.label}
          subtitle="打开最近项目进入该功能区，或新建一个项目。"
          onClose={() => setTileEntry(null)}
        >
          <div className="tile-entry-actions" data-testid="tile-entry-dialog">
            <button
              className="primary full"
              data-testid="tile-entry-open-recent"
              onClick={openRecentForTile}
            >
              打开「{tileEntry.recent.name}」并进入{tileEntry.label}
            </button>
            <button
              className="full"
              data-testid="tile-entry-create"
              onClick={() => {
                const { type } = tileEntry;
                setName("");
                setNameError("");
                setTileEntry(null);
                setCreateLanding(type);
                setModal("create");
              }}
            >
              新建项目并进入
            </button>
          </div>
        </Modal>
      )}
      {savesDialog && (
        <Modal
          title={
            savesDialog === "save"
              ? "存档"
              : savesDialog === "continue"
                ? "继续游戏"
                : "读档"
          }
          subtitle={
            savesDialog === "save"
              ? "每个项目 3 个手动槽位；覆盖已占用的槽位需要确认。"
              : savesDialog === "continue"
                ? "选择一个存档从恢复点继续；恢复后为暂停，确认现场后手动继续。"
                : "读档后恢复为暂停，确认现场后手动继续。"
          }
          onClose={() => setSavesDialog(null)}
        >
          {savesError && <div className="error-banner">{savesError}</div>}
          <div className="save-slots">
            {Array.from({ length: RUN_MANUAL_SLOTS }, (_, slot) => {
              const filled = runSaves.find((s) => s.slot === slot);
              const sceneName = filled
                ? (runProject?.scenes.find(
                    (s) => s.id === filled.run.sceneId,
                  )?.name ?? "场景已不在当前项目")
                : "";
              return (
                <div
                  key={slot}
                  className={`save-slot${filled ? "" : " empty"}`}
                  data-testid={`save-slot-${slot}`}
                >
                  <div className="save-slot-info">
                    <b>槽位 {slot + 1}</b>
                    {filled ? (
                      <>
                        <small>{new Date(filled.savedAt).toLocaleString()}</small>
                        <small>场景：{sceneName}</small>
                      </>
                    ) : (
                      <small>空槽位</small>
                    )}
                  </div>
                  <div className="save-slot-actions">
                    {savesDialog === "save" ? (
                      overwriteSlot === slot ? (
                        <>
                          <small>确认覆盖槽位 {slot + 1}？</small>
                          <button
                            className="primary"
                            onClick={() => saveToSlot(slot)}
                          >
                            确认覆盖
                          </button>
                          <button
                            className="subtle"
                            onClick={() => setOverwriteSlot(null)}
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          className="primary"
                          disabled={!canSaveRun}
                          onClick={() =>
                            filled ? setOverwriteSlot(slot) : saveToSlot(slot)
                          }
                        >
                          {filled ? "覆盖存档" : "存到这里"}
                        </button>
                      )
                    ) : (
                      <button
                        className="primary"
                        disabled={!filled}
                        onClick={() => filled && loadFromSlot(filled)}
                      >
                        {savesDialog === "continue" ? "从这里继续" : "读这个档"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {/* 检查点 AUTO 槽（首页继续游戏浮层专属）：有快照才显示，不占手动槽。 */}
            {savesDialog === "continue" &&
              (() => {
                const auto = runSaves.find(
                  (s) => s.slot === RUN_AUTO_SAVE_SLOT,
                );
                if (!auto) return null;
                const sceneName =
                  runProject?.scenes.find((s) => s.id === auto.run.sceneId)
                    ?.name ?? "场景已不在当前项目";
                return (
                  <div className="save-slot" data-testid="save-slot-auto">
                    <div className="save-slot-info">
                      <b>检查点</b>
                      <small>{new Date(auto.savedAt).toLocaleString()}</small>
                      <small>场景：{sceneName}</small>
                    </div>
                    <div className="save-slot-actions">
                      <button
                        className="primary"
                        onClick={() => loadFromSlot(auto)}
                      >
                        从这里继续
                      </button>
                    </div>
                  </div>
                );
              })()}
          </div>
        </Modal>
      )}
      {removing && (
        <Modal
          title="删除素材记录"
          subtitle="删除后需要重新导入文件才能恢复该条目。"
          onClose={() => setRemoving(null)}
        >
          <div className="info-note">
            将从素材库移除「{removing.name}」
            {removing.source ? `（来源文件 ${removing.source}）` : ""}
            。当前没有任何场景引用它。已保存的原型 JSON 不受影响，可另行备份。
          </div>
          <div className="modal-actions">
            <button className="subtle" onClick={() => setRemoving(null)}>
              取消
            </button>
            <button className="primary" onClick={confirmRemove}>
              <Trash2 size={14} />
              确认删除
            </button>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} />
          {toast}
          <button
            className="icon-btn"
            aria-label="关闭提示"
            onClick={() => setToast("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
