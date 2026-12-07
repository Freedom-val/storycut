import type { Project } from "./model";
import {
  BACK_APPROACH,
  BACK_EXIT,
  CORNER_R,
  CURVE_MAX,
  CURVE_MIN,
  LABEL_GAP,
  LABEL_H,
  LABEL_OFFSET_X,
  LABEL_OFFSET_Y,
  LANE_BOTTOM_PAD,
  LANE_COUNT,
  LANE_STEP,
  LANE_TOP_Y,
  MARGIN_X,
  MARGIN_Y,
  NODE_H,
  NODE_W,
  ROW_GAP,
  STUB_LEN,
  completionTargets,
  roundedPath,
  type BranchEdge,
  type GraphLayout,
  type GraphPort,
  type JumpEdge,
  type Pt,
} from "./graphLayout";

/**
 * 剧情图的「视图状态」：节点自定义位置。
 *
 * 这里的一切都不属于项目数据——不进 `Project`、不走 `edit()`、不产生撤销记录、
 * 不进入导出 JSON，只以「项目 id」为键缓存在 localStorage 里。删除场景留下的
 * 陈旧条目在读取与保存时都会被静默忽略。
 */

/** 场景 id → 画布坐标。 */
export type ViewPositions = Record<string, Pt>;

const KEY_PREFIX = "storycut.prototype.graphView.v1";

const posKey = (projectId: string) => `${KEY_PREFIX}:${projectId}`;

const finite = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x);

