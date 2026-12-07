import { STILL_MAX_MS, type Audio, type Subtitle, type Video } from "./model";

/**
 * 片段剪贴板的单片段快照：`kind` 决定粘贴落回的轨，`payload` 是整段深拷贝
 * （含 id 之外的全部字段，停用类字段随快照原样保留）。App 级状态，项目切换清空。
 */
export type ClipSnapshot =
  | { kind: "video"; payload: Video }
  | { kind: "subtitle"; payload: Subtitle }
  | { kind: "audio"; payload: Audio };

/** 三类可复制 / 可波纹删除的片段类型。 */
export type ClipKind = ClipSnapshot["kind"];

/**
 * 最小片段时长（毫秒）。裁剪与分割一律不得产出比它更短的片段：
 * 裁剪的下限由此收紧（不再是 1ms，避免裁出 2ms 宽的"滑片"），
 * 分割在任一侧不足该时长时直接拒绝、不做任何修改。
 * 既有历史数据里已经存在的更短片段不做数据手术，只在时间轴上以
 * `.sliver` 警示描边标注（见 `Timeline.tsx` 与 `isSliver`）。
 */
export const MIN_CLIP_MS = 100;

/** 片段是否短于最小片段时长（历史遗留的"滑片"），供时间轴加警示描边。 */
export const isSliver = (lenMs: number) => lenMs > 0 && lenMs < MIN_CLIP_MS;

/**
 * 片段在时间轴上的长度（毫秒）：源出点减源入点，负差归零。
 * 与 `model.ts` 的 `duration` / `clipStart` 用同一套「只裁不扩」的算法。
 */
const clipLength = (v: Video) => Math.max(0, v.outMs - v.inMs);

/**
 * 把播放头位置换算成片段内的源偏移：
 * `源偏移 = inMs + (播放头 − 片段起点)`，取整到毫秒。
 * 右键菜单「裁剪入 / 出点到播放头」与 A / D 快捷键共用这一处换算。
 */
export function sourceOffsetAt(
  v: Video,
  clipStartMs: number,
  timeMs: number,
): number {
  return Math.round(v.inMs + (timeMs - clipStartMs));
}

/**
 * 入点裁剪的唯一收敛点：把入点换到 `offsetMs`，clamp 到 `[minMs, outMs − MIN_CLIP_MS]`。
 * 上界 `outMs − MIN_CLIP_MS` 保证片段至少保留 `MIN_CLIP_MS`（100ms），避免一次误操作
 * 把片段裁成"滑片"而无法再选中。`minMs` 由调用方给出裁剪语义：菜单 / 快捷键
 * 「只裁不扩」传原 `inMs`，拖拽边条允许扩展到素材开头时传 0。返回新对象，不修改入参。
 * 片段本身已短于下限时上界会低于下界，此时取上界（继续只减不增），不产生负长度。
 */
function clampIn(v: Video, offsetMs: number, minMs: number): Video {
  const max = v.outMs - MIN_CLIP_MS;
  const floor = Math.min(minMs, max);
  return { ...v, inMs: Math.max(floor, Math.min(max, offsetMs)) };
}

/**
 * 出点裁剪的唯一收敛点：把出点换到 `offsetMs`，clamp 到 `[inMs + MIN_CLIP_MS, maxMs]`。
 * 下界 `inMs + MIN_CLIP_MS` 与 `clampIn` 是同一套最小片段时长守卫；`maxMs` 为裁剪上限，
 * 菜单 / 快捷键传原 `outMs`（只裁不扩），拖拽边条传素材时长。返回新对象，不修改入参。
 * 片段本身已短于下限时下界会高于上界，此时取上界（继续只减不增），不产生负长度。
 */
function clampOut(v: Video, offsetMs: number, maxMs: number): Video {
  const min = v.inMs + MIN_CLIP_MS;
  const ceiling = Math.max(maxMs, min);
  return { ...v, outMs: Math.min(v.outMs, Math.max(min, Math.min(ceiling, offsetMs))) };
}

/**
 * 裁剪入点到指定源偏移（菜单 / 快捷键语义）：clamp 到 `[inMs, outMs − MIN_CLIP_MS]`，只裁不扩。
 * 返回新对象，不修改入参。
 */
export function cropIn(v: Video, sourceOffsetMs: number): Video {
  return clampIn(v, sourceOffsetMs, v.inMs);
}

/**
 * 裁剪出点到指定源偏移（菜单 / 快捷键语义）：clamp 到 `[inMs + MIN_CLIP_MS, outMs]`，只裁不扩。
 * 返回新对象，不修改入参。
 */
