import type { Project, Scene } from "./model";

/**
 * 剧情图布局与连线的纯几何计算。
 *
 * 输入一个 Project，输出节点坐标、端口、选项标签与每条边的路径字符串；
 * 组件只负责把这些结果渲染成 SVG / 绝对定位卡片，不再出现散落的魔法偏移。
 *
 * 分层规则：以入口场景为根，沿「选择分支 target」与「播放完成跳转 target」
 * 两类边做最长路径分层（自左向右）；可达子图中检出的回边（环）不计入分层，
 * 保证环不会让深度无限增长。从入口不可达的场景统一放到最右一列。
 */

/** 节点卡片尺寸：与 style.css 的 .scene-node 保持一致。 */
export const NODE_W = 212;
export const NODE_H = 160;
/** 列间距：容纳 200px 的选项标签通道，并留出回流边的竖向走线走廊。 */
export const COL_GAP = 250;
export const ROW_GAP = 96;
export const MARGIN_X = 64;
export const MARGIN_Y = 96;

/** 选项标签贴端口右下方，纵向依次排开。 */
export const LABEL_OFFSET_X = 12;
export const LABEL_OFFSET_Y = 10;
export const LABEL_MAX_W = 200;
export const LABEL_H = 24;
export const LABEL_GAP = 6;

/** 「未连接」短桩与桩头徽标。 */
export const STUB_LEN = 44;
export const BADGE_H = 16;

/**
 * 端口抓取热区：可见端口圆点贴在卡片右缘，但热区中心必须落在卡片之外，
 * 否则会被 z-index 更高的场景卡片按钮吞掉指针事件。
 */
export const PORT_GRAB_DX = 9;
export const PORT_GRAB_R = 12;

/** 上下绕行通道：回流边只在这些水平带里横穿，避免压在卡片上。 */
export const LANE_TOP_Y = 24;
export const LANE_BOTTOM_PAD = 26;
export const LANE_STEP = 18;
export const LANE_COUNT = 3;

/** 走线参数：出端口水平段、目标左缘接近段、圆角半径、贝塞尔控制点伸缩范围。 */
export const BACK_EXIT = 30;
export const BACK_APPROACH = 28;
export const CORNER_R = 12;
export const CURVE_MIN = 48;
export const CURVE_MAX = 200;

export const MIN_WIDTH = 860;
export const MIN_HEIGHT = 560;

export type Pt = { x: number; y: number };

export type GraphNode = {
  id: string;
  name: string;
  /** 场景在 project.scenes 中的序号，用于卡片左上角编号。 */
  sceneIndex: number;
  column: number;
  row: number;
  x: number;
  y: number;
  entry: boolean;
  ending: boolean;
  endingText: string;
  jump: boolean;
  /** 从入口不可达（与 validation 的 SCENE_UNREACHABLE 同源）。 */
  unreachable: boolean;
  choiceCount: number;
  branchCount: number;
};

export type GraphPort = {
  sceneId: string;
  choiceId: string;
  branchId: string;
  /** 选项在所属选择点内的序号字母（A/B/...）。 */
  letter: string;
  text: string;
  /** 解析后的有效目标；悬空（目标已被删除）或软选择留场时为 null。 */
  target: string | null;
  rawTarget: string | null;
  /** 软选择：提交后留在本场景，不画出站连线。 */
  stay?: boolean;
  /** 端口在源卡右缘的位置。 */
  x: number;
  y: number;
  /** 选项标签左上角，落在标签通道内且已做纵向防重叠。 */
  labelX: number;
  labelY: number;
};

export type BranchEdge =
  | {
      kind: "branch";
      branchId: string;
      sceneId: string;
      targetId: string;
      connected: true;
      from: Pt;
      to: Pt;
      d: string;
      stay?: boolean;
    }
  | {
      kind: "branch";
      branchId: string;
      sceneId: string;
      connected: false;
      from: Pt;
      to: Pt;
      /** 短虚线桩的桩头，徽标以它为中心。 */
      stubEnd: Pt;
      d: string;
      /** 软选择的短桩：不是未连接，提交后留在本场。 */
      stay?: boolean;
    };

