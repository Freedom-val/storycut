import { Field } from "./Fields";
import { ValueInput } from "./Inspector";
import { uid, isCompare, type Action, type Condition, type Op, type Project } from "./model";

export const OPS: Record<string, string> = {
  eq: "等于 =",
  gt: "大于 >",
  gte: "大于等于 ≥",
  lt: "小于 <",
  lte: "小于等于 ≤",
};

/**
 * 条件编辑器：与 Inspector 的分支条件同一套交互（变量 select → 算子 select →
 * 值输入），不新造概念。condition 为 undefined / null 表示无条件（恒成立）。
 * 菜单项与图像映射热区共用。
 */
export function ConditionEditor({
  title,
  condition,
  project,
  onChange,
}: {
  title: string;
  condition: Condition | null | undefined;
  project: Project;
  onChange: (c: Condition | null) => void;
}) {
  const compare = condition && isCompare(condition) ? condition : null;
  const v = project.variables.find((x) => x.id === compare?.variableId);
  if (condition && !compare) {
    return <p className="muted">这是组合条件，请在分支属性里修改。</p>;
  }
  return (
    <>
      <Field label={`${title}条件变量`}>
        <select
          aria-label={`${title}条件变量`}
          value={compare?.variableId ?? ""}
          onChange={(e) => {
            const vr = project.variables.find((x) => x.id === e.target.value);
            onChange(
              vr
                ? {
                    variableId: vr.id,
                    op: vr.type === "boolean" ? "eq" : "gte",
                    value: vr.type === "boolean" ? false : 0,
                  }
                : null,
            );
          }}
        >
          <option value="">无条件 · 恒成立</option>
          {project.variables.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name} · {x.type}
            </option>
          ))}
        </select>
      </Field>
      {compare && v && (
        <div className="two-col">
          <Field label={`${title}比较方式`}>
            <select
              aria-label={`${title}比较方式`}
              value={compare.op}
              onChange={(e) =>
                onChange({ ...compare, op: e.target.value as Op })
              }
            >
              {(v.type === "boolean" ? ["eq"] : ["eq", "gt", "gte", "lt", "lte"]).map(
                (op) => (
                  <option key={op} value={op}>
                    {OPS[op]}
                  </option>
                ),
              )}
            </select>
          </Field>
            <ValueInput
              label={`${title}比较值`}
              variable={v}
              value={compare.value}
            change={(value) => onChange({ ...compare, value })}
          />
        </div>
      )}
    </>
  );
}

/**
 * 点击动作编辑列表：与分支动作编辑同一套交互（变量 / 设为·增加 / 值）。
 * actions 为 undefined 表示未配置；id 由本组件生成（uid("act")）。
 */
export function ActionsEditor({
  actions,
  project,
  testId,
  onChange,
}: {
  actions: Action[] | undefined;
  project: Project;
  /** 测试标识后缀（如菜单项 id / 热区 id）。 */
  testId: string;
  onChange: (actions: Action[] | undefined) => void;
}) {
  return (
    <div className="home-item-actions">
      <span className="section-label">点击动作</span>
      {(actions ?? []).map((a, ai) => {
        const av = project.variables.find((x) => x.id === a.variableId);
        return (
          <div className="home-action-line" key={a.id}>
            <select
              aria-label={`动作 ${ai + 1} 变量`}
              value={a.variableId}
              onChange={(e) =>
                onChange(
                  (actions ?? []).map((act, k) =>
                    k === ai ? { ...act, variableId: e.target.value } : act,
                  ),
                )
              }
            >
              {project.variables.length ? (
                project.variables.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.type}
                  </option>
                ))
              ) : (
                <option value="">（项目暂无变量）</option>
              )}
            </select>
            <select
              aria-label={`动作 ${ai + 1} 操作`}
              value={a.op}
              onChange={(e) =>
                onChange(
                  (actions ?? []).map((act, k) =>
                    k === ai ? { ...act, op: e.target.value as "set" | "add" } : act,
                  ),
                )
              }
            >
              <option value="set">设为</option>
              <option value="add">增加</option>
            </select>
            <ValueInput
              label={`动作 ${ai + 1} 值`}
              variable={av}
              value={a.value}
              change={(value) =>
                onChange(
                  (actions ?? []).map((act, k) =>
                    k === ai ? { ...act, value } : act,
                  ),
                )
              }
            />
            <button
              aria-label={`删除动作 ${ai + 1}`}
              onClick={() =>
                onChange((actions ?? []).filter((_, k) => k !== ai))
              }
            >
              删除
            </button>
          </div>
        );
      })}
      <button
        className="text-btn"
        disabled={!project.variables.length}
        data-testid={`home-add-action-${testId}`}
        onClick={() => {
          const first = project.variables[0];
          onChange([
            ...(actions ?? []),
            {
              id: uid("act"),
              variableId: first?.id ?? "",
              op: "set",
              value: first?.type === "boolean" ? true : 0,
            },
          ]);
        }}
      >
        添加动作
      </button>
    </div>
  );
}