export function cropOut(v: Video, sourceOffsetMs: number): Video {
  return clampOut(v, sourceOffsetMs, v.outMs);
}

/**
 * 拖拽左缘（自由摆放）：指针位移 `deltaMs` 同时移动片段绝对起点与源入点——
 * 可见左缘跟随指针，右缘与内容锚定不动。clamp 约束：
 * - `startMs ≥ minStartMs`（相邻前一片段的终点，重叠硬边界）；
 * - `inMs ≥ 0`（不许扩到素材开头之外）；
 * - 长度 ≥ MIN_CLIP_MS（`startMs ≤ 起点 + 长度 − MIN_CLIP_MS`）。
 * 返回 `{ startMs, inMs }`，不修改入参。
 */
export function trimHeadAbs(
  v: Video,
  deltaMs: number,
  minStartMs: number,
): { startMs: number; inMs: number } {
  const len = clipLength(v);
  const lo = Math.max(minStartMs - v.startMs, -v.inMs);
  const hi = len - MIN_CLIP_MS;
  const d = Math.round(Math.max(lo, Math.min(hi, deltaMs)));
  return { startMs: v.startMs + d, inMs: v.inMs + d };
}

/**
 * 拖拽右缘（自由摆放）：目标终点 `endMs` 换算成出点
 * `outMs = inMs + (endMs − startMs)`，clamp 到
 * `[inMs + 1, min(maxOutMs, inMs + (maxEndMs − startMs))]`——素材长度与
 * 相邻后一片段的起点（重叠硬边界）双重上限。返回新的出点，不修改入参。
 */
export function trimTailAbs(
  v: Video,
  endMs: number,
  maxOutMs: number,
  maxEndMs: number,
): { outMs: number } {
  const wanted = v.inMs + Math.round(endMs) - v.startMs;
  const hi = Math.min(maxOutMs, v.inMs + Math.round(maxEndMs) - v.startMs);
  return { outMs: Math.max(v.inMs + MIN_CLIP_MS, Math.min(hi, wanted)) };
}

/**
 * 静图片段拖左缘：右缘钉住，只改画面时长。入点保持 0（图片没有源时间轴），
 * 长度上限为 maxOutMs（默认 STILL_MAX_MS），且不越过前一片段终点。
 */
export function trimStillHeadAbs(
  v: Video,
  deltaMs: number,
  minStartMs: number,
  maxOutMs: number = STILL_MAX_MS,
): { startMs: number; inMs: number; outMs: number } {
  const right = v.startMs + clipLength(v);
  const lo = Math.max(0, minStartMs, right - maxOutMs);
  const hi = right - MIN_CLIP_MS;
  const start = Math.round(Math.max(lo, Math.min(hi, v.startMs + deltaMs)));
  return { startMs: start, inMs: 0, outMs: Math.max(MIN_CLIP_MS, right - start) };
}

/**
 * 静图片段拖右缘：起点不动，出点就是画面时长。入点归零，长度夹在
 * [MIN_CLIP_MS, maxOutMs] 内，且不越过后一片段起点。
 */
export function trimStillTailAbs(
  v: Video,
  endMs: number,
  maxOutMs: number,
  maxEndMs: number,
): { inMs: number; outMs: number } {
  const hiEnd = Math.min(v.startMs + maxOutMs, maxEndMs);
  const end = Math.round(
    Math.max(v.startMs + MIN_CLIP_MS, Math.min(hiEnd, endMs)),
  );
  return { inMs: 0, outMs: Math.max(MIN_CLIP_MS, end - v.startMs) };
}

/** 静图从播放头裁掉左段：新起点落到播放头，入点归零，右缘不动。 */
export function cropStillIn(
  v: Video,
  clipStartMs: number,
  timeMs: number,
): Video {
  const right = clipStartMs + clipLength(v);
  const start = Math.round(timeMs);
  if (start <= clipStartMs || right - start < MIN_CLIP_MS) return v;
  return { ...v, startMs: start, inMs: 0, outMs: right - start };
}

/** 静图从播放头裁掉右段：起点不动，入点归零，出点收到播放头。 */
export function cropStillOut(
  v: Video,
  clipStartMs: number,
  timeMs: number,
): Video {
  const at = Math.round(timeMs);
  if (at - clipStartMs < MIN_CLIP_MS) return v;
  return { ...v, startMs: clipStartMs, inMs: 0, outMs: at - clipStartMs };
}