export type JumpEdge = {
  kind: "jump";
  sceneId: string;
  targetId: string;
  from: Pt;
  to: Pt;
  d: string;
};

export type GraphLayout = {
  nodes: GraphNode[];
  ports: GraphPort[];
  branchEdges: BranchEdge[];
  jumpEdges: JumpEdge[];
  columns: number;
  width: number;
  height: number;
  hasEdges: boolean;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** 播放完成后的跳转目标（普通跳转一条，条件跳转可能多条）。 */
export function completionTargets(s: Scene): string[] {
  if (s.completion.type === "jump")
    return s.completion.target ? [s.completion.target] : [];
  if (s.completion.type === "switch") {
    const ids = s.completion.cases
      .map((item) => item.target)
      .filter((id): id is string => !!id);
    if (s.completion.elseTarget) ids.push(s.completion.elseTarget);
    return ids;
  }
  return [];
}

/** 一个场景的全部出边目标：选择分支 + 播放完成跳转。留场选项不算跳转。 */
function outTargets(s: Scene): string[] {
  const list: string[] = [];
  for (const c of s.choices)
    for (const b of c.branches) if (b.target && !b.stay) list.push(b.target);
  list.push(...completionTargets(s));
  return list;
}

/** 把折线转成带圆角的路径，避免回流边在拐角处出现锐角折返。 */
export function roundedPath(points: Pt[], radius = CORNER_R): string {
  if (points.length < 2) return "";
  const at = (p: Pt) => `${p.x} ${p.y}`;
  let d = `M ${at(points[0])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.max(0, Math.min(radius, inLen / 2, outLen / 2));
    if (r === 0) {
      d += ` L ${at(cur)}`;
      continue;
    }
    const a = {
      x: cur.x + ((prev.x - cur.x) / inLen) * r,
      y: cur.y + ((prev.y - cur.y) / inLen) * r,
    };
    const b = {
      x: cur.x + ((next.x - cur.x) / outLen) * r,
      y: cur.y + ((next.y - cur.y) / outLen) * r,
    };
    d += ` L ${at(a)} Q ${at(cur)} ${at(b)}`;
  }
  d += ` L ${at(points[points.length - 1])}`;
  return d;
}

/** 正向边（目标列在右）用随水平间距伸缩的贝塞尔曲线。 */
function forwardCurve(from: Pt, to: Pt): string {
  const dx = clamp((to.x - from.x) * 0.5, CURVE_MIN, CURVE_MAX);
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
}

export function layoutGraph(p: Project): GraphLayout {
  const scenes = p.scenes;
  const indexOf = new Map(scenes.map((s, i) => [s.id, i]));
  // R1.3：入口为 null 时退化为第一个场景，不抛错。
  const rootId =
    p.entry && indexOf.has(p.entry) ? p.entry : (scenes[0]?.id ?? null);
  if (!scenes.length || !rootId)
    return {
      nodes: [],
      ports: [],
      branchEdges: [],
      jumpEdges: [],
      columns: 0,
      width: MIN_WIDTH,
      height: MIN_HEIGHT,
      hasEdges: false,
    };

  // 邻接表只保留指向真实场景的边；自环不进分层，交给回流边走线。
  const adj = new Map<string, string[]>();
  for (const s of scenes) {
    const set = new Set<string>();
    for (const t of outTargets(s))
      if (indexOf.has(t) && t !== s.id) set.add(t);
    adj.set(s.id, [...set]);
  }

  const reachable = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length) {
    const u = queue.shift()!;
    for (const v of adj.get(u) ?? [])
      if (!reachable.has(v)) {
        reachable.add(v);
        queue.push(v);
      }
  }

  // 强连通分量（Tarjan，迭代式实现，避免深链递归爆栈）：
  // 同一环上的场景归为同一层，环不会让最长路径深度无限增长。
  const comp = new Map<string, number>();
  let compCount = 0;
  {
    const index = new Map<string, number>();
    const low = new Map<string, number>();
    const onStack = new Set<string>();
    const stack: string[] = [];
    let counter = 0;
    for (const root of reachable) {
      if (index.has(root)) continue;
      index.set(root, counter);
      low.set(root, counter);
      counter += 1;
      stack.push(root);
      onStack.add(root);
      const work: { v: string; i: number }[] = [{ v: root, i: 0 }];
      while (work.length) {
        const frame = work[work.length - 1];
        const neighbors = adj.get(frame.v) ?? [];
        if (frame.i < neighbors.length) {
          const w = neighbors[frame.i];
          frame.i += 1;
          if (!index.has(w)) {
            index.set(w, counter);
            low.set(w, counter);
            counter += 1;
            stack.push(w);
            onStack.add(w);
            work.push({ v: w, i: 0 });
          } else if (onStack.has(w)) {
            low.set(frame.v, Math.min(low.get(frame.v)!, index.get(w)!));
          }
          continue;
        }
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1].v;
          low.set(parent, Math.min(low.get(parent)!, low.get(frame.v)!));
        }
        if (low.get(frame.v) === index.get(frame.v)) {
          let w = "";
          do {
            w = stack.pop()!;
            onStack.delete(w);
            comp.set(w, compCount);
          } while (w !== frame.v);
          compCount += 1;
        }
      }
    }
  }

  // 缩点后的 DAG 上做最长路径分层：按拓扑序松弛，结果唯一且稳定。
  const compAdj = new Map<number, number[]>();
  for (let i = 0; i < compCount; i++) compAdj.set(i, []);
  for (const s of scenes) {
    if (!reachable.has(s.id)) continue;
    const from = comp.get(s.id)!;
    for (const v of adj.get(s.id) ?? []) {
      if (!reachable.has(v)) continue;
      const to = comp.get(v)!;
      if (from !== to && !compAdj.get(from)!.includes(to))
        compAdj.get(from)!.push(to);
    }
  }
  const compPost: number[] = [];
  const compSeen = new Set<number>();
  for (let i = 0; i < compCount; i++) {
    if (compSeen.has(i)) continue;
    compSeen.add(i);
    const work: { v: number; i: number }[] = [{ v: i, i: 0 }];
    while (work.length) {
      const frame = work[work.length - 1];
      const neighbors = compAdj.get(frame.v)!;
      if (frame.i < neighbors.length) {
        const w = neighbors[frame.i];
        frame.i += 1;
        if (!compSeen.has(w)) {
          compSeen.add(w);
          work.push({ v: w, i: 0 });
        }
        continue;
      }
      work.pop();
      compPost.push(frame.v);
    }
  }
  const compDepth = new Map<number, number>();
  for (const c of compPost) compDepth.set(c, 0);
  compDepth.set(comp.get(rootId)!, 0);
  for (const c of [...compPost].reverse())
    for (const w of compAdj.get(c) ?? [])
      compDepth.set(w, Math.max(compDepth.get(w) ?? 0, (compDepth.get(c) ?? 0) + 1));
  const depthOf = (id: string) => compDepth.get(comp.get(id)!) ?? 0;
  const maxDepth = Math.max(0, ...[...reachable].map(depthOf));
  const orphanColumn = maxDepth + 1;

  const columnOf = new Map<string, number>();
  for (const s of scenes)
    columnOf.set(s.id, reachable.has(s.id) ? depthOf(s.id) : orphanColumn);

  // 同列内按 project.scenes 的既有顺序排列，保证多次渲染不抖动。
  const byColumn = new Map<number, Scene[]>();
  for (const s of scenes) {
    const col = columnOf.get(s.id)!;
    const list = byColumn.get(col);
    if (list) list.push(s);
    else byColumn.set(col, [s]);
  }
  const columnKeys = [...byColumn.keys()].sort((a, b) => a - b);
  const maxRows = Math.max(...[...byColumn.values()].map((l) => l.length));
  const blockHeight = maxRows * NODE_H + (maxRows - 1) * ROW_GAP;

  const nodes: GraphNode[] = [];
  for (const col of columnKeys) {
    const list = byColumn.get(col)!;
    const ownHeight = list.length * NODE_H + (list.length - 1) * ROW_GAP;
    // 各列在本列内垂直居中，短列不会顶到画布上沿。
    const top = MARGIN_Y + (blockHeight - ownHeight) / 2;
    list.forEach((s, row) => {
      nodes.push({
        id: s.id,
        name: s.name,
        sceneIndex: indexOf.get(s.id)!,
        column: col,
        row,
        x: MARGIN_X + col * (NODE_W + COL_GAP),
        y: top + row * (NODE_H + ROW_GAP),
        entry: s.id === rootId && p.entry === s.id,
        ending: s.completion.type === "ending",
        endingText: s.completion.type === "ending" ? s.completion.text : "",
        jump: s.completion.type === "jump" || s.completion.type === "switch",
        unreachable: !reachable.has(s.id),
        choiceCount: s.choices.length,
        branchCount: s.choices.reduce((n, c) => n + c.branches.length, 0),
      });
    });
  }
  const nodeOf = new Map(nodes.map((n) => [n.id, n]));

  // 端口按分支序号在右缘均匀分布；标签贴端口右下，再按列做纵向防重叠。
  const ports: GraphPort[] = [];
  for (const s of scenes) {
    const node = nodeOf.get(s.id)!;
    const branches = s.choices.flatMap((c) =>
      c.branches.map((b, i) => ({ c, b, i })),
    );
    const total = branches.length;
    branches.forEach(({ c, b, i }, k) => {
      const y = node.y + (NODE_H * (k + 1)) / (total + 1);
      ports.push({
        sceneId: s.id,
        choiceId: c.id,
        branchId: b.id,
        letter: String.fromCharCode(65 + i),
        text: b.text,
        stay: Boolean(b.stay),
        target:
          b.stay || !b.target || !indexOf.has(b.target) ? null : b.target,
        rawTarget: b.stay ? null : b.target,
        x: node.x + NODE_W,
        y,
        labelX: node.x + NODE_W + LABEL_OFFSET_X,
        labelY: y + LABEL_OFFSET_Y,
      });
    });
  }
  const laneOfColumn = new Map<number, GraphPort[]>();
  for (const port of ports) {
    const col = columnOf.get(port.sceneId)!;
    const list = laneOfColumn.get(col);
    if (list) list.push(port);
    else laneOfColumn.set(col, [port]);
  }
  for (const list of laneOfColumn.values()) {
    list.sort((a, b) => a.y - b.y || a.branchId.localeCompare(b.branchId));
    let cursor = Number.NEGATIVE_INFINITY;
    for (const port of list) {
      port.labelY = Math.max(port.y + LABEL_OFFSET_Y, cursor);
      cursor = port.labelY + LABEL_H + LABEL_GAP;
    }
  }
  const labelBottom = ports.length
    ? Math.max(...ports.map((p) => p.labelY + LABEL_H))
    : 0;

  // 画布尺寸由布局结果推导：底部先让出标签与绕行通道。
  const layoutBottom = MARGIN_Y + blockHeight;
  const bottomLaneBase =
    Math.max(layoutBottom, labelBottom) + LANE_BOTTOM_PAD;
  const width = Math.max(
    MIN_WIDTH,
    MARGIN_X * 2 +
      columnKeys.length * NODE_W +
      Math.max(0, columnKeys.length - 1) * COL_GAP,
  );
  const height = Math.max(
    MIN_HEIGHT,
    bottomLaneBase + (LANE_COUNT - 1) * LANE_STEP + 24,
  );
  const topLane = (lane: number) => LANE_TOP_Y + lane * LANE_STEP;
  const bottomLane = (lane: number) => bottomLaneBase + lane * LANE_STEP;

  // 多入边时在目标卡左缘均匀分布；单入边正好落在中点。
  type Incoming = {
    targetId: string;
    kind: "branch" | "jump";
    branchId?: string;
    sceneId: string;
    from: Pt;
    exitX: number;
  };
  const incoming: Incoming[] = [];
  for (const s of scenes) {
    const node = nodeOf.get(s.id)!;
    const exits = node.x + NODE_W + BACK_EXIT;
    for (const c of s.choices)
      for (const b of c.branches) {
        const port = ports.find((p) => p.branchId === b.id)!;
        incoming.push({
          targetId: port.target ?? "",
          kind: "branch",
          branchId: b.id,
          sceneId: s.id,
          from: { x: port.x, y: port.y },
          exitX: exits,
        });
      }
    completionTargets(s).forEach((targetId, index) => {
      if (!indexOf.has(targetId)) return;
      incoming.push({
        targetId,
        kind: "jump",
        sceneId: s.id,
        from: { x: node.x + NODE_W / 2, y: node.y + NODE_H + index * 10 },
        exitX: exits,
      });
    });
  }
  const inboundCount = new Map<string, number>();
  for (const e of incoming)
    inboundCount.set(e.targetId, (inboundCount.get(e.targetId) ?? 0) + 1);
  const inboundSeen = new Map<string, number>();
  const anchorOf = (targetId: string): Pt => {
    const i = inboundSeen.get(targetId) ?? 0;
    inboundSeen.set(targetId, i + 1);
    const node = nodeOf.get(targetId)!;
    return {
      x: node.x,
      y: node.y + (NODE_H * (i + 1)) / ((inboundCount.get(targetId) ?? 1) + 1),
    };
  };

  const branchEdges: BranchEdge[] = [];
  const jumpEdges: JumpEdge[] = [];
  const lanes = { above: 0, below: 0 };
  for (const e of incoming) {
    if (e.kind === "branch") {
      const port = ports.find((p) => p.branchId === e.branchId)!;
      if (!port.target) {
        const stubEnd = { x: port.x + STUB_LEN, y: port.y };
        branchEdges.push({
          kind: "branch",
          branchId: port.branchId,
          sceneId: e.sceneId,
          connected: false,
          stay: port.stay || undefined,
          from: { x: port.x, y: port.y },
          to: stubEnd,
          stubEnd,
          d: `M ${port.x} ${port.y} L ${stubEnd.x} ${stubEnd.y}`,
        });
        continue;
      }
      const to = anchorOf(port.target);
      const sourceCol = columnOf.get(e.sceneId)!;
      const targetCol = columnOf.get(port.target)!;
      let d: string;
      if (targetCol > sourceCol) {
        d = forwardCurve(e.from, to);
      } else {
        // 回流边改走上下绕行通道：先在列间走廊里竖下/竖上，再横穿通道绕回目标左缘。
        const dir: "above" | "below" = to.y < e.from.y ? "above" : "below";
        const lane = lanes[dir] % LANE_COUNT;
        lanes[dir] += 1;
        const laneY = dir === "below" ? bottomLane(lane) : topLane(lane);
        d = roundedPath([
          e.from,
          { x: e.exitX, y: e.from.y },
          { x: e.exitX, y: laneY },
          { x: to.x - BACK_APPROACH, y: laneY },
          { x: to.x - BACK_APPROACH, y: to.y },
          to,
        ]);
      }
      branchEdges.push({
        kind: "branch",
        branchId: port.branchId,
        sceneId: e.sceneId,
        targetId: port.target,
        connected: true,
        from: { x: port.x, y: port.y },
        to,
        d,
      });
      continue;
    }
    const to = anchorOf(e.targetId);
    const lane = lanes.below % LANE_COUNT;
    lanes.below += 1;
    const laneY = bottomLane(lane);
    jumpEdges.push({
      kind: "jump",
      sceneId: e.sceneId,
      targetId: e.targetId,
      from: e.from,
      to,
      d: roundedPath(
        [
          e.from,
          { x: e.exitX, y: e.from.y },
          { x: e.exitX, y: laneY },
          { x: to.x - BACK_APPROACH, y: laneY },
          { x: to.x - BACK_APPROACH, y: to.y },
          to,
        ],
        CORNER_R + 2,
      ),
    });
  }

  return {
    nodes,
    ports,
    branchEdges,
    jumpEdges,
    columns: columnKeys.length,
    width,
    height,
    hasEdges: branchEdges.length > 0 || jumpEdges.length > 0,
  };
}
