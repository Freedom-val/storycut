import { uid, type Asset } from "./model";

/**
 * 本地素材导入：类型识别 → 浏览器媒体元素探测时长 → 视频截帧缩略图。
 * 这里只负责识别与探测，文件本体由调用方交给 mediaStore 持久化。
 * 图片和视频、音频走同一条导入链，落到视频轨上当静止画面。
 */

/** 文件选择与拖拽接受的范围：视频、音频，以及 PNG/JPG/WEBP/GIF。 */
export const MEDIA_ACCEPT =
  "video/*,audio/*,.mp4,.m4v,.mov,.webm,.ogv,.mkv,.wav,.mp3,.m4a,.aac,.ogg,.oga,.flac,image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif";
/** 缩略图最大高度（px），用于限制 dataURL 体积。 */
export const THUMB_MAX_HEIGHT = 180;
/** 视频截帧位置（秒）。 */
export const THUMB_AT_SECONDS = 0.5;
/** JPEG 压缩质量。 */
const THUMB_QUALITY = 0.6;
/** 单次探测超时（ms），避免坏文件一直挂起同一批导入。 */
const PROBE_TIMEOUT_MS = 10000;
const VIDEO_EXTENSIONS = [".mp4", ".m4v", ".mov", ".webm", ".ogv", ".mkv"];
const AUDIO_EXTENSIONS = [".wav", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".flac", ".opus"];
/** 静态图片扩展名：素材库与首页底图共用。 */
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
const IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
/**
 * 仅图片的文件选择范围：首页图像映射的底图上传入口专用（PNG/JPG/WEBP/GIF），
 * 与素材库的 MEDIA_ACCEPT 独立，避免首页拖入视频/音频文件。
 */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif";
/**
 * 仅视频 / 仅音频的文件选择范围，供场景列表的导入入口限定类型。
 * 直接由 `MEDIA_ACCEPT` 与上面的扩展名表推导，避免与素材库导入的 accept 出现第二份。
 * 纯新增导出，既有导入流程行为不变。
 */
export const VIDEO_ACCEPT = MEDIA_ACCEPT.split(",")
  .filter((token) => token.startsWith("video/") || VIDEO_EXTENSIONS.includes(token))
  .join(",");
export const AUDIO_ACCEPT = MEDIA_ACCEPT.split(",")
  .filter((token) => token.startsWith("audio/") || AUDIO_EXTENSIONS.includes(token))
  .join(",");

export type MediaKind = "video" | "audio" | "image";
export type ImportFailure = { name: string; reason: string };
/** 每条就绪记录同时带回原文件，供调用方写入二进制存储。 */
export type ImportedMedia = { asset: Asset; file: File };
export type ImportOutcome = {
  imported: ImportedMedia[];
  failures: ImportFailure[];
};

/** 依据 MIME 与扩展名判断素材类型；无法判断时返回 null。 */
export function mediaKind(file: File): MediaKind | null {
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("image/")) {
    if (IMAGE_MIME.has(type) || IMAGE_EXTENSIONS.some((e) => name.endsWith(e)))
      return "image";
    return null;
  }
  if (VIDEO_EXTENSIONS.some((e) => name.endsWith(e))) return "video";
  if (AUDIO_EXTENSIONS.some((e) => name.endsWith(e))) return "audio";
  if (IMAGE_EXTENSIONS.some((e) => name.endsWith(e))) return "image";
  return null;
}

export const waitFor = (
  el: HTMLMediaElement,
  event: string,
  failure: string,
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    const finish = () => {
      window.clearTimeout(timer);
      el.removeEventListener(event, ok);
      el.removeEventListener("error", no);
    };
    const ok = () => {
      finish();
      resolve();
    };
    const no = () => {
      finish();
      reject(new Error(failure));
    };
    const timer = window.setTimeout(() => {
      finish();
      reject(new Error("读取媒体信息超时"));
    }, PROBE_TIMEOUT_MS);
    el.addEventListener(event, ok);
    el.addEventListener("error", no);
  });

