export type Value = number | boolean;
export type Var = {
  id: string;
  name: string;
  type: "number" | "boolean";
  initial: Value;
  /** 可选说明，仅用于面板展示与筛选；不进入校验必填路径。 */
  desc?: string;
  /** 可选分组名；空值在面板中归入「未分组」。 */
  group?: string;
};
export type Op = "eq" | "gt" | "gte" | "lt" | "lte";
/** 单条比较。旧工程里的条件都是这个形状。 */
export type Compare = { variableId: string; op: Op; value: Value };
/** 单条比较，或 all / any / not 组合。组合里每一层仍是 Condition。 */
export type Condition =
  | Compare
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };
export function isCompare(c: Condition): c is Compare {
  return "variableId" in c;
}
export function conditionVariableIds(c: Condition | null | undefined): string[] {
  if (!c) return [];
  if (isCompare(c)) return [c.variableId];
  if ("all" in c) return c.all.flatMap((item) => conditionVariableIds(item));
  if ("any" in c) return c.any.flatMap((item) => conditionVariableIds(item));
  return conditionVariableIds(c.not);
}
export type Action = {
  id: string;
  variableId: string;
  op: "set" | "add";
  value: Value;
};
export type Branch = {
  id: string;
  text: string;
  target: string | null;
  condition: Condition | null;
  actions: Action[];
  /**
   * 软选择：提交后留在当前场景，选择点记为已消耗，播放继续。
   * 为 true 时可以不填目标；即便填了目标也不会跳转。
   */
  stay?: boolean;
};
export type Choice = {
  id: string;
  atMs: number;
  prompt: string;
  branches: Branch[];
  /**
   * 倒计时（毫秒）。缺省或 ≤0 表示一直等待。时间到自动提交
   * timeoutBranchId；未指定或该选项当时不可用时，提交第一条可用选项。
   * 后台标签页暂停计时，读档后从头再计。
   */
  timeoutMs?: number;
  /** 超时默认提交的选项 id。 */
  timeoutBranchId?: string;
};
/** 播放完成的条件跳转：按顺序匹配，命中第一条可用条件即跳。 */
export type SwitchCase = {
  id: string;
  condition: Compare;
  target: string | null;
};
/**
 * 内置演示场景插画的艺术键（含通用短演示用到的键；audio 为音频素材插画）；
 * 本地导入素材没有对应的内置插画。
 */
export type ArtKey =
  | "fog"
  | "desk"
  | "sign"
  | "hall"
  | "stairs"
  | "fourth"
  | "room"
  | "night"
  | "dawnlobby"
  | "bus"
  | "dawn"
  | "black"
  | "audio";
export type Asset = {
  id: string;
  name: string;
  /**
   * 素材类型：视频 / 音频 / 图片。图片可以当视频轨上的静止画面
   * （durationMs 恒为 0，停帧时长写在片段的 outMs 上），也可以做首页底图。
   */
  type: "video" | "audio" | "image";
  durationMs: number;
  /** 内置演示素材的插画键；本地导入素材该字段为空，改用占位插画。 */
  art?: ArtKey;
  /** 本地导入视频的小尺寸 JPEG 缩略图（dataURL，高度 ≤ 180）。 */
  thumb?: string;
  /** 本地导入素材的来源文件名，重命名后仍保留，用于标注播放来源。 */
  source?: string;
};
/**
 * 片段级「停用」标记（对齐剪映「停用片段」）：停用后仍占轨、仍参与重叠校验，
 * 但播放与预览跳过它（视频落到黑场占位、字幕不显示、音频不发声）。
 * 可选字段：旧数据没有它时按「启用」处理，加载不受影响。
 */