/** 读取某个项目的自定义位置；数据缺失或损坏时回落到空表（即分层自动布局）。 */
export function loadViewPositions(projectId: string): ViewPositions {
  try {
    const raw = localStorage.getItem(posKey(projectId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: ViewPositions = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const point = value as { x?: unknown; y?: unknown } | null;
      if (point && finite(point.x) && finite(point.y))
        out[id] = { x: point.x, y: point.y };
    }
    return out;
  } catch {
    return {};
  }
}

/** 写入自定义位置。视图缓存是可选的，写入失败（如配额超限）不影响编辑。 */
export function saveViewPositions(
  projectId: string,
  positions: ViewPositions,
): void {
  try {
    localStorage.setItem(posKey(projectId), JSON.stringify(positions));
  } catch {
    /* 视图状态丢失可以接受，不打断编辑 */
  }
}

/** 清空某个项目的全部自定义位置（「整理布局」用）。 */
export function clearViewPositions(projectId: string): void {
  try {
    localStorage.removeItem(posKey(projectId));
  } catch {
    /* 同上 */
  }
}

/**
 * 把自定义位置叠加到自动分层布局上。
 *
 * 只重算「受位移影响的几何」——节点坐标、端口、选项标签与连线路径，全部沿用
 * `graphLayout.ts` 的同一套常量与规则（端口沿右缘均匀分布、标签按列防重叠、
 * 回流边走上下绕行通道），**不重跑分层算法**，因此拖动节点不会引发布局重排。
 * 没有任何自定义位置时原样返回入参引用，保证不拖拽时的渲染与改动前完全一致。
 */
export function applyViewPositions(
  layout: GraphLayout,
  project: Project,
  positions: ViewPositions,
): GraphLayout {
  const shifted = layout.nodes.some((node) => {
    const point = positions[node.id];
    return point && (point.x !== node.x || point.y !== node.y);
  });
  if (!shifted) return layout;

  const nodes = layout.nodes.map((node) => {
    const point = positions[node.id];
    return point ? { ...node, x: point.x, y: point.y } : node;
  });
  const nodeOf = new Map(nodes.map((node) => [node.id, node]));

  // 端口沿节点右缘均匀分布；标签仍贴端口右下，随后按列做纵向防重叠。
  const ports: GraphPort[] = [];
  const groups = new Map<string, GraphPort[]>();
  for (const port of layout.ports) {
    const list = groups.get(port.sceneId);
    if (list) list.push(port);
    else groups.set(port.sceneId, [port]);
  }
  for (const [sceneId, list] of groups) {
    const node = nodeOf.get(sceneId);
    if (!node) {
      for (const port of list) ports.push({ ...port });
      continue;
    }
    const total = list.length;
    list.forEach((port, k) => {
      const y = node.y + (NODE_H * (k + 1)) / (total + 1);
      ports.push({
        ...port,
        x: node.x + NODE_W,
        y,
        labelX: node.x + NODE_W + LABEL_OFFSET_X,
        labelY: y + LABEL_OFFSET_Y,
      });
    });
  }
  const byColumn = new Map<number, GraphPort[]>();
  for (const port of ports) {
    const column = nodeOf.get(port.sceneId)?.column ?? 0;
    const list = byColumn.get(column);
    if (list) list.push(port);
    else byColumn.set(column, [port]);
  }
  for (const list of byColumn.values()) {
    list.sort((a, b) => a.y - b.y || a.branchId.localeCompare(b.branchId));
    let cursor = Number.NEGATIVE_INFINITY;
    for (const port of list) {
      port.labelY = Math.max(port.y + LABEL_OFFSET_Y, cursor);
      cursor = port.labelY + LABEL_H + LABEL_GAP;
    }
  }

  const portOf = new Map(ports.map((port) => [port.branchId, port]));
  const columnOf = new Map(nodes.map((node) => [node.id, node.column]));
  const sceneIds = new Set(project.scenes.map((scene) => scene.id));

  // 入边顺序与 graphLayout 完全一致：逐场景，先选择分支、后播放完成跳转。
  type Incoming = {
    targetId: string;
    kind: "branch" | "jump";
    branchId?: string;
    sceneId: string;
    from: Pt;
    exitX: number;
  };
  const incoming: Incoming[] = [];
  for (const scene of project.scenes) {
    const node = nodeOf.get(scene.id);
    if (!node) continue;
    const exitX = node.x + NODE_W + BACK_EXIT;
    for (const choice of scene.choices)
      for (const branch of choice.branches) {
        const port = portOf.get(branch.id);
        if (!port) continue;
        incoming.push({
          targetId: port.target ?? "",
          kind: "branch",
          branchId: branch.id,
          sceneId: scene.id,
          from: { x: port.x, y: port.y },
          exitX,
        });
      }
    completionTargets(scene).forEach((targetId, index) => {
      if (!sceneIds.has(targetId)) return;
      incoming.push({
        targetId,
        kind: "jump",
        sceneId: scene.id,
        from: { x: node.x + NODE_W / 2, y: node.y + NODE_H + index * 10 },
        exitX,
      });
    });
  }

  // 多入边时在目标卡左缘均匀分布；单入边正好落在中点。
  const inboundCount = new Map<string, number>();
  for (const edge of incoming)
    inboundCount.set(edge.targetId, (inboundCount.get(edge.targetId) ?? 0) + 1);
  const inboundSeen = new Map<string, number>();
  const anchorOf = (targetId: string): Pt => {
    const i = inboundSeen.get(targetId) ?? 0;
    inboundSeen.set(targetId, i + 1);
    const node = nodeOf.get(targetId);
    if (!node) return { x: 0, y: 0 };
    return {
      x: node.x,
      y: node.y + (NODE_H * (i + 1)) / ((inboundCount.get(targetId) ?? 1) + 1),
    };
  };

  // 绕行通道基准：底部先让出标签与通道垫，规则与 graphLayout 相同。
  const labelBottom = ports.length
    ? Math.max(...ports.map((port) => port.labelY + LABEL_H))
    : 0;
  const rows = new Map<number, number>();
  for (const node of nodes)
    rows.set(node.column, (rows.get(node.column) ?? 0) + 1);
  const maxRows = Math.max(1, ...rows.values());
  const blockHeight = maxRows * NODE_H + (maxRows - 1) * ROW_GAP;
  const bottomLaneBase =
    Math.max(MARGIN_Y + blockHeight, labelBottom) + LANE_BOTTOM_PAD;
  const topLane = (lane: number) => LANE_TOP_Y + lane * LANE_STEP;
  const bottomLane = (lane: number) => bottomLaneBase + lane * LANE_STEP;

  const branchEdges: BranchEdge[] = [];
  const jumpEdges: JumpEdge[] = [];
  const lanes = { above: 0, below: 0 };
  for (const edge of incoming) {
    if (edge.kind === "branch") {
      const port = portOf.get(edge.branchId!)!;
      if (!port.target) {
        const stubEnd = { x: port.x + STUB_LEN, y: port.y };
        branchEdges.push({
          kind: "branch",
          branchId: port.branchId,
          sceneId: edge.sceneId,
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
      const sourceCol = columnOf.get(edge.sceneId) ?? 0;
      const targetCol = columnOf.get(port.target) ?? 0;
      let d: string;
      if (targetCol > sourceCol) {
        const dx = Math.min(
          CURVE_MAX,
          Math.max(CURVE_MIN, (to.x - edge.from.x) * 0.5),
        );
        d = `M ${edge.from.x} ${edge.from.y} C ${edge.from.x + dx} ${edge.from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
      } else {
        const dir: "above" | "below" = to.y < edge.from.y ? "above" : "below";
        const lane = lanes[dir] % LANE_COUNT;
        lanes[dir] += 1;
        const laneY = dir === "below" ? bottomLane(lane) : topLane(lane);
        d = roundedPath([
          edge.from,
          { x: edge.exitX, y: edge.from.y },
          { x: edge.exitX, y: laneY },
          { x: to.x - BACK_APPROACH, y: laneY },
          { x: to.x - BACK_APPROACH, y: to.y },
          to,
        ]);
      }
      branchEdges.push({
        kind: "branch",
        branchId: port.branchId,
        sceneId: edge.sceneId,
        targetId: port.target,
        connected: true,
        from: { x: port.x, y: port.y },
        to,
        d,
      });
      continue;
    }
    const to = anchorOf(edge.targetId);
    const lane = lanes.below % LANE_COUNT;
    lanes.below += 1;
    const laneY = bottomLane(lane);
    jumpEdges.push({
      kind: "jump",
      sceneId: edge.sceneId,
      targetId: edge.targetId,
      from: edge.from,
      to,
      d: roundedPath(
        [
          edge.from,
          { x: edge.exitX, y: edge.from.y },
          { x: edge.exitX, y: laneY },
          { x: to.x - BACK_APPROACH, y: laneY },
          { x: to.x - BACK_APPROACH, y: to.y },
          to,
        ],
        CORNER_R + 2,
      ),
    });
  }

  // 画布只增不减：节点被拖到原布局范围之外时，撑开滚动区域让它仍可见。
  const neededWidth = Math.max(...nodes.map((node) => node.x + NODE_W)) + MARGIN_X;
  const neededHeight =
    Math.max(...nodes.map((node) => node.y + NODE_H)) +
    LANE_BOTTOM_PAD +
    LANE_COUNT * LANE_STEP;

  return {
    ...layout,
    nodes,
    ports,
    branchEdges,
    jumpEdges,
    width: Math.max(layout.width, neededWidth),
    height: Math.max(layout.height, neededHeight),
  };
}