/** 读取媒体时长并生成视频缩略图；失败抛出中文原因。 */
async function probe(
  file: File,
  kind: MediaKind,
): Promise<{ durationMs: number; thumb?: string }> {
  if (kind === "image") return probeImage(file);
  const url = URL.createObjectURL(file);
  const el: HTMLVideoElement | HTMLAudioElement =
    kind === "video"
      ? document.createElement("video")
      : document.createElement("audio");
  el.preload = kind === "video" ? "auto" : "metadata";
  el.muted = true;
  try {
    const ready = waitFor(el, "loadedmetadata", "无法解码该媒体文件");
    el.src = url;
    await ready;
    const seconds = el.duration;
    if (!Number.isFinite(seconds) || seconds <= 0)
      throw new Error("无法读取媒体时长");
    const result: { durationMs: number; thumb?: string } = {
      durationMs: Math.max(1, Math.round(seconds * 1000)),
    };
    if (kind === "video") {
      try {
        result.thumb = await captureThumb(el as HTMLVideoElement);
      } catch {
        // 截帧失败不阻断导入：该素材改用占位插画。
      }
    }
    return result;
  } finally {
    el.removeAttribute("src");
    el.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * 定位到指定时刻经 canvas 截一帧，输出高度受限的 JPEG dataURL。
 * `atSeconds` 默认取导入素材的截帧位置（约 0.5s）；场景封面截取传入片段入点
 * 偏移，既有导入流程不传该参数，行为与之前完全一致。
 */
export async function captureThumb(
  video: HTMLVideoElement,
  atSeconds: number = THUMB_AT_SECONDS,
): Promise<string | undefined> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return undefined;
  const seeked = waitFor(video, "seeked", "无法读取视频画面");
  video.currentTime = Math.min(atSeconds, Math.max(0, video.duration - 0.05));
  await seeked;
  const scale = Math.min(1, THUMB_MAX_HEIGHT / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", THUMB_QUALITY);
}

/**
 * 图片探测（首页底图专用）：用 <img> 读自然尺寸并生成受限高度的缩略图。
 * GIF 取首帧静态展示；图片本身即画面，durationMs 恒为 0。失败抛出中文原因。
 */
async function probeImage(file: File): Promise<{ durationMs: number; thumb?: string }> {
  const url = URL.createObjectURL(file);
  const img = document.createElement("img");
  img.decoding = "async";
  try {
    const ready = waitFor(img as unknown as HTMLMediaElement, "load", "无法解码该图片文件");
    img.src = url;
    await ready;
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!width || !height) throw new Error("无法读取图片尺寸");
    let thumb: string | undefined;
    try {
      const scale = Math.min(1, THUMB_MAX_HEIGHT / height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        thumb = canvas.toDataURL("image/jpeg", THUMB_QUALITY);
      }
    } catch {
      // 缩略图失败不阻断导入。
    }
    return { durationMs: 0, thumb };
  } finally {
    img.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

/**
 * 依次导入一批文件：单个文件失败只记录原因，不影响同批其他文件。
 */
export async function importMediaFiles(files: File[]): Promise<ImportOutcome> {
  const imported: ImportedMedia[] = [];
  const failures: ImportFailure[] = [];
  for (const file of files) {
    const kind = mediaKind(file);
    if (!kind) {
      const mime = file.type.toLowerCase();
      failures.push({
        name: file.name,
        reason: mime.startsWith("image/")
          ? "只支持 PNG / JPG / WEBP / GIF 图片"
          : "不是支持的视频、音频或图片格式",
      });
      continue;
    }
    try {
      const { durationMs, thumb } = await probe(file, kind);
      const asset: Asset = {
        id: uid("ast_"),
        name: file.name,
        type: kind,
        durationMs,
        source: file.name,
      };
      if (thumb) asset.thumb = thumb;
      imported.push({ asset, file });
    } catch (e) {
      failures.push({
        name: file.name,
        reason: e instanceof Error ? e.message : "媒体探测失败",
      });
    }
  }
  return { imported, failures };
}