export type Video = {
  id: string;
  assetId: string;
  /** 片段在场景时间轴上的绝对起点：自由摆放模型允许空隙、禁止重叠。 */
  startMs: number;
  inMs: number;
  outMs: number;
  /** 画面淡入毫秒。缺省 0。 */
  fadeInMs?: number;
  /** 画面淡出毫秒。缺省 0。 */
  fadeOutMs?: number;
  /** 停用：仍占轨、仍参与重叠校验，但播放 / 预览跳过（显示黑场占位）。 */
  disabled?: boolean;
  /**
   * 静音（「分离音频」的伴生标记）：画面照常播放，但 <video> 元素不再出声——
   * 原音轨改由分离出的同窗口音频片段在音频泳道上发声。可选字段：旧数据没有
   * 它时按「有声」处理；本任务不提供「取消静音」入口，还原用撤销。
   */
  muted?: boolean;
};
/** 字幕可选用的系统字体栈键（SUBTITLE_FONT_STACKS 的 key）。 */
export type SubtitleFontKey = "sans" | "hei" | "song" | "kai" | "fang" | "mono";
/**
 * 系统字体栈（版权红线：只引用用户系统已有的字体名，绝不打包 / 外链字体文件）。
 * 每项为「Windows 主选 → macOS 备选 → 通用兜底」的 CSS font-family 串，
 * Chrome / Edge 下直接可用。
 */
export const SUBTITLE_FONT_STACKS: Record<SubtitleFontKey, string> = {
  sans: `system-ui, "Microsoft YaHei", "PingFang SC", sans-serif`,
  hei: `"SimHei", "Microsoft YaHei", "Heiti SC", sans-serif`,
  song: `"SimSun", "Songti SC", "Noto Serif CJK SC", serif`,
  kai: `"KaiTi", "STKaiti", "Kaiti SC", serif`,
  fang: `"FangSong", "STFangsong", "Fangsong SC", serif`,
  mono: `Consolas, "Courier New", monospace`,
};
/**
 * 字幕基础样式（参照剪映字幕面板的子集）：全部字段可选，缺省即现状默认外观
 * （预览 15px / 试玩 16px、居中、底部、无描边）。style 整体缺省 = 完全现状。
 */
