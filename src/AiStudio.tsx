import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import {
  AI_PRESETS,
  aiSettingsReady,
  applyAiPlan,
  describeOp,
  explainRequestError,
  loadAiSettings,
  matchAiPreset,
  planAttachEnding,
  planFromPrompt,
  previewAiPlan,
  projectDigest,
  requestAiPlan,
  reviewStory,
  saveAiSettings,
  writableOps,
  type AiPlan,
  type AiSettings,
} from "./aiPlan";
import type { Issue } from "./validation";
import type { Project, Scene } from "./model";
import { describeRoute, exploreRoutes } from "./runtime";

const EXAMPLE = `新增场景 公路
新增场景 走廊
把入口设为 公路
在公路加选择「要不要过去」：进去->走廊；留下
走廊设为结局 你走进了没有灯的走廊`;

function settingsEqual(a: AiSettings, b: AiSettings) {
  return (
    a.baseUrl === b.baseUrl &&
    a.model === b.model &&
    a.apiKey === b.apiKey &&
    a.imageModel === b.imageModel &&
    a.videoModel === b.videoModel
  );
}

export default function AiStudio({
  project,
  scene,
  edit,
  goScene,
  notify,
}: {
  project: Project;
  scene: Scene | undefined;
  edit: (fn: (project: Project) => void) => void;
  goScene: (id: string) => void;
  notify: (message: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [plan, setPlan] = useState<AiPlan | null>(null);
  const [freshIssues, setFreshIssues] = useState<Issue[]>([]);
  const [routeLines, setRouteLines] = useState<string[] | null>(null);
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());
  const [saved, setSaved] = useState<AiSettings>(() => loadAiSettings());
  const [preset, setPreset] = useState(() => matchAiPreset(loadAiSettings()));
  const [useModel, setUseModel] = useState(() => aiSettingsReady(loadAiSettings()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const ready = aiSettingsReady(settings);
  const dirty = !settingsEqual(settings, saved);
  const steps = plan ? writableOps(plan) : [];

  useEffect(() => () => abortRef.current?.abort("cancel"), []);

  function showPlan(next: AiPlan) {
    setPlan(next);
    setRouteLines(null);
    setFreshIssues(writableOps(next).length ? previewAiPlan(project, next).fresh : []);
    setError("");
  }

  async function generate() {
    const text = prompt.trim();
    if (!text) {
      setError("先写你想改的剧情。");
      return;
    }
    abortRef.current?.abort("cancel");
    setError("");
    setPlan(null);
    setFreshIssues([]);
    setRouteLines(null);
    if (useModel && ready) {
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      try {
        showPlan(await requestAiPlan(project, text, settings, scene?.name, { signal: controller.signal }));
      } catch (reason) {
        if (controller.signal.aborted && controller.signal.reason === "cancel") {
          setError("已取消。");
        } else {
          setError(explainRequestError(reason, "模型没有响应"));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(false);
      }
      return;
    }
    showPlan(planFromPrompt(project, text, scene?.name));
  }

  function cancelGenerate() {
    abortRef.current?.abort("cancel");
  }

  function apply() {
    if (!plan || !steps.length) return;
    let touched: string | null = null;
    let applied = 0;
    const notes: string[] = [];
    edit((draft) => {
      const result = applyAiPlan(draft, plan);
      touched = result.touchedSceneId;
      applied = result.applied;
      notes.push(...result.notes);
    });
    if (touched) goScene(touched);
    setPlan(null);
    setPrompt("");
    notify(
      notes.length
        ? `已写入 ${applied} 步。${notes[0]}`
        : `已写入 ${applied} 步，可以撤销。`,
    );
  }

  function saveConnection() {
    saveAiSettings(settings);
    setSaved(settings);
    setUseModel(aiSettingsReady(settings));
    setPreset(matchAiPreset(settings));
    notify(aiSettingsReady(settings) ? "模型连接已保存在这台浏览器。" : "已清掉模型连接，接下来只用本地指令。");
  }

  function updateSettings(patch: Partial<AiSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    setPreset(matchAiPreset(next));
  }

  const digest = useMemo(() => projectDigest(project), [project]);

  return (
    <section className="ai-studio panel" data-testid="ai-studio">
      <div className="panel-heading">
        <span>
          <Sparkles size={15} />
          AI 编排
        </span>
        <span className="muted">
          {scene ? `当前场景 · ${scene.name}` : "还没有选中场景"}
        </span>
      </div>
      <div className="ai-studio-body">
        <div className="ai-main">
          <div className="ai-chips">
            <button
              type="button"
              className="ai-chip"
              data-testid="ai-review"
              onClick={() => showPlan(reviewStory(project))}
            >
              结构体检
            </button>
            <button
              type="button"
              className="ai-chip"
              data-testid="ai-attach-ending"
              onClick={() => showPlan(planAttachEnding(scene?.name))}
            >
              从这里接结局
            </button>
            <button
              type="button"
              className="ai-chip"
              data-testid="ai-routes"
              onClick={() => {
                setPlan(null);
                setFreshIssues([]);
                setError("");
                setRouteLines(describeRoute(project, exploreRoutes(project)));
              }}
            >
              路线模拟
            </button>
          </div>
          {routeLines && (
            <div className="ai-plan" data-testid="ai-route-report">
              <strong>按试玩规则走出来的结局</strong>
              <ol>
                {routeLines.map((line) => (
                  <li key={line} className="is-note">
                    {line}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <label className="ai-prompt">
            <span>想改什么</span>
            <textarea
              data-testid="ai-prompt"
              rows={6}
              value={prompt}
              placeholder="一行一个动作。例如：新增场景 走廊。Ctrl+Enter 出方案。"
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  if (!busy) void generate();
                }
              }}
            />
          </label>
          <div className="ai-actions">
            <button
              type="button"
              className="primary"
              data-testid="ai-generate"
              disabled={busy}
              onClick={() => void generate()}
            >
              {busy ? "正在问模型…" : useModel && ready ? "让模型出方案" : "按指令出方案"}
            </button>
            {busy ? (
              <button
                type="button"
                className="subtle"
                data-testid="ai-cancel"
                onClick={cancelGenerate}
              >
                取消
              </button>
            ) : (
              <button
                type="button"
                className="subtle"
                onClick={() => {
                  setPrompt(EXAMPLE);
                  setError("");
                }}
              >
                填入示例
              </button>
            )}
          </div>
          {error && (
            <p className="error-banner" role="alert">
              {error}
            </p>
          )}
          {plan && (
            <div className="ai-plan" data-testid="ai-plan">
              <strong>{plan.summary}</strong>
              <ol>
                {plan.ops.map((op, index) => (
                  <li key={`${op.type}-${index}`} className={op.type === "say" ? "is-note" : ""}>
                    {describeOp(op)}
                  </li>
                ))}
              </ol>
              {freshIssues.length > 0 && (
                <div className="ai-check" data-testid="ai-check">
                  <span>写入后新出现的检查</span>
                  <ul>
                    {freshIssues.slice(0, 6).map((issue) => (
                      <li key={`${issue.code}-${issue.message}`}>
                        {issue.severity === "block" ? "阻断" : "警告"} · {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="ai-actions">
                <button
                  type="button"
                  className="primary"
                  data-testid="ai-apply"
                  disabled={!steps.length}
                  onClick={apply}
                >
                  写入项目
                </button>
                <button
                  type="button"
                  className="subtle"
                  data-testid="ai-discard"
                  onClick={() => {
                    setPlan(null);
                    setFreshIssues([]);
                  }}
                >
                  不采用
                </button>
              </div>
            </div>
          )}
        </div>
        <aside className="ai-side">
          <section className="ai-card">
            <span className="eyebrow">当前工程</span>
            <pre className="ai-digest">{digest}</pre>
          </section>
          <form
            className="ai-card ai-settings"
            onSubmit={(event) => {
              event.preventDefault();
              saveConnection();
            }}
          >
            <span className="eyebrow">模型连接</span>
            <p>密钥只留在这台浏览器，点保存后才会用于出图和出视频。本地模型可以不填密钥。</p>
            <label>
              接入方式
              <select
                aria-label="模型接入方式"
                data-testid="ai-preset"
                value={preset}
                onChange={(event) => {
                  const next = event.target.value;
                  setPreset(next);
                  const found = AI_PRESETS.find((item) => item.id === next);
                  if (!found || found.id === "custom") return;
                  if (found.id === "local") {
                    const cleared = { ...settings, baseUrl: "", model: "" };
                    setSettings(cleared);
                    setUseModel(false);
                    return;
                  }
                  setSettings({
                    ...settings,
                    baseUrl: found.baseUrl,
                    model: found.model,
                  });
                  setUseModel(true);
                }}
              >
                {AI_PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              接口地址
              <input
                aria-label="模型接口地址"
                value={settings.baseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(event) => updateSettings({ baseUrl: event.target.value })}
              />
            </label>
            <label>
              模型
              <input
                aria-label="模型名称"
                value={settings.model}
                placeholder="qwen2.5"
                onChange={(event) => updateSettings({ model: event.target.value })}
              />
            </label>
            <div className="ai-settings-grid">
              <label>
                出图模型
                <input
                  aria-label="出图模型"
                  value={settings.imageModel}
                  placeholder="dall-e-3"
                  onChange={(event) => updateSettings({ imageModel: event.target.value })}
                />
              </label>
              <label>
                出视频模型
                <input
                  aria-label="出视频模型"
                  value={settings.videoModel}
                  placeholder="sora-2"
                  onChange={(event) => updateSettings({ videoModel: event.target.value })}
                />
              </label>
            </div>
            <label>
              密钥
              <input
                aria-label="模型密钥"
                type="password"
                autoComplete="off"
                value={settings.apiKey}
                placeholder="本地模型可以留空"
                onChange={(event) => updateSettings({ apiKey: event.target.value })}
              />
            </label>
            <div className="ai-settings-foot">
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={useModel && ready}
                  disabled={!ready}
                  onChange={(event) => setUseModel(event.target.checked)}
                />
                用模型写方案
              </label>
              <button type="submit" className="primary" data-testid="ai-save-connection">
                {dirty ? "保存连接" : "已保存"}
              </button>
            </div>
          </form>
        </aside>
      </div>
    </section>
  );
}
