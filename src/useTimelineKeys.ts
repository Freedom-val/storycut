import { useEffect } from "react";

/** 焦点在可编辑控件内时，时间轴快捷键全部失效，让用户正常输入字符。 */
function isEditingText(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toLowerCase();
  return (
    tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable
  );
}
/** 原生用空格激活的控件（按钮 / 菜单项 / 链接等）：不抢它们的空格。 */
function ownsSpace(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(
    el.closest('button, a[href], summary, [role="button"], [role="menuitem"]'),
  );
}

/** 时间轴剪辑命令集合：全部由 App 统一实现并复用，快捷键只做按键 → 命令的映射。 */
export type TimelineCommand =
  | "crop-in"
  | "crop-out"
  | "split"
  | "remove"
  | "duplicate"
  | "undo"
  | "redo"
  | "toggle-disabled"
  | "copy"
  | "cut"
  | "paste"
  | "copy-props"
  | "paste-props"
  | "ripple-delete";

/**
 * 时间轴剪辑快捷键：Q / W 裁剪（对齐剪映：Q 向左裁剪 = 入点 / 起点裁到播放头，
 * W 向右裁剪 = 出点 / 终点裁到播放头）、Ctrl(Cmd)+B 分割、Ctrl(Cmd)+D 克隆、
 * V 停用 / 启用选中片段（对齐剪映「停用片段 V」）、
 * Ctrl(Cmd)+C 复制、Ctrl(Cmd)+X 剪切、Ctrl(Cmd)+V 粘贴到播放头、
 * Ctrl(Cmd)+Shift+C 复制属性（音频音量）、Ctrl(Cmd)+Shift+V 粘贴属性、
 * Space 播放 / 暂停、Delete / Backspace 删除、Shift+Delete 波纹删除、
 * Ctrl(Cmd)+Z 撤销、Ctrl(Cmd)+Y 与 Ctrl(Cmd)+Shift+Z 重做。
 * I / O 设试玩区间的入 / 出点（入点 = 当前播放头，出点 ≤ 入点时由 App toast 拒绝）。
 *
 * 原 A / D 裁剪已按要求移除（A / D 不再触发任何时间轴行为）。
 *
 * 这里只负责按键识别、组合键过滤与焦点守卫，命令本体（分割 / 裁剪 / 删除 /
 * 克隆 / 复制粘贴 / 波纹删除 / 撤销 / 重做）统一由 App 通过 `run` 提供，与
 * 工具栏按钮、右键菜单共用同一份实现，避免出现第二套剪辑逻辑。
 *
 * 守卫：焦点在 input / textarea / select / contentEditable 时全部失效（因此
 * Q / W 与 Ctrl+V 在输入框内保持原生输入 / 粘贴行为）；带 Ctrl / Alt / Meta
 * 的组合只拦截上面列出的按键，其余（Ctrl+S、Ctrl+A 等）让路。事件已在别处
 * `preventDefault`（如右键菜单的 Space、预览屏的 Space、播放头滑块的方向键）
 * 时直接让路，避免重复触发。
 */
export function useTimelineKeys({
  enabled = true,
  run,
  togglePlay,
  onRangeIn,
  onRangeOut,
}: {
  /** 编辑器是否处于可剪辑状态（首页 / 试玩模式传 false，快捷键整体失效）。 */
  enabled?: boolean;
  /** 执行一条剪辑命令；命令本体的守卫与换算由 App 负责。 */
  run: (command: TimelineCommand) => void;
  /** 播放 / 暂停预览，语义与预览区播放按钮一致。 */
  togglePlay: () => void;
  /** 设入点（I）：入点 = 当前播放头时刻；守卫与 toast 由 App 负责。 */
  onRangeIn?: () => void;
  /** 设出点（O）：出点 = 当前播放头时刻；出点 ≤ 入点时 App toast 提示。 */
  onRangeOut?: () => void;
}) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!enabled) return;
      // 已在别处处理的按键（右键菜单、预览屏、播放头滑块）不再重复触发。
      if (e.defaultPrevented || e.altKey) return;
      if (isEditingText(e.target)) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === "b") {
          e.preventDefault();
          run("split");
        } else if (key === "z") {
          e.preventDefault();
          run(e.shiftKey ? "redo" : "undo");
        } else if (key === "y") {
          e.preventDefault();
          run("redo");
        } else if (key === "d") {
          e.preventDefault();
          run("duplicate");
        } else if (key === "c") {
          e.preventDefault();
          run(e.shiftKey ? "copy-props" : "copy");
        } else if (key === "x") {
          e.preventDefault();
          run("cut");
        } else if (key === "v") {
          e.preventDefault();
          run(e.shiftKey ? "paste-props" : "paste");
        }
        return;
      }
      if (key === "q") {
        e.preventDefault();
        run("crop-in");
      } else if (key === "w") {
        e.preventDefault();
        run("crop-out");
      } else if (key === "v") {
        // V：停用 / 启用选中的片段（对齐剪映「停用片段 V」）。不带修饰键，
        // 焦点在输入框时由上面的守卫挡下，不会干扰正常输入。
        e.preventDefault();
        run("toggle-disabled");
      } else if (e.key === " ") {
        if (ownsSpace(e.target)) return;
        e.preventDefault();
        togglePlay();
      } else if (key === "i") {
        // 设入点（试玩区间循环）：与并行键位（V / Ctrl 系 / Shift+Delete）互斥。
        if (!onRangeIn) return;
        e.preventDefault();
        onRangeIn();
      } else if (key === "o") {
        // 设出点（试玩区间循环）。
        if (!onRangeOut) return;
        e.preventDefault();
        onRangeOut();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        // Shift+Delete = 波纹删除（后续片段左移闭合空隙）；普通 Delete / Backspace
        // 保持现状：只删除选中片段，保留空隙。
        if (e.shiftKey && e.key === "Delete") run("ripple-delete");
        else run("remove");
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  });
}