export type SubtitleStyle = {
  /** 字体栈键，缺省继承现状界面字体。 */
  fontFamily?: SubtitleFontKey;
  /** 字号 px，12–72（Inspector 输入侧钳制），缺省现状。 */
  size?: number;
  /** 文字颜色（hex），缺省现状。 */
  color?: string;
  /** 描边颜色（hex）；有值即启用描边（渲染为八向 text-shadow）。 */
  strokeColor?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** 水平对齐，缺省 center。 */
  align?: "left" | "center" | "right";
  /** 垂直位置，缺省 bottom。 */
  vpos?: "top" | "middle" | "bottom";
};
export type Subtitle = {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  /** 停用：仍占轨、仍参与重叠校验，但预览不显示该字幕。 */
  disabled?: boolean;
  /** 基础样式（可选）：预览与试玩共用同一套渲染。 */
  style?: SubtitleStyle;
  /** 说话人（可选）：有值时在字幕上方显示名牌，旁白留空即可。 */
  speaker?: string;
};
export type Audio = {
  id: string;
  assetId: string;
  startMs: number;
  inMs: number;
  outMs: number;
  volume: number;
  /** 淡入毫秒。缺省 0，从片段起点线性抬到 volume。 */
  fadeInMs?: number;
  /** 淡出毫秒。缺省 0，在片段结束前线性收到 0。 */
  fadeOutMs?: number;
  /**
   * 跨场景延续：选择跳转时若这段声音还没播完，下个没有自身音频的场景接着放。
   * 下个场景自己有音频，或这段的出点已到，则停止。
   */
  bridge?: boolean;
  /** 停用：仍占轨、仍参与重叠校验，但播放静音（真实媒体不发声）。 */
  disabled?: boolean;
  /**
   * 泳道号（0 起始，对应 A1–A4）。缺省时按 startMs 排序 first-fit 自动推导
   * （见 clipOps 的 `assignAudioLanes`）；手动拖拽松手后固化为显式值。
   * 旧记录没有它也能加载，加载后由推导兜底渲染。
   */
  lane?: number;
};
export type Scene = {
  id: string;
  name: string;
  /** 可选章节名。场景列表按它分组；空则留在「未分章」。 */
  chapter?: string;
  /**
   * 场景插画键：内置演示插画，或新建场景使用的中性「本地素材」占位插画
   * （`"media"`，由 SceneArt 渲染拍板板占位图）；本地导入素材没有内置插画。
   */
  art: ArtKey | "media";
  /** 可选场景描述，trim 后可空；仅供展示，不进入校验必填路径。 */
  desc?: string;
  /** 可选自定义封面（高度受限 JPEG dataURL）；有值时优先于内置插画。 */
  thumb?: string;
  videos: Video[];
  subtitles: Subtitle[];
  audios: Audio[];
  choices: Choice[];
  /** 开场黑场淡入（毫秒）。缺省 0 = 硬切。只影响试玩画面，不改变时间轴。 */
  fadeInMs?: number;
  /**
   * 结局旅程回顾配置（FR-021，原型线自身形态）：showChoices 控制列出选择序列；
   * variableIds 指定展示终值的变量。未配置的结局行为与现状完全一致。
   */
  completion:
    | {
        type: "ending";
        text: string;
        recap?: { showChoices?: boolean; variableIds?: string[] };
        /**
         * 结局图鉴登记（首页板块二期，§3.2③）：三字段均可空，**未登记 gallery
         * 的结局不进图鉴**（创作者控制图鉴范围）。图鉴 ID 直接用场景 id。
         */
        gallery?: {
          /** 图鉴标题；缺省回退场景名。 */
          title?: string;
          /** 一句话简介；仅已达成时显示。 */
          desc?: string;
          /** 未达成悬念提示；缺省「尚未到达」。 */
          hint?: string;
        };
      }
      | { type: "jump"; target: string | null }
      | {
          type: "switch";
          /** 按书写顺序匹配，命中即跳。 */
          cases: SwitchCase[];
          /** 没有任何条件命中时的去处；null 表示当时报运行错误。 */
          elseTarget: string | null;
        };
};
/** 图片放上视频轨时的默认停帧时长。 */
export const STILL_DEFAULT_MS = 5000;
/** 图片没有源时长，时间轴上最多把静止画面拉到 10 分钟。 */
export const STILL_MAX_MS = 10 * 60 * 1000;
/** 画面片段出点上限。视频受素材时长约束；图片用 STILL_MAX_MS。 */
export function visualOutLimit(
  asset: { type: string; durationMs: number } | undefined,
  fallback: number,
) {
  if (asset?.type === "image") return STILL_MAX_MS;
  return asset?.durationMs ?? fallback;
}
/**
 * 首页交互行为的六种类型（原菜单项 / 热区共用枚举；菜单模式移除后由
 * HomeHotspot 独立持有，六种行为语义不变）：
 * - start：开始游戏（走前导链后进入口场景）；
 * - continue：一键继续——取本项目全部存档槽（手动 0-2 + AUTO 检查点 3）中
 *   savedAt 最新的一条直接恢复，无存档置灰；
 * - load：读取存档——打开存档槽浮层手动选槽；
 * - settings / credits / gallery：设置、制作名单、结局图鉴（二期）。
 */
export type HotspotType =
  | "start"
  | "continue"
  | "load"
  | "settings"
  | "credits"
  | "gallery";
/**
 * 首页点击行为（热区点击 → App 分流的最小载荷）：热区字段的子集，
 * id / text 用于事件记录与日志。
 */
export type HomeTrigger = {
  id: string;
  type: HotspotType;
  text: string;
  actions?: Action[];
};
/**
 * 影游首页图像映射热区（图像映射是首页唯一形态）：底图上的一块透明交互区。
 * 条件 / 动作复用既有的 Condition / Action 机制，门控置灰原样生效，
 * 「区域」由归一化矩形表达。
 */
