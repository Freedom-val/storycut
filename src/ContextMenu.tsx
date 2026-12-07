import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

/**
 * 通用右键菜单（受控组件）。
 *
 * 只负责「渲染 + 交互」，不关心业务：调用方传入打开坐标与菜单项数组，
 * 并在 onClose 里把状态置空即可。这样时间轴片段与素材库缩略图可以共用同一套
 * 边缘翻转、关闭时机、键盘导航与焦点回收逻辑，避免各写一份。
 */
export type ContextMenuItem =
  /** 分组分隔线。 */
  | { separator: true; key?: string }
  | {
      /** 稳定 key，仅用于 React 列表。 */
      key?: string;
      label: string;
      /** 行首图标（可选）。 */
      icon?: ReactNode;
      /** 禁用后仍可聚焦，但不能执行；请同时给出说明性 title。 */
      disabled?: boolean;
      /** 危险操作（删除等）使用警示色。 */
      danger?: boolean;
      /** 禁用 / 补充说明，读屏与悬停都可见。 */
      title?: string;
      onSelect?: () => void;
    };

const isItem = (
  it: ContextMenuItem,
): it is Exclude<ContextMenuItem, { separator: true }> => !("separator" in it);

/** 菜单与视口边缘之间保留的安全间距（px）。 */
const VIEWPORT_MARGIN = 8;

export default function ContextMenu({
  x,
  y,
  items,
  onClose,
  restoreFocusTo,
  label = "快捷菜单",
}: {
  /** 触发点的视口坐标，通常是右键位置。 */
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  /** 关闭后把焦点归还给触发它的元素，保证键盘用户不会丢失位置。 */
  restoreFocusTo?: HTMLElement | null;
  /** 菜单的无障碍名称。 */
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [pos, setPos] = useState({ left: x, top: y });
  const [active, setActive] = useState(0);
  /** 可聚焦的菜单项下标（跳过分隔线）。 */
  const indexes = items.map((it, i) => (isItem(it) ? i : -1)).filter((i) => i >= 0);

  // 视口边缘自动翻转：优先贴在指针右下方，放不下就翻到另一侧，最后整体夹在视口内。
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = x;
    let top = y;
    if (left + width + VIEWPORT_MARGIN > vw) left = x - width;
    if (top + height + VIEWPORT_MARGIN > vh) top = y - height;
    left = Math.min(Math.max(VIEWPORT_MARGIN, left), vw - width - VIEWPORT_MARGIN);
    top = Math.min(Math.max(VIEWPORT_MARGIN, top), vh - height - VIEWPORT_MARGIN);
    // 值未变化时返回原对象，避免 items 每次重建引发无限重渲染。
    setPos((p) => (p.left === left && p.top === top ? p : { left, top }));
  }, [x, y]);

  // 打开时焦点进入菜单；卸载时归还给触发元素。
  useEffect(() => {
    const first = indexes[0];
    const node = first === undefined ? null : itemRefs.current[first];
    (node ?? ref.current)?.focus();
    setActive(first ?? 0);
    return () => restoreFocusTo?.focus();
    // 仅在挂载 / 卸载时执行：菜单打开期间调用方不会替换 items 结构。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 关闭时机：点击菜单外、窗口滚动 / 失焦、Esc。
  useEffect(() => {
    const close = () => closeRef.current();
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    // 捕获阶段监听，保证菜单在任何滚动容器内滚动时都能关闭。
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  const focusIndex = (i: number | undefined) => {
    if (i === undefined) return;
    itemRefs.current[i]?.focus();
    setActive(i);
  };
  const step = (dir: 1 | -1) => {
    if (!indexes.length) return;
    const at = indexes.indexOf(active);
    const next = indexes[(at + dir + indexes.length) % indexes.length];
    focusIndex(next);
  };
  const run = (i: number) => {
    const it = items[i];
    if (!it || !isItem(it) || it.disabled) return;
    it.onSelect?.();
    closeRef.current();
  };
  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      step(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusIndex(indexes[0]);
    } else if (e.key === "End") {
      e.preventDefault();
      focusIndex(indexes[indexes.length - 1]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      run(active);
    } else if (e.key === "Tab") {
      // 菜单是模态的键盘上下文：Tab 直接收起并把焦点交还触发元素。
      e.preventDefault();
      closeRef.current();
    }
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      className="ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onMenuKeyDown}
      onContextMenu={(e) => {
        // 仅阻止菜单自身弹出原生菜单；页面其他区域右键行为不受影响。
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((it, i) =>
        !isItem(it) ? (
          <div
            className="ctx-separator"
            role="separator"
            key={it.key ?? `sep-${i}`}
          />
        ) : (
          <button
            type="button"
            role="menuitem"
            key={it.key ?? `item-${i}`}
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            className={`ctx-item${it.danger ? " danger" : ""}`}
            // 用 aria-disabled 而非 disabled：保留可聚焦性，便于读屏用户获知原因。
            aria-disabled={it.disabled || undefined}
            title={it.title}
            onFocus={() => setActive(i)}
            onClick={() => run(i)}
          >
            {it.icon && <span className="ctx-icon">{it.icon}</span>}
            <span className="ctx-label">{it.label}</span>
          </button>
        ),
      )}
    </div>
  );
}