/**
 * 静图分割：两段都把入点归零，出点等于各自画面时长，首尾相接。
 * 切点距两端不足 MIN_CLIP_MS 时返回 null。
 */
export function splitStillAt(
  v: Video,
  clipStartMs: number,
  timeMs: number,
  newId: string,
): [Video, Video] | null {
  const len = clipLength(v);
  const cut = Math.round(timeMs) - clipStartMs;
  if (cut < MIN_CLIP_MS || len - cut < MIN_CLIP_MS) return null;
  return [
    { ...v, startMs: clipStartMs, inMs: 0, outMs: cut },
    { ...v, id: newId, startMs: clipStartMs + cut, inMs: 0, outMs: len - cut },
  ];
}

/**
 * 移动片段（自由摆放的核心操作）：把绝对起点改写为 `startMs`（负值归零）。
 * 重叠判定由调用方用 `videoOverlaps` 完成后才提交。返回新对象，不修改入参。
 */
export function moveClip(v: Video, startMs: number): Video {
  return { ...v, startMs: Math.max(0, Math.round(startMs)) };
}

/**
 * 目标起点是否与**其他**片段重叠：区间相交即重叠（贴边相邻不算）。
 * 自由摆放「禁止重叠」的唯一判定点。找不到被拖片段时按其长度未知处理，
 * 一律视为重叠（保守拒绝）。
 */
export function videoOverlaps(
  videos: Video[],
  id: string,
  startMs: number,
): boolean {
  const moving = videos.find((v) => v.id === id);
  if (!moving) return true;
  const len = clipLength(moving);
  return videos.some((other) => {
    if (other.id === id) return false;
    const otherEnd = other.startMs + clipLength(other);
    return startMs < otherEnd && startMs + len > other.startMs;
  });
}

/**
 * 从 `desiredStartMs` 起找第一个能容纳 `lengthMs` 的空隙起点：
 * 与其他片段按起点排序后逐段向后推。克隆 / 添加片段入轨的落位收敛点。
 */
export function firstFreeStart(
  videos: Video[],
  excludeId: string | null,
  desiredStartMs: number,
  lengthMs: number,
): number {
  let at = Math.max(0, Math.round(desiredStartMs));
  const others = videos
    .filter((v) => v.id !== excludeId)
    .sort((a, b) => a.startMs - b.startMs);
  for (const other of others) {
    const otherEnd = other.startMs + clipLength(other);
    if (at + lengthMs <= other.startMs) break;
    if (at < otherEnd) at = otherEnd;
  }
  return at;
}

/**
 * 克隆片段（自由摆放）：副本 in / out 原样保留，落位从原片段终点开始找第一个
 * 空隙（ `firstFreeStart` ），找不到就追加到所有片段之后。新 id 由调用方给出；
 * 找不到原片段时原样返回。返回新数组，不修改入参。
 */
export function duplicateClip(
  videos: Video[],
  id: string,
  newId: string,
): Video[] {
  const orig = videos.find((v) => v.id === id);
  if (!orig) return videos;
  const copy: Video = {
    ...orig,
    id: newId,
    startMs: firstFreeStart(
      videos,
      id,
      orig.startMs + clipLength(orig),
      clipLength(orig),
    ),
  };
  return [...videos, copy];
}

/**
 * 在播放头所在处把片段一分为二。仅当切点位于片段内部、且前后两段都不短于
 * `MIN_CLIP_MS` 时成立，否则返回 `null`（调用方据此提示，不产生任何修改）。
 * 前段保留原 id（选中与引用稳定），后段用调用方给出的 `newId`；
 * 两段时长之和等于原片段时长。返回新对象，不修改入参。
 */
export function splitAt(
  v: Video,
  clipStartMs: number,
  timeMs: number,
  newId: string,
): [Video, Video] | null {
  const cut = sourceOffsetAt(v, clipStartMs, timeMs);
  if (cut - v.inMs < MIN_CLIP_MS || v.outMs - cut < MIN_CLIP_MS) return null;
  return [
    { ...v, outMs: cut },
    // 后段的绝对起点随切点右移：两段首尾相接，场景总跨度不变。
    { ...v, id: newId, startMs: v.startMs + (cut - v.inMs), inMs: cut },
  ];
}

/** 从片段列表移除指定片段，返回新数组（不改原数组）。 */
export function removeClip(videos: Video[], id: string): Video[] {
  return videos.filter((v) => v.id !== id);
}