export type HomeHotspot = {
  id: string;
  /** 行为类型（六种全支持）。 */
  type: HotspotType;
  /** 无障碍名；「显示文字」开启时同时渲染为热区内的可见文字。 */
  label: string;
  /**
   * 是否在热区内渲染 label 文字（小型半透明底条，保证设计图无文字时热区
   * 可辨识）；缺省 true，false = 纯透明热区。
   */
  showLabel?: boolean;
  /** 归一化矩形（相对底图自然尺寸，0-1）。 */
  rect: { x: number; y: number; w: number; h: number };
  /** 可见条件（复用 Condition）；不满足则热区不渲染。 */
  visible?: Condition | null;
  /** 可用条件（不满足置灰不可点，复用 enabled()）。 */
  enabled?: Condition | null;
  /** 点击时执行的变量操作（复用 Action）。 */
  actions?: Action[];
};
/**
 * 读存档 / 设置面板的「部件区域」类型（三期可设计面板）：面板皮肤图上圈出的
 * 一块区域，运行时按 kind 渲染对应动态部件或行为。
 */
export type PanelRegionKind =
  | "back" // 返回首页
  | "slot-0" // 读档面板槽位 1
  | "slot-1" // 读档面板槽位 2
  | "slot-2" // 读档面板槽位 3
  | "slot-auto" // 检查点 AUTO 槽
  | "volume" // 设置面板主音量滑杆区
  | "toggle-subtitles" // 设置面板字幕开关区
  | "reserved" // 预留（渲染灰字「即将推出」）
  | "deco"; // 纯装饰
/** 面板皮肤上的一块部件区域：归一化矩形（相对皮肤图自然尺寸，0-1）。 */
export type PanelRegion = {
  id: string;
  kind: PanelRegionKind;
  rect: { x: number; y: number; w: number; h: number };
};
/** 面板皮肤：底图 + 部件区域集合（与区域绑定为整体，缺一回落默认浮层）。 */
export type PanelSkin = {
  imageAssetId?: string | null;
  regions: PanelRegion[];
};
/**
 * 影游首页配置（项目内一等公民，`Project.home` 可选）：缺省（home 整体缺省）
 * = 无首页，试玩保持现状直插入口场景。首页唯一形态是图像映射：自制美术图为
 * 底图（imageAssetId 引用素材；素材无真实文件但带插画键时以 SceneArt 插画
 * 铺底），热区即菜单。背景音乐引用项目既有素材（mediaStore 提供 blob URL，
 * 与片段同一播放链路）。
 */
export type HomeConfig = {
  /** 标题；缺省回退项目 name。 */
  title?: string;
  subtitle?: string;
  /** 署名。 */
  author?: string;
  /** 背景音乐：引用一个音频素材，首页期间循环播放。 */
  musicAssetId?: string | null;
  /**
   * 底图：优先 image 类型素材（真实图片文件）；也可指向带插画键的其他素材
   * （无真实文件时以 SceneArt 插画铺底，内置演示即此用法）。
   */
  imageAssetId?: string | null;
  /** 交互区（热区）；空数组 = 首页尚待框选（渲染引导提示，不白屏）。 */
  hotspots?: HomeHotspot[];
  /**
   * 可设计面板皮肤：读存档 / 设置面板的自定义外观与部件布局。
   * 皮肤 = 底图 + 部件区域（绑定为整体：缺图或缺区域即回落默认浮层）。
   */
  panels?: { load?: PanelSkin; settings?: PanelSkin };
  /** logo 前导页文本（如工作室署名）；null / 缺省 = 无 logo 页。 */
  logoText?: string | null;
  /** 内容警告页文本；null / 缺省 = 无警告页。 */
  warning?: string | null;
  /**
   * 检查点自动档（缺省关）：开启后试玩每次场景进入自动把快照覆盖写入
   * 玩家存档的 AUTO 槽（slot=3），结局浮层据此提供「回检查点重试」。
   */
  checkpoint?: boolean;
};
export type Project = {
  format: "storycut-prototype/1";
  id: string;
  name: string;
  revision: number;
  savedAt: string;
  /** 项目一句话描述，首页卡片展示；可选。 */
  desc?: string;
  entry: string | null;
  assets: Asset[];
  scenes: Scene[];
  variables: Var[];
  /** 影游首页配置；可选，缺省 = 无首页（现状行为）。 */
  home?: HomeConfig;
  /** 剧情图上手动摆过的节点坐标。随工程保存和导出。 */
  graphPositions?: Record<string, { x: number; y: number }>;
};
export type Selection = {
  kind: "scene" | "video" | "subtitle" | "audio" | "choice" | "branch";
  id: string;
};
export const uid = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;
/**
 * 场景时长：**全轨最大终点**（空场景为 0）——视频片段终点、字幕终点、音频
 * 片段终点与选择点时刻（atMs + 1）四者取最大。任何轨的裁剪只影响自身片段，
 * 不再因视频裁短而把其他轨「推出场景时长」；选择点纳入下界是保证 atMs 永远
 * 可达（tickRun 的推进上限包含它，视频结束后仍可推进到选择点触发）。
 */
