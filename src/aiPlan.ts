import { blankScene, duration, uid, type Project, type Scene } from "./model";
import { checkProject, type Issue } from "./validation";

/**
 * AI 编排的方案：不论本地指令还是外部模型，最后都落成同一组操作，
 * 确认后一次写入项目（一步撤销）。
 */
export type AiOption = {
  text: string;
  /** 目标场景名。留空且 stay 不为 true 时，选项保持未连接。 */
  target?: string;
  stay?: boolean;
};
export type AiOp =
  | { type: "scene"; name: string }
  | {
      type: "variable";
      name: string;
      varType: "number" | "boolean";
      initial: number | boolean;
    }
  | { type: "entry"; scene: string }
  | { type: "subtitle"; scene: string; text: string; speaker?: string }
  | {
      type: "choice";
      scene: string;
      prompt: string;
      atMs?: number;
      options: AiOption[];
    }
  | { type: "jump"; scene: string; target: string }
  | { type: "ending"; scene: string; text: string }
  | { type: "say"; text: string };

export type AiPlan = {
  summary: string;
  ops: AiOp[];
};

export type AiSettings = {
  baseUrl: string;
  model: string;
  apiKey: string;
  /** 出图模型。空则请求时用 dall-e-3。 */
  imageModel: string;
  /** 出视频模型。空则请求时用 sora-2。 */
  videoModel: string;
};

const SETTINGS_KEY = "storycut.prototype.ai.v1";

export function loadAiSettings(): AiSettings {
  const empty = { baseUrl: "", model: "", apiKey: "", imageModel: "", videoModel: "" };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return {
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
      model: typeof parsed.model === "string" ? parsed.model : "",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      imageModel: typeof parsed.imageModel === "string" ? parsed.imageModel : "",
      videoModel: typeof parsed.videoModel === "string" ? parsed.videoModel : "",
    };
  } catch {
    return empty;
  }
}

export function saveAiSettings(settings: AiSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function aiSettingsReady(settings: AiSettings) {
  return Boolean(settings.baseUrl.trim() && settings.model.trim());
}

function normalizeBase(url: string) {
  return url.trim().replace(/\/$/, "");
}

/** 根据已保存的地址和模型名回显接入方式。对不上现成项时用「自定义」。 */
export function matchAiPreset(settings: AiSettings) {
  const base = normalizeBase(settings.baseUrl);
  const model = settings.model.trim();
  if (!base && !model) return "local";
  const found = AI_PRESETS.find(
    (item) =>
      item.id !== "local" &&
      item.id !== "custom" &&
      normalizeBase(item.baseUrl) === base &&
      item.model === model,
  );
  return found?.id ?? "custom";
}

/** 去掉回显里可能夹带的密钥，避免写进界面或日志。 */
export function scrubSecret(text: string) {
  return text
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(/sk-[A-Za-z0-9_-]+/g, "sk-***");
}

/** 把网络失败、超时和取消说成人话。 */
export function explainRequestError(reason: unknown, fallback: string) {
  if (reason instanceof Error) {
    if (reason.name === "TimeoutError" || /timeout|timed out|超时/i.test(reason.message)) {
      return "等待超时，请稍后再试。";
    }
    if (reason.name === "AbortError" || /abort|已取消/i.test(reason.message)) {
      return "已取消。";
    }
    if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(reason.message)) {
      return "连不上接口。请检查地址是否写对、本机模型是否已启动，以及浏览器是否拦截了跨域请求。";
    }
    return scrubSecret(reason.message) || fallback;
  }
  return fallback;
}