/** 片段与其在时间轴上的起点。`clipStart` 的共享形态，供裁剪 / 分割定位使用。 */
export type ClipRef = { clip: Video; startMs: number };

/**
 * 列出片段与其时间轴起点。自由摆放模型下起点就是片段自身的绝对
 * `startMs`（允许空隙、禁止重叠）；保留这一收敛点是为了让裁剪 / 分割 /
 * 覆盖判定继续共用同一份换算。
 */
export function clipsWithStart(videos: Video[]): ClipRef[] {
  return videos.map((clip) => ({ clip, startMs: clip.startMs }));
}

/** 播放头覆盖的片段（首尾都算命中）；没有任何片段或落在末尾之外时返回 undefined。 */
export function clipCovering(
  videos: Video[],
  timeMs: number,
): ClipRef | undefined {
  return clipsWithStart(videos).find(
    ({ clip, startMs }) => timeMs >= startMs && timeMs <= startMs + clipLength(clip),
  );
}

/**
 * 片段在时间轴上的区间（整数毫秒）。三类片段结构不同，区间换算是「覆盖 / 严格
 * 内部」判定的唯一收敛点：视频起点 = 前序片段时长之和，字幕是绝对时间，
 * 音频是绝对起点加源内长度。组件里不再展开第二份换算。
 */
export type ClipSpan = { startMs: number; endMs: number };

/** 视频片段的时间轴区间：起点由 `clipsWithStart` 给出，终点再加源内长度。 */
export function videoSpan(ref: ClipRef): ClipSpan {
  return { startMs: ref.startMs, endMs: ref.startMs + clipLength(ref.clip) };
}

/** 字幕的时间轴区间：起点与终点都是绝对时间。 */
export function subtitleSpan(x: Subtitle): ClipSpan {
  return { startMs: x.startMs, endMs: x.endMs };
}

/** 音频的时间轴区间：绝对起点 + min(片段长度)；负长度归零。 */
export function audioSpan(a: Audio): ClipSpan {
  return { startMs: a.startMs, endMs: a.startMs + clipLength(a) };
}

/**
 * 播放头是否**位于区间内部且两侧都留有最小片段时长**（距两端都 ≥ `MIN_CLIP_MS`）。
 * 分割与「选中片段优先」的判定共用它：贴到端点、或切点导致任一侧短于 100ms
 * 一律视为不可分割 / 不作为优先目标（避免切出"滑片"）。
 */
export function spanInterior(span: ClipSpan, timeMs: number): boolean {
  return (
    timeMs - span.startMs >= MIN_CLIP_MS &&
    span.endMs - timeMs >= MIN_CLIP_MS
  );
}

/**
 * 在播放头处把字幕一分为二：前段保留原 id 且 `endMs = t`，后段用 `newId`、
 * `startMs = t`、文本与其余字段沿用，两段时长之和等于原区间（区间总长不变）。
 * 仅当切点位于内部且两段各 ≥ `MIN_CLIP_MS` 时成立，否则返回 `null`。返回新对象。
 */
export function splitSubtitle(
  x: Subtitle,
  timeMs: number,
  newId: string,
): [Subtitle, Subtitle] | null {
  const t = Math.round(timeMs);
  if (t - x.startMs < MIN_CLIP_MS || x.endMs - t < MIN_CLIP_MS) return null;
  return [
    { ...x, endMs: t },
    { ...x, id: newId, startMs: t },
  ];
}

/**
 * 在播放头处把音频一分为二：前段保留原 id 且 `outMs = inMs + (t − startMs)`，
 * 后段用 `newId`、`startMs = t`、`inMs = 原 inMs + (t − 原 startMs)`，`outMs`
 * 与 `volume` 沿用。切点位于内部、两段各 ≥ `MIN_CLIP_MS` 且都满足
 * `inMs < outMs` 才成立，否则返回 `null`；分段后的时间轴总跨度不变。返回新对象。
 */
export function splitAudio(
  a: Audio,
  timeMs: number,
  newId: string,
): [Audio, Audio] | null {
  const t = Math.round(timeMs);
  if (!spanInterior(audioSpan(a), t)) return null;
  const delta = t - a.startMs;
  const front: Audio = { ...a, outMs: a.inMs + delta };
  const back: Audio = { ...a, id: newId, startMs: t, inMs: a.inMs + delta };
  // 淡入留在前段开头，淡出留在后段结尾，避免切开后两段各淡一次。
  delete front.fadeOutMs;
  delete back.fadeInMs;
  if (front.outMs - front.inMs < MIN_CLIP_MS) return null;
  if (back.outMs - back.inMs < MIN_CLIP_MS) return null;
  if (front.inMs >= front.outMs || back.inMs >= back.outMs) return null;
  return [front, back];
}