export const duration = (s: Scene) => {
  let end = 0;
  for (const v of s.videos)
    end = Math.max(end, v.startMs + Math.max(0, v.outMs - v.inMs));
  for (const x of s.subtitles) end = Math.max(end, x.endMs);
  for (const a of s.audios)
    end = Math.max(end, a.startMs + Math.max(0, a.outMs - a.inMs));
  for (const c of s.choices) end = Math.max(end, c.atMs + 1);
  return end;
};
export type ClipHit = {
  clip: Video;
  /** 片段在场景时间轴上的起始偏移。 */
  startMs: number;
  asset: Asset | undefined;
};
/** 定位当前时刻覆盖的视频片段：片段本身、它的起始偏移与引用的素材。 */
export function clipAt(
  p: Project,
  s: Scene,
  timeMs: number,
): ClipHit | undefined {
  for (const video of s.videos) {
    // 停用片段（对齐剪映「停用片段」）：仍占轨、仍参与重叠校验，但播放跳过，
    // 该时段退回空隙语义（调用方显示黑场占位）。
    if (video.disabled) continue;
    const end = video.startMs + Math.max(0, video.outMs - video.inMs);
    if (timeMs >= video.startMs && timeMs < end)
      return {
        clip: video,
        startMs: video.startMs,
        asset: p.assets.find((a) => a.id === video.assetId),
      };
  }
  // 空隙（自由摆放允许）没有片段覆盖，调用方据此显示黑场占位。
  return undefined;
}
/** 当前时刻覆盖的片段所引用的素材；没有片段或素材缺失时返回 undefined。 */
export function clipAsset(
  p: Project,
  s: Scene,
  timeMs: number,
): Asset | undefined {
  return clipAt(p, s, timeMs)?.asset;
}
export function artAt(
  p: Project,
  s: Scene,
  timeMs: number,
): ArtKey | "media" {
  return clipAsset(p, s, timeMs)?.art ?? s.art;
}
/**
 * 当前时刻应显示的静态画面：内置演示素材用它的场景插画，本地导入素材用导入时
 * 截取的缩略图（没有截到帧时退化为「本地素材」占位插画）。文件可用时画面改由
 * 真实媒体呈现，这里只作为回退。
 */
export function clipVisual(
  p: Project,
  s: Scene | undefined,
  timeMs: number,
): { art: ArtKey | "media"; thumb?: string; gap?: boolean } {
  const asset = s ? clipAsset(p, s, timeMs) : undefined;
  // 场景存在但没有片段覆盖当前时刻 = 自由摆放模型下的空隙：调用方渲染黑场占位。
  if (s && !asset) return { art: s.art, gap: true };
  return asset
    ? { art: assetArt(asset), thumb: asset.thumb }
    : { art: s?.art ?? "fog" };
}
/** 素材缩略图使用的插画键：演示素材用内置插画，导入素材用占位 / 音频插画。 */
export function assetArt(a: Asset): ArtKey | "media" {
  return a.art ?? (a.type === "audio" ? "audio" : "media");
}
export const time = (ms: number) =>
  `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(Math.round(ms) % 1000).padStart(3, "0")}`;
