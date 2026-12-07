import { useCallback, useRef, useState } from "react";
import type { Project } from "./model";

/**
 * 撤销历史上限：超出后丢弃最旧的一条。上限只约束内存占用，不落盘。
 * 与 `docs/原型说明.md` 的「历史上限 50 条」一致。
 */
export const HISTORY_LIMIT = 50;

/** 项目快照一律深拷贝：历史栈里的每一帧都与后续编辑互相隔离。 */
const snapshot = (p: Project): Project => structuredClone(p);

/**
 * 时间轴撤销 / 重做的内存历史栈。
 *
 * 设计要点：
 * - 历史只活在内存里，不写 localStorage；换项目（打开 / 新建 / 重置）或回到首页时
 *   由 `reset` 清空，避免跨项目回放；
 * - 只有「用户可见的内容变更」才进历史：`commit(before, next)` 由 App 的两个变更
 *   入口（`edit` 与 `commitAssets`）调用，一次调用恰好产生一条记录；
 * - `replace` 用于保存等元数据更新（revision / savedAt），不动历史栈；试玩状态在
 *   App 的独立 state 里，天然不进历史。
 */
export function useHistory(initial: Project | null) {
  const [project, setProject] = useState<Project | null>(initial);
  const past = useRef<Project[]>([]);
  const future = useRef<Project[]>([]);
  // past / future 存在 ref 里，长度变化本身不会触发重渲染；用版本号驱动
  // canUndo / canRedo 的按钮禁用态更新。
  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((n) => n + 1), []);

  /** 记录一次变更：先存变更前的快照，再应用变更后的项目；新编辑清空重做栈。 */
  const commit = useCallback(
    (before: Project, next: Project) => {
      const stack = past.current;
      stack.push(snapshot(before));
      while (stack.length > HISTORY_LIMIT) stack.shift();
      future.current = [];
      setProject(next);
      bump();
    },
    [bump],
  );

  /** 替换项目但不进历史（保存等元数据更新）。 */
  const replace = useCallback((next: Project | null) => setProject(next), []);

  /** 换项目 / 回首页：替换项目并清空历史栈（含重做栈）。 */
  const reset = useCallback(
    (next: Project | null) => {
      past.current = [];
      future.current = [];
      setProject(next);
      bump();
    },
    [bump],
  );

  /**
   * 撤销一步，返回回放后的项目（供调用方据此校验选中 / 场景）；没有可撤销时
   * 返回 `undefined`，调用方据此跳过后续处理。
   */
  const undo = useCallback((): Project | undefined => {
    const stack = past.current;
    if (!stack.length || !project) return undefined;
    future.current.push(snapshot(project));
    const restored = snapshot(stack.pop()!);
    setProject(restored);
    bump();
    return restored;
  }, [project, bump]);

  /** 重做一步，语义与 `undo` 对称。 */
  const redo = useCallback((): Project | undefined => {
    const stack = future.current;
    if (!stack.length || !project) return undefined;
    past.current.push(snapshot(project));
    while (past.current.length > HISTORY_LIMIT) past.current.shift();
    const restored = snapshot(stack.pop()!);
    setProject(restored);
    bump();
    return restored;
  }, [project, bump]);

  return {
    project,
    /** 供 `Projects` 列表等只读场景使用，不改变历史。 */
    replace,
    reset,
    commit,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}