/**
 * 字幕裁剪起点（Q / 向左裁剪）：把起点裁到播放头，只裁不扩（取 `max(startMs, t)`），
 * 并保证 `endMs − startMs ≥ MIN_CLIP_MS`；区间本身已短于下限时取上界（只减不增）。
 * 返回新对象，不修改入参。
 */
export function cropSubtitleStart(x: Subtitle, timeMs: number): Subtitle {
  const t = Math.round(timeMs);
  const max = x.endMs - MIN_CLIP_MS;
  return { ...x, startMs: Math.max(Math.min(x.startMs, max), Math.min(max, t)) };
}

/**
 * 字幕裁剪终点（W / 向右裁剪）：把终点裁到播放头，只裁不扩（取 `min(endMs, t)`），
 * 并保证 `endMs − startMs ≥ MIN_CLIP_MS`；区间本身已短于下限时取下界（只减不增）。
 * 返回新对象，不修改入参。
 */
export function cropSubtitleEnd(x: Subtitle, timeMs: number): Subtitle {
  const t = Math.round(timeMs);
  const min = x.startMs + MIN_CLIP_MS;
  return { ...x, endMs: Math.min(Math.max(x.endMs, min), Math.max(min, t)) };
}

/**
 * 音频裁剪起点（Q / 向左裁剪）：起点裁到播放头，只裁不扩；源入点同步右移
 * `delta = 新起点 − 原起点`，并保持片段不短于 `MIN_CLIP_MS`（clamp 到 `endMs − MIN_CLIP_MS`）。
 * 返回新对象，不修改入参。
 */
export function cropAudioStart(a: Audio, timeMs: number): Audio {
  const t = Math.round(timeMs);
  const endMs = audioSpan(a).endMs;
  const startMs = Math.max(
    Math.min(a.startMs, endMs - MIN_CLIP_MS),
    Math.min(endMs - MIN_CLIP_MS, t),
  );
  return {
    ...a,
    startMs,
    inMs: Math.min(a.outMs - 1, a.inMs + (startMs - a.startMs)),
  };
}

/**
 * 音频裁剪终点（W / 向右裁剪）：`outMs = inMs + (t − startMs)`，只裁不扩
 * （不超过原 `outMs`）且保底 `MIN_CLIP_MS`。返回新对象，不修改入参。
 */
export function cropAudioEnd(a: Audio, timeMs: number): Audio {
  const t = Math.round(timeMs);
  const len = Math.min(
    a.outMs - a.inMs,
    Math.max(MIN_CLIP_MS, t - a.startMs),
  );
  return { ...a, outMs: a.inMs + len };
}

/**
 * 播放头**严格位于内部**的所有轨片段（视频 / 字幕 / 音频）。分割目标解析
 * （未选中片段时切多轨）与工具栏「分割」可用性共用同一份判定，避免组件里
 * 再按类型各写一遍区间换算。返回新数组，不修改入参。
 */
export function splittableClipsAt(
  videos: Video[],
  subtitles: Subtitle[],
  audios: Audio[],
  timeMs: number,
): { videos: ClipRef[]; subtitles: Subtitle[]; audios: Audio[] } {
  return {
    videos: clipsWithStart(videos).filter((ref) =>
      spanInterior(videoSpan(ref), timeMs),
    ),
    subtitles: subtitles.filter((x) =>
      spanInterior(subtitleSpan(x), timeMs),
    ),
    audios: audios.filter((a) => spanInterior(audioSpan(a), timeMs)),
  };
}

/**
 * 通用区间相交判定（贴边相邻不算重叠）。字幕 / 音频轨「禁止重叠」的底层
 * 判定与 `videoOverlaps` 同一口径；调用方传入排除自身后的其他片段区间。
 */
export function spansOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * 目标区间是否与**其他**字幕重叠：区间相交即重叠（贴边相邻不算）。
 * 找不到被拖字幕时按长度未知处理，一律视为重叠（保守拒绝）。
 */
export function subtitleOverlaps(
  subtitles: Subtitle[],
  id: string,
  startMs: number,
  endMs: number,
): boolean {
  const moving = subtitles.find((x) => x.id === id);
  if (!moving) return true;
  return subtitles.some(
    (other) =>
      other.id !== id && spansOverlap(startMs, endMs, other.startMs, other.endMs),
  );
}