export const assets: Asset[] = [
  {
    id: "ast_fog",
    name: "开场画面.mp4",
    type: "video",
    durationMs: 30000,
    art: "fog",
  },
  {
    id: "ast_desk",
    name: "室内.mp4",
    type: "video",
    durationMs: 30000,
    art: "desk",
  },
  {
    id: "ast_hall",
    name: "走廊.mp4",
    type: "video",
    durationMs: 30000,
    art: "hall",
  },
  {
    id: "ast_end_dawn",
    name: "结局画面.mp4",
    type: "video",
    durationMs: 20000,
    art: "dawn",
  },
  {
    id: "ast_indoor",
    name: "环境音.wav",
    type: "audio",
    durationMs: 60000,
    art: "audio",
  },
];

/** 短通用演示：几场占位戏，不含真实剧情。 */
type ClipDef = [assetId: string, startMs: number, inMs: number, outMs: number];
type LineDef = [startMs: number, endMs: number, text: string];
type SceneDef = {
  id: string;
  name: string;
  art: ArtKey;
  ms: number;
  clips: ClipDef[];
  lines: LineDef[];
  choices?: Choice[];
  jump?: string;
  ending?: string;
  gallery?: { title?: string; desc?: string; hint?: string };
};

const sceneFrom = (d: SceneDef): Scene => ({
  id: d.id,
  name: d.name,
  art: d.art,
  videos: d.clips.map(([assetId, startMs, inMs, outMs], i) => ({
    id: `vcl_${d.id}_${i + 1}`,
    assetId,
    startMs,
    inMs,
    outMs,
  })),
  subtitles: d.lines.map(([startMs, endMs, text], i) => ({
    id: `sub_${d.id}_${i + 1}`,
    text,
    startMs,
    endMs,
  })),
  audios: [
    {
      id: `acl_${d.id}`,
      assetId: "ast_indoor",
      startMs: 0,
      inMs: 0,
      outMs: d.ms,
      volume: 0.25,
    },
  ],
  choices: (d.choices ?? []).map((c) => ({
    ...c,
    branches: c.branches.map((b) => ({
      ...b,
      condition: b.condition ? { ...b.condition } : null,
      actions: b.actions.map((a) => ({ ...a })),
    })),
  })),
  completion: d.ending
    ? {
        type: "ending",
        text: d.ending,
        recap: {
          showChoices: true,
          variableIds: ["var_flag"],
        },
        gallery: d.gallery ? { ...d.gallery } : undefined,
      }
    : { type: "jump", target: d.jump ?? null },
});

const sceneDefs: SceneDef[] = [
  {
    id: "scn_road",
    name: "开场",
    art: "fog",
    ms: 12000,
    clips: [["ast_fog", 0, 0, 12000]],
    lines: [
      [500, 4000, "这是一段占位开场字幕。"],
      [4500, 9000, "演示项目只用来试编辑器，没有真实剧情。"],
    ],
    jump: "scn_desk",
  },
  {
    id: "scn_desk",
    name: "分支点",
    art: "desk",
    ms: 10000,
    clips: [["ast_desk", 0, 0, 10000]],
    lines: [[500, 5000, "在这里做一个简单选择。"]],
    choices: [
      {
        id: "cho_demo_fork",
        atMs: 6000,
        prompt: "接下来去哪？",
        branches: [
          {
            id: "bra_demo_left",
            text: "往左走",
            target: "scn_hall",
            condition: null,
            actions: [
              {
                id: "act_flag_left",
                variableId: "var_flag",
                op: "set",
                value: true,
              },
            ],
          },
          {
            id: "bra_demo_right",
            text: "往右走",
            target: "scn_end_dawn",
            condition: null,
            actions: [],
          },
        ],
      },
    ],
    jump: "scn_end_dawn",
  },
  {
    id: "scn_hall",
    name: "走廊",
    art: "hall",
    ms: 8000,
    clips: [["ast_hall", 0, 0, 8000]],
    lines: [[500, 5000, "走廊尽头有光。"]],
    jump: "scn_end_dawn",
  },
  {
    id: "scn_end_dawn",
    name: "结局",
    art: "dawn",
    ms: 8000,
    clips: [["ast_end_dawn", 0, 0, 8000]],
    lines: [[500, 5000, "演示到此结束。"]],
    ending: "通用结局 · 感谢试用本编辑器。",
    gallery: {
      title: "通用结局",
      desc: "走完示例分支后到达这里。",
      hint: "可在编辑器里改字幕、分支和结局。",
    },
  },
];

