import {
  explainRequestError,
  scrubSecret,
  type AiSettings,
} from "./aiPlan";

export type VisualGenOptions = {
  signal?: AbortSignal;
  /** 轮询间隔。正式请求默认 5 秒，测试可设为 0。 */
  pollMs?: number;
  /** 最多轮询次数。默认 36 次。 */
  maxPolls?: number;
};

/** 出图 / 出视频只需要接口地址。本地模型可以不填密钥。 */
export function visualApiReady(settings: AiSettings) {
  return Boolean(settings.baseUrl.trim());
}

/** 把一句画面描述交给兼容 OpenAI 的出图 / 出视频接口，拿回可导入的文件。 */
export async function createVisualFile(
  sentence: string,
  kind: "image" | "video",
  settings: AiSettings,
  options: VisualGenOptions = {},
): Promise<File> {
  const base = settings.baseUrl.trim().replace(/\/$/, "");
  const key = settings.apiKey.trim();
  if (!base) throw new Error("先在 AI 编排里填好接口地址。");
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  try {
    if (kind === "image") return await createImageFile(sentence, settings, base, headers, options);
    return await createVideoFile(sentence, settings, base, headers, options);
  } catch (reason) {
    if (reason instanceof Error && /生成失败|不能出视频|没有返回|超时|已取消|先在 AI/.test(reason.message)) {
      throw reason;
    }
    throw new Error(explainRequestError(reason, kind === "image" ? "画面生成失败" : "视频生成失败"));
  }
}

function endpoint(base: string, suffix: string) {
  return base.endsWith(suffix) ? base : `${base}${suffix}`;
}