/** 兼容 OpenAI 接口的常用接入。选中后只填地址和模型，密钥仍由用户自己保存。 */
export const AI_PRESETS: Array<{
  id: string;
  label: string;
  baseUrl: string;
  model: string;
}> = [
  { id: "local", label: "只用本地指令", baseUrl: "", model: "" },
  { id: "custom", label: "自定义", baseUrl: "", model: "" },
  {
    id: "ollama",
    label: "本机 Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
];

/** 「这里 / 当前场景」只替换成正在编辑的场景名，不改对白正文里的同词。 */
export function bindSceneWords(prompt: string, sceneName: string | undefined) {
  if (!sceneName) return prompt;
  return prompt
    .replace(/在(?:这里|当前场景|这个场景)/g, `在${sceneName}`)
    .replace(
      /(?:这里|当前场景|这个场景)(?=加(?:一条)?字幕|加选择|播完|播放完成|完成后|设为结局)/g,
      sceneName,
    );
}

const clean = (value: string) =>
  value
    .replace(/^[「"'“]+|[」"'”]+$/g, "")
    .replace(/[。！!？?\s]+$/g, "")
    .trim();

function sceneNamed(project: Project, name: string) {
  const wanted = clean(name);
  return project.scenes.find((scene) => scene.name.trim() === wanted);
}

/** 把一句中文指令收成操作。认不出的句子变成说明，不写入项目。 */
export function planFromPrompt(
  project: Project,
  prompt: string,
  sceneName?: string,
): AiPlan {
  const lines = bindSceneWords(prompt, sceneName)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const ops: AiOp[] = [];
  const missed: string[] = [];
  for (const line of lines) {
    const op = parseLine(line);
    if (op) ops.push(op);
    else missed.push(line);
  }
  if (!ops.length) {
    return {
      summary: project.scenes.length
        ? "这句还对不上现成的编排指令。可以换下面的说法，或先接上模型。"
        : "项目还没有场景。可以先写「新增场景」，再补选择和结局。",
      ops: [
        {
          type: "say",
          text: missed.length
            ? `没看懂：${missed.join(" / ")}`
            : "写一句想改的剧情，例如：新增场景 走廊",
        },
      ],
    };
  }
  if (missed.length)
    ops.push({ type: "say", text: `这几句先跳过：${missed.join(" / ")}` });
  const writable = ops.filter((op) => op.type !== "say").length;
  return {
    summary: `准备写入 ${writable} 步。确认后才会改项目，可以整步撤销。`,
    ops,
  };
}

function parseLine(line: string): AiOp | null {
  const scene = line.match(
    /^(?:新增|添加|加)(?:一个)?场景(?:叫|名为|名字是)?\s*(.+)$/,
  );
  if (scene) {
    const name = clean(scene[1]);
    return name ? { type: "scene", name } : null;
  }
  const variable = line.match(
    /^(?:新增|添加|加)(?:一个)?(?:(数值|数字|布尔|开关)\s*)?变量(?:叫|名为)?\s*(.+)$/,
  );
  if (variable) return parseVariable(variable[1], variable[2]);
  const entry = line.match(
    /^(?:把)?入口(?:场景)?(?:设为|设成|改为|改成|设置为)\s*(.+)$/,
  );
  if (entry) {
    const name = clean(entry[1]);
    return name ? { type: "entry", scene: name } : null;
  }
  const subtitle = line.match(/^在\s*(.+?)\s*加(?:一条)?字幕\s*(.+)$/);
  if (subtitle) {
    const sceneName = clean(subtitle[1]);
    const body = subtitle[2].trim();
    const speaker = body.match(/^(.+?)[，,]\s*说话人\s*(.+)$/);
    const text = clean(speaker ? speaker[1] : body);
    const who = speaker ? clean(speaker[2]) : "";
    if (!sceneName || !text) return null;
    return who
      ? { type: "subtitle", scene: sceneName, text, speaker: who }
      : { type: "subtitle", scene: sceneName, text };
  }
  const choice = line.match(
    /^在\s*(.+?)\s*(?:(\d+(?:\.\d+)?)\s*秒(?:处)?)?\s*加选择(?:点)?\s*(.+)$/,
  );
  if (choice) return parseChoice(choice[1], choice[2], choice[3]);
  const jump = line.match(
    /^(.+?)(?:播放完成|播完|完成后)(?:就)?跳(?:转)?到\s*(.+)$/,
  );
  if (jump) {
    const from = clean(jump[1]);
    const to = clean(jump[2]);
    return from && to ? { type: "jump", scene: from, target: to } : null;
  }
  const ending = line.match(/^(.+?)设为结局\s*(.+)$/);
  if (ending) {
    const sceneName = clean(ending[1]);
    const text = clean(ending[2]);
    return sceneName && text
      ? { type: "ending", scene: sceneName, text }
      : null;
  }
  return null;
}

function parseVariable(kind: string | undefined, rest: string): AiOp | null {
  const tokens = rest.trim().split(/\s+/);
  const name = clean(tokens[0] ?? "");
  if (!name) return null;
  const hint = `${kind ?? ""} ${rest}`;
  const boolean = /布尔|开关|boolean/i.test(hint);
  if (boolean) {
    const initial = /否|false|0/i.test(rest) ? false : /是|true|1/i.test(rest);
    return { type: "variable", name, varType: "boolean", initial };
  }
  const number = rest.match(/-?\d+(?:\.\d+)?/);
  return {
    type: "variable",
    name,
    varType: "number",
    initial: number ? Number(number[0]) : 0,
  };
}

function parseChoice(
  sceneRaw: string,
  seconds: string | undefined,
  rest: string,
): AiOp | null {
  const sceneName = clean(sceneRaw);
  const splitAt = rest.search(/[:：]/);
  const prompt = clean(splitAt >= 0 ? rest.slice(0, splitAt) : rest);
  const tail = splitAt >= 0 ? rest.slice(splitAt + 1) : "";
  const options = tail
    .split(/[；;|、]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(parseOption);
  if (!sceneName || !prompt || options.length < 2) return null;
  const atMs = seconds ? Math.round(Number(seconds) * 1000) : undefined;
  return {
    type: "choice",
    scene: sceneName,
    prompt,
    ...(atMs !== undefined && Number.isFinite(atMs) ? { atMs } : {}),
    options,
  };
}

function parseOption(part: string): AiOption {
  const arrow = part.split(/\s*(?:->|→|=>)\s*/);
  const text = clean(arrow[0] ?? "");
  const target = clean(arrow[1] ?? "");
  if (!target || /^(留下|留在本场|本场)$/.test(target))
    return { text: text || "留下", stay: true };
  return { text: text || target, target };
}

export function describeOp(op: AiOp): string {
  switch (op.type) {
    case "scene":
      return `新增场景「${op.name}」`;
    case "variable":
      return `新增${op.varType === "boolean" ? "开关" : "数值"}变量「${op.name}」，初值 ${String(op.initial)}`;
    case "entry":
      return `把入口设为「${op.scene}」`;
    case "subtitle":
      return `在「${op.scene}」加字幕${op.speaker ? `（${op.speaker}）` : ""}：${op.text}`;
    case "choice":
      return `在「${op.scene}」加选择「${op.prompt}」`;
    case "jump":
      return `「${op.scene}」播完跳到「${op.target}」`;
    case "ending":
      return `「${op.scene}」设为结局「${op.text}」`;
    case "say":
      return op.text;
  }
}

export function writableOps(plan: AiPlan) {
  return plan.ops.filter((op) => op.type !== "say");
}

/** 结构体检：把现有检查收成一份可读方案，不改项目。 */
export function reviewStory(project: Project): AiPlan {
  const issues = checkProject(project);
  const blocks = issues.filter((issue) => issue.severity === "block");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  const endings = project.scenes.filter(
    (scene) => scene.completion.type === "ending",
  ).length;
  const shown = issues.slice(0, 12).map(
    (issue): AiOp => ({
      type: "say",
      text: `${issue.severity === "block" ? "阻断" : "警告"} · ${issue.message}`,
    }),
  );
  if (issues.length > shown.length)
    shown.push({
      type: "say",
      text: `还有 ${issues.length - shown.length} 条，用检查面板可以逐条定位。`,
    });
  if (!shown.length)
    shown.push({
      type: "say",
      text: "没有阻断，也没有警告。入口、跳转和变量引用目前是通的。",
    });
  shown.push({
    type: "say",
    text: `场景 ${project.scenes.length} 个 · 结局 ${endings} 个 · 变量 ${project.variables.length} 个`,
  });
  return {
    summary: blocks.length
      ? `结构体检：${blocks.length} 个阻断。完整试玩前需要先处理。`
      : warnings.length
        ? `结构体检：没有阻断，有 ${warnings.length} 条警告。`
        : "结构体检通过。",
    ops: shown,
  };
}

/** 从当前场景接出一个结局场景，并让当前场景播完跳过去。 */
export function planAttachEnding(sceneName: string | undefined): AiPlan {
  if (!sceneName)
    return {
      summary: "先在左侧选中一个场景，再从这里接结局。",
      ops: [{ type: "say", text: "没有当前场景。" }],
    };
  const endingName = `${sceneName}的结局`;
  return {
    summary: `从「${sceneName}」接出结局「${endingName}」。这会替换该场景现在的完成方式。`,
    ops: [
      { type: "scene", name: endingName },
      { type: "ending", scene: endingName, text: `${sceneName}到此为止` },
      { type: "jump", scene: sceneName, target: endingName },
    ],
  };
}

/** 在副本上试写，列出这次会新冒出来的检查问题。 */
export function previewAiPlan(project: Project, plan: AiPlan) {
  const key = (issue: Issue) =>
    `${issue.severity}:${issue.code}:${issue.sceneId ?? ""}:${issue.message}`;
  const before = new Set(checkProject(project).map(key));
  const draft = structuredClone(project);
  const result = applyAiPlan(draft, plan);
  const fresh = checkProject(draft).filter((issue) => !before.has(key(issue)));
  return { result, fresh };
}

export type AiApplyResult = {
  applied: number;
  notes: string[];
  touchedSceneId: string | null;
};

/** 把方案写进项目。调用方负责克隆；这里直接改传入的对象。 */
export function applyAiPlan(project: Project, plan: AiPlan): AiApplyResult {
  const notes: string[] = [];
  let applied = 0;
  let touchedSceneId: string | null = null;
  const touch = (scene: Scene | undefined) => {
    if (scene) touchedSceneId = scene.id;
  };
  for (const op of plan.ops) {
    if (op.type === "say") continue;
    if (op.type === "scene") {
      if (sceneNamed(project, op.name)) {
        notes.push(`场景「${op.name}」已经有了，跳过。`);
        continue;
      }
      const scene = blankScene(project.scenes.length + 1);
      scene.name = op.name;
      project.scenes.push(scene);
      if (!project.entry) project.entry = scene.id;
      touch(scene);
      applied += 1;
      continue;
    }
    if (op.type === "variable") {
      if (project.variables.some((item) => item.name.trim() === op.name)) {
        notes.push(`变量「${op.name}」已经有了，跳过。`);
        continue;
      }
      project.variables.push({
        id: uid("var"),
        name: op.name,
        type: op.varType,
        initial: op.initial,
      });
      applied += 1;
      continue;
    }
    const scene = sceneNamed(project, op.scene);
    if (!scene) {
      notes.push(`没有场景「${op.scene}」，这一步跳过。`);
      continue;
    }
    if (op.type === "entry") {
      project.entry = scene.id;
      touch(scene);
      applied += 1;
      continue;
    }
    if (op.type === "subtitle") {
      const start = nextSubtitleStart(scene);
      scene.subtitles.push({
        id: uid("sub"),
        text: op.text,
        speaker: op.speaker,
        startMs: start,
        endMs: start + 2000,
      });
      touch(scene);
      applied += 1;
      continue;
    }
    if (op.type === "choice") {
      if (op.options.length < 2) {
        notes.push(`「${op.prompt}」至少要两个选项，跳过。`);
        continue;
      }
      scene.choices.push({
        id: uid("cho"),
        atMs: freeChoiceTime(scene, op.atMs ?? 1000),
        prompt: op.prompt,
        branches: op.options.map((option) => {
          const target = option.target ? sceneNamed(project, option.target) : undefined;
          if (option.target && !target && !option.stay)
            notes.push(`选项「${option.text}」的目标「${option.target}」还不存在，先留空。`);
          const stay = Boolean(option.stay) || target?.id === scene.id;
          return {
            id: uid("bra"),
            text: option.text,
            target: stay ? null : (target?.id ?? null),
            stay: stay || undefined,
            condition: null,
            actions: [],
          };
        }),
      });
      touch(scene);
      applied += 1;
      continue;
    }
    if (op.type === "jump") {
      const target = sceneNamed(project, op.target);
      if (!target) {
        notes.push(`跳转目标「${op.target}」还不存在，跳过。`);
        continue;
      }
      scene.completion = { type: "jump", target: target.id };
      touch(scene);
      applied += 1;
      continue;
    }
    scene.completion = { type: "ending", text: op.text };
    touch(scene);
    applied += 1;
  }
  return { applied, notes, touchedSceneId };
}

function nextSubtitleStart(scene: Scene) {
  let start = 0;
  const length = 2000;
  const overlaps = (at: number) =>
    scene.subtitles.some((item) => at < item.endMs && at + length > item.startMs);
  while (overlaps(start)) {
    const blocker = scene.subtitles.find(
      (item) => start < item.endMs && start + length > item.startMs,
    );
    start = (blocker?.endMs ?? start) + 1;
  }
  return start;
}

function freeChoiceTime(scene: Scene, wanted: number) {
  let at = Math.max(0, Math.round(wanted));
  const taken = new Set(scene.choices.map((choice) => choice.atMs));
  while (taken.has(at)) at += 500;
  const end = duration(scene);
  if (end > 0 && at >= end) return Math.max(0, end - 1);
  return at;
}

export function projectDigest(project: Project) {
  const entry =
    project.scenes.find((scene) => scene.id === project.entry)?.name ?? "未设置";
  const scenes = project.scenes.slice(0, 40).map((scene) => {
    const completion = scene.completion;
    const next =
      completion.type === "ending"
        ? `结局「${completion.text}」`
        : completion.type === "jump"
          ? `播完跳到 ${project.scenes.find((item) => item.id === completion.target)?.name ?? "未连接"}`
          : "按条件跳转";
    return `- ${scene.name}（${scene.choices.length} 个选择，${next}）`;
  });
  const hidden = Math.max(0, project.scenes.length - 40);
  const variables = project.variables
    .slice(0, 40)
    .map((item) => `- ${item.name} ${item.type} = ${String(item.initial)}`);
  return [
    `项目：${project.name}`,
    `入口：${entry}`,
    "场景：",
    scenes.join("\n") || "- （还没有）",
    hidden ? `其余 ${hidden} 个场景省略` : "",
    "变量：",
    variables.join("\n") || "- （还没有）",
  ]
    .filter(Boolean)
    .join("\n");
}

const SYSTEM = `你是互动影视编排助手。只输出一个 JSON 对象，不要解释。用户说「这里」「当前场景」时，指消息开头正在编辑的场景。不要删除已有场景。
格式：{"summary":"一句话","ops":[...]}
ops 的 type 只能是 scene、variable、entry、subtitle、choice、jump、ending。
scene: {"type":"scene","name":"场景名"}
variable: {"type":"variable","name":"变量名","varType":"number"|"boolean","initial":0}
entry: {"type":"entry","scene":"场景名"}
subtitle: {"type":"subtitle","scene":"场景名","text":"字幕","speaker":"可省略"}
choice: {"type":"choice","scene":"场景名","prompt":"提示","atMs":1000,"options":[{"text":"选项","target":"场景名"},{"text":"留下","stay":true}]}
jump: {"type":"jump","scene":"场景名","target":"场景名"}
ending: {"type":"ending","scene":"场景名","text":"结局名"}
场景名必须用项目里已有的名字，或先用 scene 建出来。不要发明素材、不要输出 markdown。`;

function completionsUrl(baseUrl: string) {
  const trimmed = baseUrl.trim().replace(/\/$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("模型没有返回可写入的方案");
  return JSON.parse(body.slice(start, end + 1));
}

export function normalizePlan(raw: unknown): AiPlan {
  if (!raw || typeof raw !== "object") throw new Error("方案格式不对");
  const record = raw as { summary?: unknown; ops?: unknown };
  if (!Array.isArray(record.ops)) throw new Error("方案里没有操作列表");
  const ops: AiOp[] = [];
  for (const item of record.ops) {
    const op = normalizeOp(item);
    if (op) ops.push(op);
  }
  const summary =
    typeof record.summary === "string" && record.summary.trim()
      ? record.summary.trim()
      : ops.length
        ? `模型准备了 ${ops.length} 步`
        : "模型没有给出可写入的步骤";
  if (!ops.length) {
    return {
      summary,
      ops: [{ type: "say", text: "模型没有给出可写入的步骤。可以换一种说法，或改用本地指令。" }],
    };
  }
  return { summary, ops };
}

function normalizeOp(item: unknown): AiOp | null {
  if (!item || typeof item !== "object") return null;
  const op = item as Record<string, unknown>;
  const text = (key: string) => (typeof op[key] === "string" ? clean(op[key]) : "");
  if (op.type === "scene" && text("name")) return { type: "scene", name: text("name") };
  if (op.type === "variable" && text("name")) {
    const varType = op.varType === "boolean" ? "boolean" : "number";
    const initial =
      varType === "boolean"
        ? op.initial === true
        : typeof op.initial === "number" && Number.isFinite(op.initial)
          ? op.initial
          : 0;
    return { type: "variable", name: text("name"), varType, initial };
  }
  if (op.type === "entry" && text("scene")) return { type: "entry", scene: text("scene") };
  if (op.type === "subtitle" && text("scene") && text("text")) {
    const speaker = text("speaker");
    return speaker
      ? { type: "subtitle", scene: text("scene"), text: text("text"), speaker }
      : { type: "subtitle", scene: text("scene"), text: text("text") };
  }
  if (op.type === "choice" && text("scene") && text("prompt") && Array.isArray(op.options)) {
    const options: AiOption[] = [];
    for (const option of op.options) {
      if (!option || typeof option !== "object") continue;
      const row = option as Record<string, unknown>;
      const label = typeof row.text === "string" ? clean(row.text) : "";
      if (!label) continue;
      const target = typeof row.target === "string" ? clean(row.target) : "";
      options.push(
        row.stay === true || !target
          ? { text: label, stay: true }
          : { text: label, target },
      );
    }
    if (options.length < 2) return null;
    const atMs =
      typeof op.atMs === "number" && Number.isFinite(op.atMs)
        ? Math.round(op.atMs)
        : undefined;
    return {
      type: "choice",
      scene: text("scene"),
      prompt: text("prompt"),
      ...(atMs !== undefined ? { atMs } : {}),
      options,
    };
  }
  if (op.type === "jump" && text("scene") && text("target"))
    return { type: "jump", scene: text("scene"), target: text("target") };
  if (op.type === "ending" && text("scene") && text("text"))
    return { type: "ending", scene: text("scene"), text: text("text") };
  if (op.type === "say" && text("text")) return { type: "say", text: text("text") };
  return null;
}

export type RequestAiPlanOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

function messageContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const rec = payload as Record<string, unknown>;
  const choice = Array.isArray(rec.choices) ? rec.choices[0] : undefined;
  const row = choice && typeof choice === "object" ? (choice as Record<string, unknown>) : undefined;
  const message = row?.message && typeof row.message === "object" ? (row.message as Record<string, unknown>) : undefined;
  const raw = message?.content ?? row?.text ?? rec.output_text ?? rec.content;
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object") {
          const item = part as Record<string, unknown>;
          if (typeof item.text === "string") return item.text;
          if (typeof item.content === "string") return item.content;
        }
        return "";
      })
      .join("");
  }
  return "";
}