export function demoProject(): Project {
  return {
    format: "storycut-prototype/1",
    id: "prj_inn_demo",
    name: "示例影游",
    revision: 1,
    savedAt: "",
    entry: "scn_road",
    assets: structuredClone(assets),
    scenes: sceneDefs.map(sceneFrom),
    variables: [
      {
        id: "var_flag",
        name: "示范标记",
        type: "boolean",
        initial: false,
        group: "演示",
        desc: "走「往左走」时置为 true，供回顾面板展示",
      },
    ],
    home: {
      title: "示例影游",
      subtitle: "短演示 · 可随便改",
      author: "StoryCut 内置演示",
      musicAssetId: null,
      imageAssetId: "ast_fog",
      warning: "本演示不含真实剧情，仅用于体验编辑器。",
      hotspots: [
        {
          id: "hs_demo_start",
          type: "start",
          label: "开始游戏",
          showLabel: true,
          rect: { x: 0.16, y: 0.56, w: 0.3, h: 0.11 },
        },
        {
          id: "hs_demo_continue",
          type: "continue",
          label: "继续游戏",
          showLabel: true,
          rect: { x: 0.54, y: 0.56, w: 0.3, h: 0.11 },
        },
        {
          id: "hs_demo_load",
          type: "load",
          label: "读取存档",
          showLabel: true,
          rect: { x: 0.16, y: 0.71, w: 0.3, h: 0.11 },
        },
        {
          id: "hs_demo_gallery",
          type: "gallery",
          label: "结局图鉴",
          showLabel: true,
          rect: { x: 0.54, y: 0.71, w: 0.3, h: 0.11 },
        },
        {
          id: "hs_demo_settings",
          type: "settings",
          label: "设置",
          showLabel: true,
          rect: { x: 0.35, y: 0.86, w: 0.3, h: 0.09 },
        },
      ],
    },
  };
}

/** 新建项目一律空素材起步：不继承演示项目的素材库。 */
export function newProject(name: string): Project {
  return {
    format: "storycut-prototype/1",
    id: uid("prj"),
    name,
    revision: 0,
    savedAt: "",
    entry: null,
    assets: [],
    scenes: [],
    variables: [],
  };
}
export function blankScene(n: number): Scene {
  return {
    id: uid("scn"),
    name: `场景 ${n}`,
    // 中性占位插画：新建场景不预置任何演示插画，等待用户导入素材。
    art: "media",
    videos: [],
    subtitles: [],
    audios: [],
    choices: [],
    completion: { type: "ending", text: "新的结局" },
  };
}
export function references(p: Project, id: string) {
  return p.scenes.flatMap((s) =>
    s.choices.flatMap((c) =>
      c.branches
        .filter(
          (b) =>
            b.condition && conditionVariableIds(b.condition).includes(id) ||
            b.actions.some((a) => a.variableId === id),
        )
        .map((b) => `${s.name} / ${b.text}`),
    ),
  );
}
/** 引用素材的场景名称；删除素材前用它做引用保护。 */
export function assetReferences(p: Project, id: string) {
  return p.scenes
    .filter(
      (s) =>
        s.videos.some((v) => v.assetId === id) ||
        s.audios.some((a) => a.assetId === id),
    )
    .map((s) => s.name);
}
