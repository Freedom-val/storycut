import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useState,
  type ReactNode,
} from "react";
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {Children.map(children, (child) => {
        if (
          isValidElement<{ "aria-label"?: string }>(child) &&
          ["input", "select", "textarea"].includes(String(child.type))
        ) {
          return cloneElement(child, {
            "aria-label": child.props["aria-label"] ?? label,
          });
        }
        return child;
      })}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Num({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState("");
  useEffect(() => {
    setDraft(String(value));
    setError("");
  }, [value]);
  function commit() {
    const n = Number(draft);
    const message =
      draft.trim() === "" || !Number.isFinite(n)
        ? "请输入有限数值"
        : min !== undefined && n < min
          ? `不能小于 ${min}`
          : max !== undefined && n > max
            ? `不能大于 ${max}`
            : step === 1 && !Number.isInteger(n)
              ? "请输入整数毫秒或整数数值"
              : "";
    setError(message);
    if (!message && n !== value) onChange(n);
  }
  return (
    <label className="field">
      <span>{label}</span>
      <input
        aria-label={label}
        type="number"
        value={draft}
        min={min}
        max={max}
        step={step}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commit();
            e.currentTarget.blur();
          }
          if (e.key === "Escape") {
            setDraft(String(value));
            setError("");
          }
        }}
        aria-invalid={!!error}
      />
      {error && <small className="error">{error}，原值未修改</small>}
    </label>
  );
}
export function Text({
  label,
  value,
  onChange,
  multiline = false,
  nonempty = false,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  multiline?: boolean;
  nonempty?: boolean;
}) {
  const [draft, setDraft] = useState(value),
    [error, setError] = useState("");
  useEffect(() => {
    setDraft(value);
    setError("");
  }, [value]);
  const commit = () => {
    if (nonempty && !draft.trim()) {
      setError("不能为空，原值未修改");
      return;
    }
    setError("");
    if (draft !== value) onChange(draft);
  };
  const props = {
    value: draft,
    "aria-label": label,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(e.target.value),
    onBlur: commit,
  };
  return (
    <label className="field">
      <span>{label}</span>
      {multiline ? (
        <textarea {...props} rows={2} />
      ) : (
        <input
          {...props}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(value);
              setError("");
            }
          }}
        />
      )}
      {error && <small className="error">{error}</small>}
    </label>
  );
}
