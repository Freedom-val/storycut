import type { Value } from "./model";

/**
 * 文本插值（FR-022）：把 `{{变量ID}}` 替换为当前变量值，供字幕、选择点提示、
 * 选项文本、结局文本四处共用——禁止任何出口各写一套。
 * - 按 ID 引用，变量显示名不参与匹配；
 * - number → String(v)；boolean →「是 / 否」；未定义（含空 id `{{}}`）→ 空串，
 *   并把该 ID 计入 missing，供调用方记运行时警告；
 * - 纯文本替换：产物一律走 textContent（React 文本子节点），禁止 innerHTML；
 * - `\{{` 输出字面量 `{{`，不参与插值。花括号内再含花括号（如 `{{a{b}}`）
 *   不构成插值，按普通文本保留。
 */
export type RenderedText = { text: string; missing: string[] };

const TOKEN = /\{\{([^{}]*)\}\}/g;
/** 先把转义的 `\{{` 换成哨兵，替换完再还原成字面量 `{{`。 */
const ESCAPED_BRACES = "\u0000sc-lbrace";

function protectEscapes(text: string) {
  return text.replace(/\\\{\{/g, ESCAPED_BRACES);
}
function restoreEscapes(text: string) {
  return text.replaceAll(ESCAPED_BRACES, "{{");
}

export function renderText(
  text: string,
  values: Record<string, Value>,
): RenderedText {
  const missing: string[] = [];
  const seen = new Set<string>();
  const out = restoreEscapes(
    protectEscapes(text).replace(TOKEN, (_all, id: string) => {
      const value = values[id];
      if (value === undefined) {
        if (!seen.has(id)) {
          seen.add(id);
          missing.push(id);
        }
        return "";
      }
      return typeof value === "boolean" ? (value ? "是" : "否") : String(value);
    }),
  );
  return { text: out, missing };
}

/** 提取文本中出现的全部插值 ID（含空 id，按首次出现顺序去重）；校验共用。转义的 `\{{` 不算。 */
export function interpolationIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of protectEscapes(text).matchAll(TOKEN)) {
    const id = match[1];
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}