/**
 * 目标区间是否与**目标泳道上其他**音频片段重叠（泳道版式）：同轨互斥、跨轨
 * 允许。其他片段的归属泳道由 `assignAudioLanes` 推导，与渲染同一口径；找不到
 * 被拖片段时按长度未知处理，一律视为重叠（保守拒绝）。
 */
export function audioOverlaps(
  audios: Audio[],
  id: string,
  lane: number,
  startMs: number,
  endMs: number,
): boolean {
  const moving = audios.find((a) => a.id === id);
  if (!moving) return true;
  const end = startMs + Math.max(0, moving.outMs - moving.inMs);
  const lanes = assignAudioLanes(audios);
  return audios.some((other) => {
    if (other.id === id) return false;
    if ((lanes.get(other.id) ?? 0) !== lane) return false;
    const otherEnd = other.startMs + Math.max(0, other.outMs - other.inMs);
    return spansOverlap(startMs, end, other.startMs, otherEnd);
  });
}

/**
 * 每场景音频片段上限（素材库添加 / 混合导入 / 粘贴共用同一守卫）。
 */
export const AUDIO_MAX_PER_SCENE = 8;
/** 音频泳道数上限（A1–A4）。 */
export const AUDIO_LANE_COUNT = 4;

/**
 * 音频泳道分配（纯函数，渲染与守卫共用同一口径）：返回 id → 有效泳道。
 * - 手动固化的 `lane` 优先（clamp 到 0–3，越界数据视作边界轨）；
 * - 缺省 `lane` 的片段按（startMs，数组序）排序逐条 first-fit：放第一条
 *   与已占轨无时间重叠的泳道；
 * - 四条泳道都放不下（历史遗留的同刻重叠数据）时落到第 4 轨容忍重叠渲染，
 *   不抛错、不做数据手术。
 */
export function assignAudioLanes(audios: Audio[]): Map<string, number> {
  const result = new Map<string, number>();
  const laneOf = (a: Audio) =>
    a.lane === undefined
      ? undefined
      : Math.max(0, Math.min(AUDIO_LANE_COUNT - 1, Math.round(a.lane)));
  // 每条泳道已占用的时间区间（含手动 lane 与先序推导片段）。
  const used: ClipSpan[][] = Array.from(
    { length: AUDIO_LANE_COUNT },
    () => [],
  );
  for (const a of audios) {
    const manual = laneOf(a);
    if (manual !== undefined) {
      result.set(a.id, manual);
      used[manual].push(audioSpan(a));
    }
  }
  const auto = audios
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => laneOf(a) === undefined)
    .sort((x, y) => x.a.startMs - y.a.startMs || x.i - y.i);
  for (const { a } of auto) {
    const span = audioSpan(a);
    let lane = used.findIndex(
      (spans) => !spans.some((s) => spansOverlap(span.startMs, span.endMs, s.startMs, s.endMs)),
    );
    if (lane < 0) lane = AUDIO_LANE_COUNT - 1;
    result.set(a.id, lane);
    used[lane].push(span);
  }
  return result;
}

/**
 * 跨泳道找最早空位（素材库添加 / 导入 / 粘贴的落位收敛点）：对每条泳道各按
 * `firstFreeAudioStart` 从期望起点推空位，取时间最早者（并列取更低泳道）。
 * 四条泳道总能放下（最坏排到各轨末尾），因此不会失败；返回的 lane 仅供调用方
 * 参考，落库时不写 `lane` 字段（保持自动推导语义）。
 */
export function firstFreeAudioPlacement(
  audios: Audio[],
  desiredStartMs: number,
  lengthMs: number,
): { startMs: number; lane: number } {
  const lanes = assignAudioLanes(audios);
  let best: { startMs: number; lane: number } | null = null;
  for (let lane = 0; lane < AUDIO_LANE_COUNT; lane++) {
    const inLane = audios.filter((a) => (lanes.get(a.id) ?? 0) === lane);
    const startMs = firstFreeAudioStart(inLane, desiredStartMs, lengthMs);
    if (best === null || startMs < best.startMs) best = { startMs, lane };
    if (best.startMs <= Math.max(0, Math.round(desiredStartMs))) break;
  }
  return best ?? { startMs: Math.max(0, Math.round(desiredStartMs)), lane: 0 };
}