async function createImageFile(
  sentence: string,
  settings: AiSettings,
  base: string,
  headers: Record<string, string>,
  options: VisualGenOptions,
): Promise<File> {
  const model = settings.imageModel.trim() || "dall-e-3";
  const url = endpoint(base, "/images/generations");
  const request = async (body: Record<string, unknown>) =>
    fetch(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  const withFormat = {
    model,
    prompt: sentence,
    n: 1,
    size: "1024x1024",
    response_format: "b64_json",
  };
  let response = await request(withFormat);
  if (!response.ok) {
    const first = await failText(response, "画面");
    response = await request({ model, prompt: sentence, n: 1, size: "1024x1024" });
    if (!response.ok) {
      const second = await request({ model, prompt: sentence, n: 1 });
      if (!second.ok) throw new Error(first);
      response = second;
    }
  }
  const blob = await blobFromMediaPayload(await response.json(), headers, options.signal);
  const type = blob.type || "image/png";
  const ext = type.includes("jpeg") || type.includes("jpg") ? "jpg" : type.includes("webp") ? "webp" : "png";
  return new File([blob], `画面-${stamp()}.${ext}`, { type });
}

async function createVideoFile(
  sentence: string,
  settings: AiSettings,
  base: string,
  headers: Record<string, string>,
  options: VisualGenOptions,
): Promise<File> {
  const model = settings.videoModel.trim() || "sora-2";
  const body = new FormData();
  body.set("model", model);
  body.set("prompt", sentence);
  body.set("seconds", "4");
  body.set("size", "1280x720");
  const started = await fetch(endpoint(base, "/videos"), {
    method: "POST",
    headers,
    body,
    signal: options.signal,
  });
  if (started.status === 404 || started.status === 405) {
    throw new Error("这个接口不能出视频。可以先生成画面，或换一个带视频模型的地址。");
  }
  if (!started.ok) throw new Error(await failText(started, "视频"));
  const payload = (await started.json()) as unknown;
  const immediate = readMedia(payload);
  if (immediate) {
    const blob = await blobFromMedia(immediate, headers, options.signal);
    return new File([blob], `视频-${stamp()}.mp4`, { type: blob.type || "video/mp4" });
  }
  const job = readVideoJob(payload);
  if (!job) throw new Error("视频接口没有返回任务或文件。");
  const ready = await pollVideo(base, job, headers, options, payload);
  const fromJob = readMedia(ready.payload) ?? readJobFile(ready.payload);
  if (fromJob) {
    const blob = await blobFromMedia(fromJob, headers, options.signal);
    return new File([blob], `视频-${stamp()}.mp4`, { type: blob.type || "video/mp4" });
  }
  const content = await fetch(`${endpoint(base, "/videos")}/${ready.id}/content`, {
    headers,
    signal: options.signal,
  });
  if (!content.ok) throw new Error(await failText(content, "视频文件"));
  const blob = await content.blob();
  return new File([blob], `视频-${stamp()}.mp4`, { type: blob.type || "video/mp4" });
}

async function pollVideo(
  base: string,
  id: string,
  headers: Record<string, string>,
  options: VisualGenOptions,
  firstPayload?: unknown,
) {
  const pollMs = options.pollMs ?? 5000;
  const maxPolls = options.maxPolls ?? 36;
  let payload = firstPayload;
  for (let attempt = 0; attempt <= maxPolls; attempt++) {
    if (attempt > 0 || payload === undefined) {
      if (attempt > 0 && pollMs > 0) await wait(pollMs, options.signal);
      const response = await fetch(`${endpoint(base, "/videos")}/${id}`, {
        headers,
        signal: options.signal,
      });
      if (!response.ok) throw new Error(await failText(response, "视频进度"));
      payload = await response.json();
    }
    const status = readJobStatus(payload);
    if (status === "completed") return { id, payload };
    if (status === "failed") {
      const message =
        payload && typeof payload === "object"
          ? (payload as { error?: { message?: string }; message?: string }).error?.message ||
            (payload as { message?: string }).message
          : undefined;
      throw new Error(message || "视频生成失败");
    }
  }
  throw new Error("视频生成超时，请稍后再试。");
}

export function readMedia(payload: unknown): { b64?: string; url?: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const rows: unknown[] = [];
  if (Array.isArray(record.data)) rows.push(...record.data);
  if (Array.isArray(record.images)) rows.push(...record.images);
  if (Array.isArray(record.output)) rows.push(...record.output);
  rows.push(record);
  for (const row of rows) {
    const media = readMediaRow(row);
    if (media) return media;
  }
  return null;
}

function readMediaRow(row: unknown): { b64?: string; url?: string } | null {
  if (typeof row === "string" && row) {
    if (row.startsWith("data:") || /^https?:\/\//i.test(row) || isProbablyB64(row)) {
      return row.startsWith("data:") || /^https?:\/\//i.test(row) ? { url: row } : { b64: row };
    }
    return null;
  }
  if (!row || typeof row !== "object") return null;
  const rec = row as Record<string, unknown>;
  const b64Keys = ["b64_json", "b64", "base64", "image_base64"];
  for (const key of b64Keys) {
    if (typeof rec[key] === "string" && rec[key]) return { b64: rec[key] as string };
  }
  const urlKeys = ["url", "image_url", "video_url", "file_url", "download_url"];
  for (const key of urlKeys) {
    const value = rec[key];
    if (typeof value === "string" && value) return { url: value };
    if (value && typeof value === "object" && typeof (value as { url?: unknown }).url === "string") {
      return { url: (value as { url: string }).url };
    }
  }
  return null;
}

function isProbablyB64(value: string) {
  return value.length > 80 && !value.includes(" ") && /^[A-Za-z0-9+/=\s]+$/.test(value);
}

export function readVideoJob(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const rec = payload as Record<string, unknown>;
  for (const key of ["id", "task_id", "video_id", "job_id"]) {
    if (typeof rec[key] === "string" && rec[key]) return rec[key] as string;
  }
  return null;
}

export function readJobStatus(payload: unknown): "completed" | "failed" | "pending" | null {
  if (!payload || typeof payload !== "object") return null;
  const status = String((payload as { status?: unknown }).status ?? "").toLowerCase();
  if (!status) return null;
  if (["completed", "succeeded", "success", "done", "ready"].includes(status)) return "completed";
  if (["failed", "error", "cancelled", "canceled", "expired"].includes(status)) return "failed";
  return "pending";
}

function readJobFile(payload: unknown): { b64?: string; url?: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const rec = payload as Record<string, unknown>;
  return readMedia(rec.result) ?? readMedia(rec.video) ?? readMedia(rec.output) ?? null;
}

async function blobFromMediaPayload(
  payload: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
) {
  const media = readMedia(payload);
  if (!media) throw new Error("接口没有返回画面数据。");
  return blobFromMedia(media, headers, signal);
}

async function blobFromMedia(
  media: { b64?: string; url?: string },
  headers: Record<string, string>,
  signal?: AbortSignal,
) {
  if (media.b64) return b64ToBlob(media.b64);
  const raw = media.url!;
  if (raw.startsWith("data:")) return dataUrlToBlob(raw);
  const withAuth = await fetch(raw, { headers, signal });
  if (withAuth.ok) return withAuth.blob();
  if (headers.Authorization) {
    const plain = await fetch(raw, { signal });
    if (plain.ok) return plain.blob();
  }
  throw new Error("下载生成结果失败。");
}

function dataUrlToBlob(url: string) {
  const match = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
  if (!match) throw new Error("接口没有返回画面数据。");
  const type = match[1] || "image/png";
  const data = match[3];
  if (match[2]) return b64ToBlob(data, type);
  return new Blob([decodeURIComponent(data)], { type });
}

export function b64ToBlob(b64: string, type = "image/png") {
  const cleaned = b64.includes(",") ? b64.slice(b64.indexOf(",") + 1) : b64;
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function failText(response: Response, what: string) {
  const detail = scrubSecret((await response.text()).slice(0, 160));
  if (response.status === 401 || response.status === 403) {
    return `${what}生成失败：接口拒绝了这次请求。请检查密钥是否填写正确。`;
  }
  if (response.status === 429) {
    return `${what}生成失败：接口正忙或额度用完，请稍后再试。`;
  }
  return `${what}生成失败（${response.status}）${detail ? `：${detail}` : ""}`;
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("已取消。", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("已取消。", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const stamp = () => new Date().toISOString().slice(11, 19).replace(/:/g, "");
