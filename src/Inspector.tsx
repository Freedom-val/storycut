import { useRef, useState, type ReactNode } from "react";
import { ArrowRight, Plus, Trash2, GitBranch, Flag, ImagePlus } from "lucide-react";
import { Field, Num, Text } from "./Fields";
import SceneArt from "./SceneArt";
import { captureThumb, waitFor } from "./mediaImport";
import { ensureMediaUrl, mediaUrl } from "./mediaStore";
import { assignAudioLanes } from "./clipOps";
import {
  duration,
  isCompare,
  STILL_MAX_MS,
  uid,
  type Project,
  type Scene,
  type Selection,
  type Branch,
  type Value,
  type Var,
  type Op,
  type SubtitleStyle,
  type SubtitleFontKey,
} from "./model";
import { describeCondition, describeRoute, exploreRoutes } from "./runtime";
import { olderSnapshot } from "./storage";
type Props = {
  project: Project;
  scene: Scene | undefined;
  selection: Selection | null;
  edit: (fn: (p: Project) => void) => void;
  select: (sel: Selection) => void;
  goScene: (id: string) => void;
  notify: (s: string) => void;
};
/** 在作用域内第一个文本输入的光标处插入 token（FR-022 编辑辅助）。 */
function insertToken(scope: HTMLElement | null, token: string) {
  const el = scope?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    "input, textarea",
  );
  if (!el) return;
  el.focus();
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  el.setRangeText(token, start, end, "end");
  // 派发原生 input 让 React 的 onChange（Text 的草稿态）同步插入后的值；
  // 提交仍走既有失焦 / 回车路径，不改输入组件结构。
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
/** 文本字段旁的「插入变量」下拉：列出全部变量，选中即在光标处插入 {{id}}。
 * aria-label 用短词（插入变量·字幕 等），刻意不包含字段名全串——getByLabel
 * 按子串匹配，避免与相邻输入框的 aria-label（如「字幕文本」）产生歧义。 */
function VariableInsert({
  kind,
  slug,
  variables,
  children,
}: {
  kind: string;
  slug: string;
  variables: Var[];
  children: ReactNode;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);
  if (!variables.length) return <>{children}</>;
  return (
    <div className="text-with-insert" ref={scopeRef}>
      {children}
      <select
        className="insert-variable"
        data-testid={`insert-variable-${kind}`}
        aria-label={`插入变量·${slug}`}
        onChange={(e) => {
          const id = e.target.value;
          if (id) insertToken(scopeRef.current, `{{${id}}}`);
          e.target.value = "";
        }}
      >
        <option value="">插入变量…</option>
        {variables.map((v) => (
          <option key={v.id} value={v.id}>{`${v.name}（{{${v.id}}}）`}</option>
        ))}
      </select>
    </div>
  );
}
export function ValueInput({
  variable,
  value,
  change,
  label,
}: {
  variable: Var | undefined;
  value: Value;
  change: (v: Value) => void;
  label: string;
}) {
  return variable?.type === "boolean" ? (
    <Field label={label}>
      <select
        aria-label={label}
        value={String(value)}
        onChange={(e) => change(e.target.value === "true")}
      >
        <option value="false">false · 否</option>
        <option value="true">true · 是</option>
      </select>
    </Field>
  ) : (
    <Num label={label} value={Number(value)} onChange={change} step={0.01} />
  );
}
/** 字幕字体选项：系统字体栈（版权红线：只引用系统字体名，不打包 / 外链字体文件）。 */
const SUBTITLE_FONT_OPTIONS: Array<{
  key: SubtitleFontKey;
  label: string;
}> = [
  { key: "sans", label: "无衬线（系统默认）" },
  { key: "hei", label: "黑体" },
  { key: "song", label: "宋体" },
  { key: "kai", label: "楷体" },
  { key: "fang", label: "仿宋" },
  { key: "mono", label: "等宽" },
];