/**
 * 字幕整体移动（拖拽主体）：平移起点与终点（保持时长），起点 clamp ≥ 0。
 * 重叠判定由调用方用 `subtitleOverlaps` 完成后才提交。返回新对象，不修改入参。
 */
export function moveSubtitle(x: Subtitle, startMs: number): Subtitle {
  const len = x.endMs - x.startMs;
  const s = Math.max(0, Math.round(startMs));
  return { ...x, startMs: s, endMs: s + len };
}

/**
 * 字幕拖左缘：把起点改写为 `startMs`，clamp 到 `[0, endMs − MIN_CLIP_MS]`。
 * 返回新对象，不修改入参。
 */
export function trimSubtitleHead(x: Subtitle, startMs: number): Subtitle {
  return {
    ...x,
    startMs: Math.max(0, Math.min(x.endMs - MIN_CLIP_MS, Math.round(startMs))),
  };
}

/**
 * 字幕拖右缘：把终点改写为 `endMs`，clamp 到
 * `[startMs + MIN_CLIP_MS, maxEndMs]`（场景时长为上限）。返回新对象。
 */
export function trimSubtitleTail(
  x: Subtitle,
  endMs: number,
  maxEndMs: number,
): Subtitle {
  return {
    ...x,
    endMs: Math.max(
      x.startMs + MIN_CLIP_MS,
      Math.min(Math.round(maxEndMs), Math.round(endMs)),
    ),
  };
}

/**
 * 音频整体移动（拖拽主体）：平移 `startMs`（`inMs` / `outMs` 不变，源内区间
 * 跟着片段走）。重叠判定由调用方用 `audioOverlaps` 完成后才提交。
 */
export function moveAudio(a: Audio, startMs: number): Audio {
  return { ...a, startMs: Math.max(0, Math.round(startMs)) };
}

/**
 * 音频拖左缘（绝对坐标）：`deltaMs = 新起点 − 原起点`，`startMs` 与 `inMs`
 * 同步平移；clamp 到 `startMs ≥ 0`、`inMs ≥ 0`（源不能越界）、
 * `startMs ≥ minStartMs`（相邻前一片段终点，重叠硬边界）、长度 ≥ MIN_CLIP_MS。
 * 返回 `{ startMs, inMs }`，不修改入参。
 */
export function trimAudioHeadAbs(
  a: Audio,
  deltaMs: number,
  minStartMs: number,
): { startMs: number; inMs: number } {
  const len = a.outMs - a.inMs;
  const lo = Math.max(minStartMs - a.startMs, -a.inMs, -a.startMs);
  const hi = len - MIN_CLIP_MS;
  const d = Math.round(Math.max(lo, Math.min(hi, deltaMs)));
  return { startMs: a.startMs + d, inMs: a.inMs + d };
}

/**
 * 音频拖右缘（绝对坐标）：目标终点 `endMs` 换算成出点
 * `outMs = inMs + (endMs − startMs)`，clamp 到
 * `[inMs + MIN_CLIP_MS, min(maxOutMs, inMs + (maxEndMs − startMs))]`——
 * 素材长度与相邻后一片段起点双重上限。返回新出点，不修改入参。
 */
export function trimAudioTailAbs(
  a: Audio,
  endMs: number,
  maxOutMs: number,
  maxEndMs: number,
): { outMs: number } {
  const wanted = a.inMs + Math.round(endMs) - a.startMs;
  const hi = Math.min(maxOutMs, a.inMs + Math.round(maxEndMs) - a.startMs);
  return { outMs: Math.max(a.inMs + MIN_CLIP_MS, Math.min(hi, wanted)) };
}

/**
 * 字幕粘贴落位：从 `desiredStartMs` 起，与既有字幕重叠（贴边相邻不算）则右移到
 * 首个不重叠位置——与 `firstFreeStart` 同一口径，只是字幕区间是绝对 start / end。
 * 返回整数毫秒起点，不修改入参。
 */
export function firstFreeSubtitleStart(
  subtitles: Subtitle[],
  desiredStartMs: number,
  lengthMs: number,
): number {
  let at = Math.max(0, Math.round(desiredStartMs));
  const others = [...subtitles].sort((a, b) => a.startMs - b.startMs);
  for (const other of others) {
    if (at + lengthMs <= other.startMs) break;
    if (at < other.endMs) at = other.endMs;
  }
  return at;
}

/**
 * 音频粘贴落位（单条泳道内）：从 `desiredStartMs` 起，与传入片段重叠（贴边
 * 相邻不算）则右移到首个不重叠位置。口径同 `firstFreeSubtitleStart`，区间
 * 换算走 `audioSpan`。跨泳道找最早空位的外层入口是 `firstFreeAudioPlacement`。
 * 返回整数毫秒起点，不修改入参。
 */