function statusError(status: number, detail: string) {
  if (status === 401 || status === 403) return "模型接口拒绝了这次请求。请检查密钥是否填写正确。";
  if (status === 429) return "模型接口正忙或额度用完，请稍后再试。";
  return `模型接口返回 ${status}${detail ? `：${detail}` : ""}`;
}

/** 把当前项目和用户的话发给已配置的 OpenAI 兼容接口。密钥只出现在这次请求里。 */
export async function requestAiPlan(
  project: Project,
  prompt: string,
  settings: AiSettings,
  sceneName?: string,
  options: RequestAiPlanOptions = {},
): Promise<AiPlan> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 60_000;
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  const onParent = () => controller.abort(options.signal?.reason ?? "cancel");
  options.signal?.addEventListener("abort", onParent);
  try {
    const response = await fetch(completionsUrl(settings.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(settings.apiKey.trim()
          ? { Authorization: `Bearer ${settings.apiKey.trim()}` }
          : {}),
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.model.trim(),
        temperature: 0.2,
        messages: [
          { role: "system", content: SYSTEM },
          {
            role: "user",
            content: `当前正在编辑的场景：${sceneName || "未选中"}\n${projectDigest(project)}\n\n要做的修改：\n${bindSceneWords(prompt, sceneName).trim()}`,
          },
        ],
      }),
    });
    if (!response.ok) {
      const detail = scrubSecret((await response.text()).slice(0, 180));
      throw new Error(statusError(response.status, detail));
    }
    const payload = (await response.json()) as unknown;
    const content = messageContent(payload);
    if (!content) throw new Error("模型没有返回内容");
    return normalizePlan(extractJson(content));
  } catch (reason) {
    if (reason instanceof Error && /模型接口|模型没有|方案/.test(reason.message)) throw reason;
    if (controller.signal.aborted) {
      const why = controller.signal.reason;
      if (why === "timeout" || options.signal?.reason === "timeout") {
        throw new Error("模型响应超时，请稍后再试。");
      }
      throw new Error("已取消。");
    }
    throw new Error(explainRequestError(reason, "模型没有响应"));
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onParent);
  }
}