export default function Inspector({
  project: p,
  scene: s,
  selection: sel,
  edit,
  select,
  goScene,
  notify,
}: Props) {
  const patch = (fn: (s: Scene) => void) =>
    edit((p) => {
      const sc = p.scenes.find((x) => x.id === s?.id);
      if (sc) fn(sc);
    });
  const choice = s?.choices.find(
    (c) => c.id === sel?.id || c.branches.some((b) => b.id === sel?.id),
  );
  const branch = choice?.branches.find((b) => b.id === sel?.id);
  const video = s?.videos.find((x) => x.id === sel?.id),
    sub = s?.subtitles.find((x) => x.id === sel?.id),
    audio = s?.audios.find((x) => x.id === sel?.id);
  /** 字幕样式补丁：改动落在 style 副本上（一条编辑 = 一步撤销）；清空到全缺省时整字段删除。 */
  const patchStyle = (fn: (st: SubtitleStyle) => void) =>
    patch((sc) => {
      const t = sc.subtitles.find((v) => v.id === sub?.id);
      if (!t) return;
      const next: SubtitleStyle = { ...t.style };
      fn(next);
      if (Object.keys(next).length) t.style = next;
      else delete t.style;
    });
  // 场景封面：以场景首个视频作为截帧来源；仅本地导入素材（带 source）有真实画面可截。
  const coverClip = s?.videos[0],
    coverAsset = coverClip
      ? p.assets.find((a) => a.id === coverClip.assetId)
      : undefined,
    coverCapturable = Boolean(coverClip && coverAsset?.source);
  const coverIsImage = coverAsset?.type === "image";
  /** 视频从入点后 500ms 截帧；静图用原图生成高度受限缩略图。结果写入 scene.thumb。 */
  async function captureCover() {
    if (!coverClip || !coverAsset?.source) return;
    let url = mediaUrl(coverAsset.id);
    if (!url) url = await ensureMediaUrl(coverAsset.id);
    if (!url) {
      notify(coverIsImage ? "无法读取该图片文件，封面生成失败。" : "无法读取该视频文件，封面截取失败。");
      return;
    }
    if (coverAsset.type === "image") {
      if (coverAsset.thumb) {
        patch((sc) => {
          sc.thumb = coverAsset.thumb;
        });
        notify("已用静态图更新场景封面。");
        return;
      }
      const img = document.createElement("img");
      img.decoding = "async";
      try {
        const ready = waitFor(
          img as unknown as HTMLMediaElement,
          "load",
          "无法解码该图片文件",
        );
        img.src = url;
        await ready;
        const width = img.naturalWidth;
        const height = img.naturalHeight;
        if (!width || !height) {
          notify("生成封面失败：无法读取图片尺寸。");
          return;
        }
        const scale = Math.min(1, 180 / height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          notify("生成封面失败：无法绘制图片。");
          return;
        }
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.6);
        patch((sc) => {
          sc.thumb = dataUrl;
        });
        notify("已用静态图更新场景封面。");
      } catch (e) {
        notify(`生成封面失败：${e instanceof Error ? e.message : "未知错误"}`);
      }
      return;
    }
    const el = document.createElement("video");
    el.muted = true;
    el.preload = "auto";
    try {
      const ready = waitFor(el, "loadedmetadata", "无法读取视频画面");
      el.src = url;
      await ready;
      const dataUrl = await captureThumb(el, (coverClip.inMs + 500) / 1000);
      if (!dataUrl) {
        notify("截取封面失败：没有可用的视频画面。");
        return;
      }
      patch((sc) => {
        sc.thumb = dataUrl;
      });
      notify("已用视频画面更新场景封面。");
    } catch (e) {
      notify(`截取封面失败：${e instanceof Error ? e.message : "未知错误"}`);
    } finally {
      el.removeAttribute("src");
      el.load();
    }
  }
  function branchPatch(b: Branch, fn: (b: Branch) => void) {
    patch((s) => {
      const next = s.choices
        .flatMap((c) => c.branches)
        .find((x) => x.id === b.id);
      if (next) fn(next);
    });
  }
  const target = (b: Branch) => (
    <Field label="目标场景">
      <select
        aria-label={`${b.text}目标场景`}
        value={b.target ?? ""}
        onChange={(e) =>
          branchPatch(b, (x) => {
            x.target = e.target.value || null;
          })
        }
      >
        <option value="">未连接 · 需要设置</option>
        {p.scenes.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </Field>
  );
  function conditionLabel(b: Branch) {
    return describeCondition(p.variables, b.condition);
  }
  const branchForm = (b: Branch, index: number) => {
    const c = b.condition && isCompare(b.condition) ? b.condition : null,
      v = p.variables.find((item) => item.id === c?.variableId);
    const grouped = b.condition && !isCompare(b.condition) ? b.condition : null;
    return (
      <div
        className={`branch-card ${branch?.id === b.id ? "active" : ""}`}
        key={b.id}
      >
        <div className="branch-title">
          <span className="letter">{String.fromCharCode(65 + index)}</span>
          <strong>选项 {index + 1}</strong>
          <button
            className="icon-btn"
            aria-label={`编辑${b.text}分支`}
            onClick={() => select({ kind: "branch", id: b.id })}
          >
            <GitBranch size={14} />
          </button>
        </div>
        <VariableInsert kind="branch" slug="选项" variables={p.variables}>
          <Text
            label="选项文本"
            value={b.text}
            onChange={(value) =>
              branchPatch(b, (x) => {
                x.text = value;
              })
            }
            nonempty
          />
        </VariableInsert>
        <label className="check-line">
          <input
            type="checkbox"
            aria-label={`${b.text}留在本场`}
            checked={!!b.stay}
            onChange={(e) =>
              branchPatch(b, (x) => {
                if (e.target.checked) x.stay = true;
                else delete x.stay;
              })
            }
          />
          提交后留在本场景
        </label>
        {b.stay ? (
          <small className="muted">
            选中后不跳转，接着播完当前场景。目标场景会被忽略。
          </small>
        ) : (
          <>
            {target(b)}
            {!b.target && (
              <small className="error">尚未连接，完整试玩将被阻止</small>
            )}
          </>
        )}
        <div className="condition-line">
          <span>显示条件</span>
          <span className="chip purple">{conditionLabel(b)}</span>
        </div>
        {!grouped && (
          <Field label="条件变量">
            <select
              aria-label={`${b.text}条件变量`}
              value={c?.variableId ?? ""}
              onChange={(e) =>
                branchPatch(b, (x) => {
                  const vr = p.variables.find((v) => v.id === e.target.value);
                  x.condition = vr
                    ? {
                        variableId: vr.id,
                        op: vr.type === "boolean" ? "eq" : "gte",
                        value: vr.type === "boolean" ? false : 0,
                      }
                    : null;
                })
              }
            >
              <option value="">无条件 · 始终可选</option>
              {p.variables.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {v.type}
                </option>
              ))}
            </select>
          </Field>
        )}
        {c && (
          <div className="two-col">
            <Field label="比较方式">
              <select
                aria-label={`${b.text}比较方式`}
                value={c.op}
                onChange={(e) =>
                  branchPatch(b, (x) => {
                    if (!x.condition || !isCompare(x.condition)) return;
                    x.condition.op = e.target.value as Op;
                  })
                }
              >
                {(v?.type === "boolean"
                  ? ["eq"]
                  : ["eq", "gt", "gte", "lt", "lte"]
                ).map((op) => (
                  <option key={op} value={op}>
                    {
                      {
                        eq: "等于 =",
                        gt: "大于 >",
                        gte: "大于等于 ≥",
                        lt: "小于 <",
                        lte: "小于等于 ≤",
                      }[op]
                    }
                  </option>
                ))}
              </select>
            </Field>
            <ValueInput
              label="比较值"
              variable={v}
              value={c.value}
              change={(value) =>
                branchPatch(b, (x) => {
                  if (!x.condition || !isCompare(x.condition)) return;
                  x.condition.value = value;
                })
              }
            />
          </div>
        )}
        {c && (
          <button
            type="button"
            className="text-btn"
            onClick={() =>
              branchPatch(b, (x) => {
                if (!x.condition || !isCompare(x.condition)) return;
                x.condition = { all: [x.condition] };
              })
            }
          >
            改为「全部满足」，可再加一条
          </button>
        )}
        {c && (
          <button
            type="button"
            className="text-btn"
            onClick={() =>
              branchPatch(b, (x) => {
                if (!x.condition || !isCompare(x.condition)) return;
                x.condition = { not: x.condition };
              })
            }
          >
            改为「不满足」
          </button>
        )}
        {grouped && "not" in grouped && (
          <button
            type="button"
            className="text-btn"
            onClick={() =>
              branchPatch(b, (x) => {
                if (!x.condition || !("not" in x.condition)) return;
                x.condition = isCompare(x.condition.not) ? x.condition.not : null;
              })
            }
          >
            取消取反
          </button>
        )}
        {grouped && ("all" in grouped || "any" in grouped) && (
          <div className="branch-card">
            <Field label="组合方式">
              <select
                aria-label={`${b.text}组合方式`}
                value={"all" in grouped ? "all" : "any"}
                onChange={(e) =>
                  branchPatch(b, (x) => {
                    if (!x.condition || isCompare(x.condition) || "not" in x.condition) return;
                    const items = "all" in x.condition ? x.condition.all : x.condition.any;
                    x.condition = e.target.value === "any" ? { any: items } : { all: items };
                  })
                }
              >
                <option value="all">全部满足</option>
                <option value="any">任一满足</option>
              </select>
            </Field>
            {("all" in grouped ? grouped.all : grouped.any).map((item, itemIndex) =>
              isCompare(item) ? (
                <Field key={`${item.variableId}-${itemIndex}`} label={`子条件 ${itemIndex + 1}`}>
                  <select
                    aria-label={`${b.text}子条件 ${itemIndex + 1}`}
                    value={item.variableId}
                    onChange={(e) =>
                      branchPatch(b, (x) => {
                        if (!x.condition || isCompare(x.condition) || "not" in x.condition) return;
                        const list = "all" in x.condition ? x.condition.all : x.condition.any;
                        const vr = p.variables.find((variable) => variable.id === e.target.value);
                        if (!vr || !isCompare(list[itemIndex])) return;
                        list[itemIndex] = {
                          variableId: vr.id,
                          op: vr.type === "boolean" ? "eq" : "gte",
                          value: vr.type === "boolean" ? false : 0,
                        };
                      })
                    }
                  >
                    {p.variables.map((variable) => (
                      <option key={variable.id} value={variable.id}>
                        {variable.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null,
            )}
            <button
              type="button"
              className="subtle full"
              onClick={() =>
                branchPatch(b, (x) => {
                  const first = p.variables[0];
                  if (!first || !x.condition || isCompare(x.condition) || "not" in x.condition) return;
                  const extra = {
                    variableId: first.id,
                    op: first.type === "boolean" ? ("eq" as const) : ("gte" as const),
                    value: first.type === "boolean" ? false : 0,
                  };
                  if ("all" in x.condition) x.condition.all.push(extra);
                  else x.condition.any.push(extra);
                })
              }
            >
              添加子条件
            </button>
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                branchPatch(b, (x) => {
                  if (!x.condition || isCompare(x.condition) || "not" in x.condition) return;
                  const first = ("all" in x.condition ? x.condition.all : x.condition.any).find(isCompare);
                  x.condition = first ?? null;
                })
              }
            >
              改回单条件
            </button>
          </div>
        )}
        <div className="section-label">
          变量修改 <small>按顺序执行</small>
        </div>
        {b.actions.map((a) => {
          const vr = p.variables.find((v) => v.id === a.variableId);
          return (
            <div className="action-row" key={a.id}>
              <div className="two-col">
                <Field label="修改变量">
                  <select
                    aria-label={`${b.text}修改变量 ${a.id}`}
                    value={a.variableId}
                    onChange={(e) =>
                      branchPatch(b, (x) => {
                        const row = x.actions.find((x) => x.id === a.id)!;
                        const v = p.variables.find(
                          (v) => v.id === e.target.value,
                        )!;
                        row.variableId = v.id;
                        row.op = "set";
                        row.value = v.type === "boolean" ? false : 0;
                      })
                    }
                  >
                    {p.variables.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="操作">
                  <select
                    aria-label={`${b.text}操作 ${a.id}`}
                    value={a.op}
                    onChange={(e) =>
                      branchPatch(b, (x) => {
                        x.actions.find((x) => x.id === a.id)!.op = e.target
                          .value as "set" | "add";
                      })
                    }
                  >
                    <option value="set">设为 set</option>
                    {vr?.type === "number" && (
                      <option value="add">增加 add</option>
                    )}
                  </select>
                </Field>
              </div>
              <div className="action-value">
                <ValueInput
                  label={`${vr?.name ?? "变量"}修改值`}
                  variable={vr}
                  value={a.value}
                  change={(value) =>
                    branchPatch(b, (x) => {
                      x.actions.find((x) => x.id === a.id)!.value = value;
                    })
                  }
                />
                <button
                  className="icon-btn danger"
                  aria-label={`删除变量操作 ${a.id}`}
                  onClick={() =>
                    branchPatch(b, (x) => {
                      x.actions = x.actions.filter((x) => x.id !== a.id);
                    })
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
        <button
          className="subtle full"
          onClick={() => {
            const v = p.variables[0];
            if (!v) {
              notify("请先在变量面板中新增变量。");
              return;
            }
            branchPatch(b, (x) =>
              x.actions.push({
                id: uid("act"),
                variableId: v.id,
                op: "set",
                value: v.initial,
              }),
            );
          }}
        >
          <Plus size={13} /> 添加变量修改
        </button>
        {b.target && (
          <button className="text-btn" onClick={() => goScene(b.target!)}>
            打开目标场景 <ArrowRight size={13} />
          </button>
        )}
      </div>
    );
  };
  const title = choice
    ? branch
      ? "分支属性"
      : "选择点属性"
    : video
      ? "视频片段"
      : sub
        ? "字幕属性"
        : audio
          ? "音频属性"
          : "场景属性";
  return (
    <aside className="inspector panel">
      <div className="panel-heading">
        <span>{title}</span>
        <span className="muted">属性</span>
      </div>
      <div className="inspector-content">
        {!s ? (
          <div className="empty-small">
            创建场景后，在这里编辑媒体和故事逻辑。
          </div>
        ) : (
          <>
            <div className="object-breadcrumb">
              {s.name}
              <span>
                {" "}
                /{" "}
                {choice
                  ? "选择点"
                  : video
                    ? "视频"
                    : sub
                      ? "字幕"
                      : audio
                        ? "音频"
                        : "场景"}
              </span>
            </div>
            {choice ? (
              <>
                <VariableInsert kind="prompt" slug="提示" variables={p.variables}>
                  <Text
                    label="选择提示"
                    value={choice.prompt}
                    multiline
                    nonempty
                    onChange={(text) =>
                      patch((s) => {
                        s.choices.find((x) => x.id === choice.id)!.prompt = text;
                      })
                    }
                  />
                </VariableInsert>
                <Num
                  label="触发时间（ms）"
                  value={choice.atMs}
                  min={0}
                  onChange={(n) =>
                    patch((s) => {
                      s.choices.find((x) => x.id === choice.id)!.atMs = n;
                    })
                  }
                />
                <div className="info-note">
                  触发时暂停播放。倒计时为 0 时一直等待；填写秒数后，时间到自动提交默认选项。后台标签页会暂停计时，读档后重新计数。
                </div>
                <Num
                  label="倒计时（秒，0 为关闭）"
                  value={(choice.timeoutMs ?? 0) / 1000}
                  min={0}
                  step={0.5}
                  onChange={(n) =>
                    patch((s) => {
                      const target = s.choices.find((x) => x.id === choice.id)!;
                      if (!Number.isFinite(n) || n <= 0) {
                        delete target.timeoutMs;
                        delete target.timeoutBranchId;
                      } else target.timeoutMs = Math.round(n * 1000);
                    })
                  }
                />
                {(choice.timeoutMs ?? 0) > 0 && (
                  <Field label="超时提交">
                    <select
                      aria-label="超时提交的选项"
                      value={choice.timeoutBranchId ?? ""}
                      onChange={(e) =>
                        patch((s) => {
                          const target = s.choices.find((x) => x.id === choice.id)!;
                          if (e.target.value) target.timeoutBranchId = e.target.value;
                          else delete target.timeoutBranchId;
                        })
                      }
                    >
                      <option value="">第一条当时可选的</option>
                      {choice.branches.map((b, i) => (
                        <option key={b.id} value={b.id}>
                          {String.fromCharCode(65 + i)} · {b.text}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {(branch ? [branch] : choice.branches).map((b) =>
                  branchForm(
                    b,
                    choice.branches.findIndex((x) => x.id === b.id),
                  ),
                )}
                {!branch && (
                  <button
                    className="subtle full"
                    disabled={choice.branches.length >= 10}
                    onClick={() =>
                      patch((s) =>
                        s.choices
                          .find((x) => x.id === choice.id)!
                          .branches.push({
                            id: uid("bra"),
                            text: `新选项 ${choice.branches.length + 1}`,
                            target: null,
                            condition: null,
                            actions: [],
                          }),
                      )
                    }
                  >
                    <Plus size={14} />
                    添加选项
                  </button>
                )}
              </>
            ) : video ? (
              <>
                <div className="property-art">
                  <span>
                    {p.assets.find((a) => a.id === video.assetId)?.name}
                  </span>
                </div>
                <Num
                  label="起点（ms）"
                  value={video.startMs}
                  min={0}
                  onChange={(n) =>
                    patch((s) => {
                      s.videos.find((v) => v.id === video.id)!.startMs = n;
                    })
                  }
                />
                {p.assets.find((a) => a.id === video.assetId)?.type === "image" ? (
                  <>
                    <Num
                      label="画面时长（ms）"
                      value={Math.max(0, video.outMs - video.inMs)}
                      min={100}
                      max={STILL_MAX_MS}
                      onChange={(n) =>
                        patch((s) => {
                          const clip = s.videos.find((v) => v.id === video.id)!;
                          clip.inMs = 0;
                          clip.outMs = Math.max(
                            100,
                            Math.min(STILL_MAX_MS, Math.round(n)),
                          );
                        })
                      }
                    />
                    <div className="info-note">
                      静态图片按设定时长停在画面上，默认 5 秒，最长 10 分钟。时间轴起点{" "}
                      {video.startMs} ms。
                    </div>
                  </>
                ) : (
                  <>
                    <div className="two-col">
                      <Num
                        label="源入点（ms）"
                        value={video.inMs}
                        min={0}
                        onChange={(n) =>
                          patch((s) => {
                            s.videos.find((v) => v.id === video.id)!.inMs = n;
                          })
                        }
                      />
                      <Num
                        label="源出点（ms）"
                        value={video.outMs}
                        min={1}
                        onChange={(n) =>
                          patch((s) => {
                            s.videos.find((v) => v.id === video.id)!.outMs = n;
                          })
                        }
                      />
                    </div>
                <div className="info-note">
                  片段时长 {video.outMs - video.inMs} ms，时间轴起点{" "}
                  {video.startMs} ms。视频片段自由摆放：允许空隙、不能重叠；
                  字幕和选择点保留原时间，超界时可在检查中定位。
                </div>
                <div className="two-col">
                  <Num
                    label="画面淡入（ms）"
                    value={video.fadeInMs ?? 0}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        const clip = s.videos.find((v) => v.id === video.id)!;
                        if (!Number.isFinite(n) || n <= 0) delete clip.fadeInMs;
                        else clip.fadeInMs = Math.round(n);
                      })
                    }
                  />
                  <Num
                    label="画面淡出（ms）"
                    value={video.fadeOutMs ?? 0}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        const clip = s.videos.find((v) => v.id === video.id)!;
                        if (!Number.isFinite(n) || n <= 0) delete clip.fadeOutMs;
                        else clip.fadeOutMs = Math.round(n);
                      })
                    }
                  />
                </div>
                  </>
                )}
                {video.muted && (
                  <button
                    className="subtle full"
                    onClick={() =>
                      patch((s) => {
                        delete s.videos.find((v) => v.id === video.id)!.muted;
                      })
                    }
                  >
                    恢复原声
                  </button>
                )}
                {video.muted && (
                  <div className="info-note">
                    分离出去的音轨如果还在，恢复原声后会和它叠在一起。不需要叠声时先删掉那条音轨。
                  </div>
                )}
                <button
                  className="subtle danger full"
                  onClick={() => {
                    patch((s) => {
                      s.videos = s.videos.filter((v) => v.id !== video.id);
                    });
                    select({ kind: "scene", id: s.id });
                  }}
                >
                  移除视频片段
                </button>
              </>
            ) : sub ? (
              <>
                <VariableInsert kind="subtitle" slug="字幕" variables={p.variables}>
                  <Text
                    label="字幕文本"
                    value={sub.text}
                    multiline
                    onChange={(value) =>
                      patch((s) => {
                        s.subtitles.find((v) => v.id === sub.id)!.text = value;
                      })
                    }
                  />
                </VariableInsert>
                <Text
                  label="说话人"
                  value={sub.speaker ?? ""}
                  onChange={(value) =>
                    patch((s) => {
                      const line = s.subtitles.find((v) => v.id === sub.id)!;
                      const name = value.trim();
                      if (name) line.speaker = name;
                      else delete line.speaker;
                    })
                  }
                />
                <p className="muted small">
                  留空就是旁白。要在字幕里写出花括号本身，在前面加反斜杠，例如 \{"{{"}。
                </p>
                <div className="two-col">
                  <Num
                    label="字幕开始（ms）"
                    value={sub.startMs}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        s.subtitles.find((v) => v.id === sub.id)!.startMs = n;
                      })
                    }
                  />
                  <Num
                    label="字幕结束（ms）"
                    value={sub.endMs}
                    min={1}
                    onChange={(n) =>
                      patch((s) => {
                        s.subtitles.find((v) => v.id === sub.id)!.endMs = n;
                      })
                    }
                  />
                </div>
                {/* 字幕基础样式（参照剪映字幕面板的子集）：未设置字段跟随界面默认外观。 */}
                <div className="section-label">
                  样式 <small>未设置的字段跟随界面默认</small>
                </div>
                <div className="two-col">
                  <Field label="字体">
                    <select
                      value={sub.style?.fontFamily ?? ""}
                      onChange={(e) =>
                        patchStyle((st) => {
                          if (e.target.value)
                            st.fontFamily = e.target
                              .value as SubtitleStyle["fontFamily"];
                          else delete st.fontFamily;
                        })
                      }
                    >
                      <option value="">默认</option>
                      {SUBTITLE_FONT_OPTIONS.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Num
                    label="字号（px）"
                    value={sub.style?.size ?? 16}
                    min={12}
                    max={72}
                    onChange={(n) =>
                      patchStyle((st) => {
                        st.size = n;
                      })
                    }
                  />
                </div>
                <div className="two-col">
                  <Field label="文字颜色">
                    <input
                      type="color"
                      value={sub.style?.color ?? "#ffffff"}
                      onChange={(e) =>
                        patchStyle((st) => {
                          st.color = e.target.value;
                        })
                      }
                    />
                  </Field>
                  <Field label="描边颜色">
                    <input
                      type="color"
                      value={sub.style?.strokeColor ?? "#000000"}
                      onChange={(e) =>
                        patchStyle((st) => {
                          st.strokeColor = e.target.value;
                        })
                      }
                    />
                  </Field>
                </div>
                {(sub.style?.color || sub.style?.strokeColor) && (
                  <button
                    className="text-btn"
                    onClick={() =>
                      patchStyle((st) => {
                        delete st.color;
                        delete st.strokeColor;
                      })
                    }
                  >
                    恢复默认颜色与描边
                  </button>
                )}
                <div className="var-group-chips" role="group" aria-label="字形">
                  {(
                    [
                      ["bold", "加粗", "B"],
                      ["italic", "斜体", "I"],
                      ["underline", "下划线", "U"],
                    ] as const
                  ).map(([key, label, mark]) => (
                    <button
                      key={key}
                      className={`chip ${sub.style?.[key] ? "active" : ""}`}
                      aria-label={label}
                      aria-pressed={Boolean(sub.style?.[key])}
                      onClick={() =>
                        patchStyle((st) => {
                          if (st[key]) delete st[key];
                          else st[key] = true;
                        })
                      }
                    >
                      {mark}
                    </button>
                  ))}
                </div>
                <div className="var-group-chips" role="group" aria-label="水平对齐">
                  {(["left", "center", "right"] as const).map((a) => (
                    <button
                      key={a}
                      className={`chip ${(sub.style?.align ?? "center") === a ? "active" : ""}`}
                      aria-label={
                        a === "left" ? "左对齐" : a === "center" ? "水平居中" : "右对齐"
                      }
                      onClick={() =>
                        patchStyle((st) => {
                          if ((st.align ?? "center") === a) delete st.align;
                          else st.align = a;
                        })
                      }
                    >
                      {a === "left" ? "左" : a === "center" ? "中" : "右"}
                    </button>
                  ))}
                </div>
                <div className="var-group-chips" role="group" aria-label="垂直位置">
                  {(["top", "middle", "bottom"] as const).map((v) => (
                    <button
                      key={v}
                      className={`chip ${(sub.style?.vpos ?? "bottom") === v ? "active" : ""}`}
                      aria-label={
                        v === "top" ? "垂直顶部" : v === "middle" ? "垂直居中" : "垂直底部"
                      }
                      onClick={() =>
                        patchStyle((st) => {
                          if ((st.vpos ?? "bottom") === v) delete st.vpos;
                          else st.vpos = v;
                        })
                      }
                    >
                      {v === "top" ? "上" : v === "middle" ? "中" : "下"}
                    </button>
                  ))}
                </div>
                <div className="info-note">
                  纯文本字幕，开始时刻显示，结束时刻隐藏。样式只作用于该条字幕，
                  预览与试玩共用同一套渲染；分割 / 复制时样式随片段沿用。
                </div>
                <button
                  className="text-btn full"
                  onClick={() =>
                    patch((s) => {
                      const t = s.subtitles.find((v) => v.id === sub.id);
                      if (t) delete t.style;
                    })
                  }
                >
                  重置样式
                </button>
                <button
                  className="subtle danger full"
                  onClick={() => {
                    patch((s) => {
                      s.subtitles = s.subtitles.filter((v) => v.id !== sub.id);
                    });
                    select({ kind: "scene", id: s.id });
                  }}
                >
                  删除字幕
                </button>
              </>
            ) : audio ? (
              <>
                <p className="muted">
                  {p.assets.find((a) => a.id === audio.assetId)?.name}
                </p>
                {/* 所在泳道只读展示（A1–A4）：换轨唯一入口是时间轴上的纵向拖拽。 */}
                <div
                  className="info-note"
                  data-testid="audio-lane-badge"
                  aria-label={`所在轨 A${(assignAudioLanes(s?.audios ?? []).get(audio.id) ?? 0) + 1}`}
                >
                  所在轨：A{(assignAudioLanes(s?.audios ?? []).get(audio.id) ?? 0) + 1}
                  （纵向拖动片段可换泳道）
                </div>
                <Num
                  label="音频位置（ms）"
                  value={audio.startMs}
                  min={0}
                  onChange={(n) =>
                    patch((s) => {
                      s.audios.find((v) => v.id === audio.id)!.startMs = n;
                    })
                  }
                />
                <div className="two-col">
                  <Num
                    label="音频入点（ms）"
                    value={audio.inMs}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        s.audios.find((v) => v.id === audio.id)!.inMs = n;
                      })
                    }
                  />
                  <Num
                    label="音频出点（ms）"
                    value={audio.outMs}
                    min={1}
                    onChange={(n) =>
                      patch((s) => {
                        s.audios.find((v) => v.id === audio.id)!.outMs = n;
                      })
                    }
                  />
                </div>
                <Num
                  label="音频音量（0～1）"
                  value={audio.volume}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={(n) =>
                    patch((s) => {
                      s.audios.find((v) => v.id === audio.id)!.volume = n;
                    })
                  }
                />
                <div className="two-col">
                  <Num
                    label="淡入（ms）"
                    value={audio.fadeInMs ?? 0}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        const clip = s.audios.find((v) => v.id === audio.id)!;
                        if (!Number.isFinite(n) || n <= 0) delete clip.fadeInMs;
                        else clip.fadeInMs = Math.round(n);
                      })
                    }
                  />
                  <Num
                    label="淡出（ms）"
                    value={audio.fadeOutMs ?? 0}
                    min={0}
                    onChange={(n) =>
                      patch((s) => {
                        const clip = s.audios.find((v) => v.id === audio.id)!;
                        if (!Number.isFinite(n) || n <= 0) delete clip.fadeOutMs;
                        else clip.fadeOutMs = Math.round(n);
                      })
                    }
                  />
                </div>
                <label className="check-line">
                  <input
                    type="checkbox"
                    aria-label="跨场景延续"
                    checked={!!audio.bridge}
                    onChange={(e) =>
                      patch((s) => {
                        const clip = s.audios.find((v) => v.id === audio.id)!;
                        if (e.target.checked) clip.bridge = true;
                        else delete clip.bridge;
                      })
                    }
                  />
                  跨场景延续
                </label>
                {(audio.fadeInMs ?? 0) + (audio.fadeOutMs ?? 0) >
                Math.max(0, audio.outMs - audio.inMs) ? (
                  <div className="info-note">
                    淡入加淡出超过了这段声音的长度，播放时会叠在一起，建议缩短淡化。
                  </div>
                ) : (
                  <div className="info-note">
                    淡入淡出按片段时长线性变化。勾选延续后，从选择点跳走时如果这段还没播完，下个没有音频的场景会接着放，淡入淡出也跟着走。
                  </div>
                )}
                <button
                  className="subtle danger full"
                  onClick={() => {
                    patch((s) => {
                      s.audios = s.audios.filter((v) => v.id !== audio.id);
                    });
                    select({ kind: "scene", id: s.id });
                  }}
                >
                  移除音频片段
                </button>
              </>
            ) : (
              <>
                <Text
                  label="场景名称"
                  value={s.name}
                  nonempty
                  onChange={(text) =>
                    patch((s) => {
                      s.name = text;
                    })
                  }
                />
                <Text
                  label="章节"
                  value={s.chapter ?? ""}
                  onChange={(text) => {
                    const next = text.trim();
                    patch((sc) => {
                      if (next) sc.chapter = next;
                      else delete sc.chapter;
                    });
                  }}
                />
                <Text
                  label="场景描述"
                  value={s.desc ?? ""}
                  onChange={(text) => {
                    const next = text.trim();
                    patch((s) => {
                      if (next) s.desc = next;
                      else delete s.desc;
                    });
                  }}
                />
                <div className="scene-meta">
                  <span>时长</span>
                  <b>{(duration(s) / 1000).toFixed(3)} 秒</b>
                </div>
                <Num
                  label="开场淡入（ms，0 为硬切）"
                  value={s.fadeInMs ?? 0}
                  min={0}
                  max={5000}
                  onChange={(n) =>
                    patch((sc) => {
                      if (!Number.isFinite(n) || n <= 0) delete sc.fadeInMs;
                      else sc.fadeInMs = Math.round(n);
                    })
                  }
                />
                <button
                  className={`subtle full ${p.entry === s.id ? "success" : ""}`}
                  onClick={() =>
                    edit((p) => {
                      p.entry = s.id;
                    })
                  }
                >
                  <Flag size={14} />
                  {p.entry === s.id ? "当前为入口场景" : "设为入口场景"}
                </button>
                <RouteTools key={`${p.id}:${p.revision}:${p.savedAt}`} project={p} edit={edit} notify={notify} />
                <div className="section-label">
                  场景封面
                  <small>{s.thumb ? "自定义封面" : "内置插画"}</small>
                </div>
                <div className="scene-cover">
                  <div className="scene-cover-preview">
                    <SceneArt art={s.art} thumb={s.thumb ?? ""} />
                  </div>
                  <div className="scene-cover-actions">
                    <button
                      className="subtle full"
                      aria-label={coverIsImage ? "从图片生成封面" : "从视频截取封面"}
                      disabled={!coverCapturable}
                      onClick={() => void captureCover()}
                    >
                      <ImagePlus size={14} />
                      {coverIsImage ? "从图片生成封面" : "从视频截取封面"}
                    </button>
                    <button
                      className="subtle full danger"
                      aria-label="清除封面"
                      disabled={!s.thumb}
                      onClick={() =>
                        patch((sc) => {
                          delete sc.thumb;
                        })
                      }
                    >
                      <Trash2 size={14} />
                      清除封面
                    </button>
                    {!coverCapturable && (
                      <small className="muted">
                        {s.videos.length
                          ? "首个画面不是本地导入素材，无法截取真实画面"
                          : "场景还没有画面片段"}
                      </small>
                    )}
                  </div>
                </div>
                <div className="section-label">播放完成后</div>
                <Field label="完成操作">
                  <select
                    value={s.completion.type}
                    onChange={(e) =>
                      patch((s) => {
                        const kind = e.target.value;
                        if (kind === "ending")
                          s.completion = { type: "ending", text: "新的结局" };
                        else if (kind === "switch") {
                          const elseTarget =
                            s.completion.type === "jump" ? s.completion.target : null;
                          const variable = p.variables[0];
                          s.completion = {
                            type: "switch",
                            cases: variable
                              ? [
                                  {
                                    id: uid("case"),
                                    condition: {
                                      variableId: variable.id,
                                      op: variable.type === "boolean" ? "eq" : "gte",
                                      value: variable.type === "boolean" ? true : 1,
                                    },
                                    target: null,
                                  },
                                ]
                              : [],
                            elseTarget,
                          };
                        } else s.completion = { type: "jump", target: null };
                      })
                    }
                  >
                    <option value="ending">显示结局</option>
                    <option value="jump">跳转场景</option>
                    <option value="switch">按条件跳转</option>
                  </select>
                </Field>
                {s.completion.type === "ending" ? (
                  <>
                    <VariableInsert kind="ending" slug="结局" variables={p.variables}>
                      <Text
                        label="结局名称"
                        value={s.completion.text}
                        onChange={(value) =>
                          patch((sc) => {
                            const comp = sc.completion;
                            if (comp.type !== "ending") return;
                            // 原地改 text，保留 recap 配置（避免整体替换丢字段）。
                            comp.text = value;
                          })
                        }
                        nonempty
                      />
                    </VariableInsert>
                    <div className="recap-config" data-testid="recap-config">
                      <label className="check-line">
                        <input
                          type="checkbox"
                          checked={!!s.completion.recap}
                          aria-label="显示旅程回顾"
                          onChange={(e) =>
                            patch((sc) => {
                              const comp = sc.completion;
                              if (comp.type !== "ending") return;
                              comp.recap = e.target.checked
                                ? { showChoices: true }
                                : undefined;
                            })
                          }
                        />
                        <span>
                          显示旅程回顾
                          <small>
                            结局页列出本次游玩的选择序列与所选变量终值
                          </small>
                        </span>
                      </label>
                      {s.completion.recap && (
                        <>
                          <label className="check-line">
                            <input
                              type="checkbox"
                              checked={s.completion.recap.showChoices !== false}
                              aria-label="回顾包含选择序列"
                              onChange={(e) =>
                                patch((sc) => {
                                  const comp = sc.completion;
                                  if (comp.type !== "ending" || !comp.recap) return;
                                  comp.recap.showChoices = e.target.checked;
                                })
                              }
                            />
                            <span>回顾包含选择序列</span>
                          </label>
                          <div className="field">
                            <span>回顾展示变量终值</span>
                            {p.variables.length === 0 && (
                              <small className="muted">
                                项目还没有变量，先在变量面板新增。
                              </small>
                            )}
                            {p.variables.map((v) => (
                              <label key={v.id} className="check-line">
                                <input
                                  type="checkbox"
                                  aria-label={`回顾变量 ${v.name}`}
                                  checked={(
                                    s.completion.type === "ending"
                                      ? s.completion.recap?.variableIds ?? []
                                      : []
                                  ).includes(v.id)}
                                  onChange={(e) =>
                                    patch((sc) => {
                                      const comp = sc.completion;
                                      if (comp.type !== "ending" || !comp.recap)
                                        return;
                                      const current = comp.recap.variableIds ?? [];
                                      comp.recap.variableIds = e.target.checked
                                        ? [...current, v.id]
                                        : current.filter((x) => x !== v.id);
                                    })
                                  }
                                />
                                <span>
                                  {v.name}
                                  <small className="muted">
                                    {v.type === "number" ? "数值" : "布尔"} · 终值原样展示
                                  </small>
                                </span>
                              </label>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                    {/* 结局图鉴登记（二期 §3.2③）：三字段均可空，未登记不进图鉴。 */}
                    <details className="gallery-config" data-testid="gallery-config">
                      <summary>
                        图鉴登记
                        <small className="muted">
                          {s.completion.gallery
                            ? "已登记 · 进结局图鉴"
                            : "未登记 · 不进图鉴"}
                        </small>
                      </summary>
                      <Text
                        label="图鉴标题"
                        value={s.completion.gallery?.title ?? ""}
                        onChange={(value) =>
                          patch((sc) => {
                            const comp = sc.completion;
                            if (comp.type !== "ending") return;
                            comp.gallery = {
                              ...comp.gallery,
                              title: value || undefined,
                            };
                          })
                        }
                      />
                      <Text
                        label="图鉴一句话简介"
                        value={s.completion.gallery?.desc ?? ""}
                        onChange={(value) =>
                          patch((sc) => {
                            const comp = sc.completion;
                            if (comp.type !== "ending") return;
                            comp.gallery = {
                              ...comp.gallery,
                              desc: value || undefined,
                            };
                          })
                        }
                      />
                      <Text
                        label="图鉴未达成提示"
                        value={s.completion.gallery?.hint ?? ""}
                        onChange={(value) =>
                          patch((sc) => {
                            const comp = sc.completion;
                            if (comp.type !== "ending") return;
                            comp.gallery = {
                              ...comp.gallery,
                              hint: value || undefined,
                            };
                          })
                        }
                      />
                      <small className="muted">
                        三个字段均可空；标题缺省用场景名。未登记图鉴的结局不会出现在结局图鉴。
                      </small>
                    </details>
                  </>
                ) : s.completion.type === "switch" ? (
                  <>
                    <div className="info-note">
                      场景播完后按顺序匹配条件，命中就跳。都不命中时走默认目标。
                    </div>
                    {s.completion.cases.map((item, index) => {
                      const variable = p.variables.find(
                        (v) => v.id === item.condition.variableId,
                      );
                      return (
                        <div className="branch-card" key={item.id}>
                          <div className="branch-title">
                            <strong>条件 {index + 1}</strong>
                            <button
                              className="icon-btn danger"
                              aria-label={`删除条件跳转 ${index + 1}`}
                              onClick={() =>
                                patch((sc) => {
                                  if (sc.completion.type !== "switch") return;
                                  sc.completion.cases = sc.completion.cases.filter(
                                    (x) => x.id !== item.id,
                                  );
                                })
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                          <Field label="条件变量">
                            <select
                              aria-label={`条件跳转 ${index + 1} 变量`}
                              value={item.condition.variableId}
                              onChange={(e) =>
                                patch((sc) => {
                                  if (sc.completion.type !== "switch") return;
                                  const row = sc.completion.cases.find(
                                    (x) => x.id === item.id,
                                  );
                                  const next = p.variables.find(
                                    (v) => v.id === e.target.value,
                                  );
                                  if (!row || !next) return;
                                  row.condition = {
                                    variableId: next.id,
                                    op: next.type === "boolean" ? "eq" : "gte",
                                    value: next.type === "boolean" ? true : 1,
                                  };
                                })
                              }
                            >
                              {p.variables.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name}
                                </option>
                              ))}
                            </select>
                          </Field>
                          <div className="two-col">
                            <Field label="比较方式">
                              <select
                                aria-label={`条件跳转 ${index + 1} 比较`}
                                value={item.condition.op}
                                onChange={(e) =>
                                  patch((sc) => {
                                    if (sc.completion.type !== "switch") return;
                                    const row = sc.completion.cases.find(
                                      (x) => x.id === item.id,
                                    );
                                    if (row)
                                      row.condition.op = e.target.value as Op;
                                  })
                                }
                              >
                                {(variable?.type === "boolean"
                                  ? ["eq"]
                                  : ["eq", "gt", "gte", "lt", "lte"]
                                ).map((op) => (
                                  <option key={op} value={op}>
                                    {op}
                                  </option>
                                ))}
                              </select>
                            </Field>
                            <ValueInput
                              label="比较值"
                              variable={variable}
                              value={item.condition.value}
                              change={(value) =>
                                patch((sc) => {
                                  if (sc.completion.type !== "switch") return;
                                  const row = sc.completion.cases.find(
                                    (x) => x.id === item.id,
                                  );
                                  if (row) row.condition.value = value;
                                })
                              }
                            />
                          </div>
                          <Field label="目标场景">
                            <select
                              aria-label={`条件跳转 ${index + 1} 目标`}
                              value={item.target ?? ""}
                              onChange={(e) =>
                                patch((sc) => {
                                  if (sc.completion.type !== "switch") return;
                                  const row = sc.completion.cases.find(
                                    (x) => x.id === item.id,
                                  );
                                  if (row) row.target = e.target.value || null;
                                })
                              }
                            >
                              <option value="">未连接</option>
                              {p.scenes.map((scene) => (
                                <option key={scene.id} value={scene.id}>
                                  {scene.name}
                                </option>
                              ))}
                            </select>
                          </Field>
                        </div>
                      );
                    })}
                    <button
                      className="subtle full"
                      onClick={() => {
                        const variable = p.variables[0];
                        if (!variable) {
                          notify("请先在变量面板中新增变量。");
                          return;
                        }
                        patch((sc) => {
                          if (sc.completion.type !== "switch") return;
                          sc.completion.cases.push({
                            id: uid("case"),
                            condition: {
                              variableId: variable.id,
                              op: variable.type === "boolean" ? "eq" : "gte",
                              value: variable.type === "boolean" ? true : 1,
                            },
                            target: null,
                          });
                        });
                      }}
                    >
                      <Plus size={14} />
                      添加条件
                    </button>
                    <Field label="都不满足时">
                      <select
                        aria-label="条件跳转默认目标"
                        value={s.completion.elseTarget ?? ""}
                        onChange={(e) =>
                          patch((sc) => {
                            if (sc.completion.type !== "switch") return;
                            sc.completion.elseTarget = e.target.value || null;
                          })
                        }
                      >
                        <option value="">无默认目标</option>
                        {p.scenes.map((scene) => (
                          <option key={scene.id} value={scene.id}>
                            {scene.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </>
                ) : (
                  <Field label="完成目标">
                    <select
                      value={s.completion.target ?? ""}
                      onChange={(e) =>
                        patch((s) => {
                          s.completion = {
                            type: "jump",
                            target: e.target.value || null,
                          };
                        })
                      }
                    >
                      <option value="">未连接</option>
                      {p.scenes.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <div className="section-label">
                  选择点 <small>{s.choices.length} 个</small>
                </div>
                {s.choices.map((c) => (
                  <button
                    className="choice-list-item"
                    key={c.id}
                    onClick={() => select({ kind: "choice", id: c.id })}
                  >
                    <span>◆ {c.prompt}</span>
                    <small>{(c.atMs / 1000).toFixed(3)}s</small>
                  </button>
                ))}
                {!s.choices.length && (
                  <p className="muted small">在时间轴当前位置添加选择点。</p>
                )}
              </>
            )}
            <div className="object-id">ID · {sel?.id ?? s.id}</div>
          </>
        )}
      </div>
    </aside>
  );
}

function RouteTools({
  project,
  edit,
  notify,
}: {
  project: Project;
  edit: (fn: (p: Project) => void) => void;
  notify: (s: string) => void;
}) {
  const [lines, setLines] = useState<string[] | null>(null);
  const backup = olderSnapshot(project.id, project.revision, project.savedAt);
  return (
    <>
      <div className="section-label">路线与备份</div>
      <button
        className="subtle full"
        onClick={() => setLines(describeRoute(project, exploreRoutes(project)))}
      >
        探索可到达的结局
      </button>
      {lines && (
        <ul className="info-note" data-testid="route-report">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
      {backup ? (
        <button
          className="subtle full"
          onClick={() => {
            if (
              !window.confirm(
                `恢复到上一份自动备份「${backup.name}」？这次操作可以撤销。`,
              )
            )
              return;
            edit((proj) => {
              const older = olderSnapshot(proj.id, proj.revision, proj.savedAt);
              if (!older) return;
              proj.name = older.name;
              proj.entry = older.entry;
              proj.desc = older.desc;
              proj.assets = structuredClone(older.assets);
              proj.scenes = structuredClone(older.scenes);
              proj.variables = structuredClone(older.variables);
              if (older.home) proj.home = structuredClone(older.home);
              else delete proj.home;
            });
            setLines(null);
            notify("已恢复上一份自动备份，可用撤销还原。");
          }}
        >
          恢复上一份自动备份
        </button>
      ) : (
        <small className="muted">
          保存过两次之后，这里可以取回上一份自动备份。
        </small>
      )}
    </>
  );
}