export function firstFreeAudioStart(
  audios: Audio[],
  desiredStartMs: number,
  lengthMs: number,
): number {
  let at = Math.max(0, Math.round(desiredStartMs));
  const others = audios.map((a) => audioSpan(a)).sort((a, b) => a.startMs - b.startMs);
  for (const other of others) {
    if (at + lengthMs <= other.startMs) break;
    if (at < other.endMs) at = other.endMs;
  }
  return at;
}

/**
 * 波纹删除的统一实现（按区间通用于三类轨）：移除 `removedId` 片段后，同轨所有
 * **起点在被删片段终点之后**的片段整体左移「被删片段跨度」毫秒，闭合空隙。
 * 贴边相邻（起点恰好等于被删终点）也算「之后」，同样左移；顺序整体平移天然
 * 不会越过其他片段，也只在同一轨内进行。平移复用各轨既有的 `moveClip` /
 * `moveSubtitle` / `moveAudio`（起点 clamp ≥ 0，波纹左移在数学上不会触底）。
 * 找不到被删片段时原样返回。返回新数组，不修改入参。
 */
function rippleCloseBySpan<T extends { id: string }>(
  clips: T[],
  removedId: string,
  span: (clip: T) => ClipSpan,
  moved: (clip: T, startMs: number) => T,
): T[] {
  const removed = clips.find((c) => c.id === removedId);
  if (!removed) return clips;
  const { startMs, endMs } = span(removed);
  const gap = endMs - startMs;
  return clips
    .filter((c) => c.id !== removedId)
    .map((c) => (span(c).startMs >= endMs ? moved(c, span(c).startMs - gap) : c));
}

/** 波纹删除视频片段：删除并把同轨后续片段左移闭合空隙。返回新数组。 */
export function rippleCloseClips(videos: Video[], removedId: string): Video[] {
  return rippleCloseBySpan(
    videos,
    removedId,
    (v) => ({ startMs: v.startMs, endMs: v.startMs + clipLength(v) }),
    moveClip,
  );
}

/** 波纹删除字幕：删除并把同轨后续字幕整体左移（时长不变）。返回新数组。 */
export function rippleCloseSubtitles(
  subtitles: Subtitle[],
  removedId: string,
): Subtitle[] {
  return rippleCloseBySpan(subtitles, removedId, subtitleSpan, moveSubtitle);
}

/**
 * 波纹删除音频片段（泳道版式）：只把**同一泳道**上、起点在被删片段终点之后的
 * 片段左移闭合空隙；其他泳道的片段不动。归属泳道由 `assignAudioLanes` 推导，
 * 与渲染同一口径。返回新数组，不修改入参。
 */
export function rippleCloseAudios(audios: Audio[], removedId: string): Audio[] {
  const removed = audios.find((a) => a.id === removedId);
  if (!removed) return audios;
  const lanes = assignAudioLanes(audios);
  const lane = lanes.get(removedId) ?? 0;
  const inLane = audios.filter((a) => (lanes.get(a.id) ?? 0) === lane);
  const closed = rippleCloseBySpan(inLane, removedId, audioSpan, moveAudio);
  const closedById = new Map(closed.map((a) => [a.id, a]));
  // 先剔除被删片段，再把同轨左移结果按 id 回填；其他泳道原样保留。
  return audios
    .filter((a) => a.id !== removedId)
    .map((a) => closedById.get(a.id) ?? a);
}

/**
 * 片段音量包络：淡入从 0 线性到 volume，淡出在结束前线性收到 0。
 * localMs 是片段时间轴上的已播放毫秒，lengthMs 是片段时长。
 */
export function audioEnvelope(
  volume: number,
  fadeInMs: number | undefined,
  fadeOutMs: number | undefined,
  localMs: number,
  lengthMs: number,
): number {
  const base = Math.max(0, Math.min(1, volume));
  const fadeIn = Math.max(0, fadeInMs ?? 0);
  const fadeOut = Math.max(0, fadeOutMs ?? 0);
  let gain = 1;
  if (fadeIn > 0) gain *= Math.max(0, Math.min(1, localMs / fadeIn));
  const remain = lengthMs - localMs;
  if (fadeOut > 0) gain *= Math.max(0, Math.min(1, remain / fadeOut));
  return Math.max(0, Math.min(1, base * gain));
}
