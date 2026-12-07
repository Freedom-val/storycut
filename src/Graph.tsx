import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Flag,
  GitBranch,
  ArrowRight,
  Maximize2,
  Plus,
  Minus,
  LayoutGrid,
  Search,
  X,
} from "lucide-react";
import SceneArt from "./SceneArt";
import { duration, type Project, type Selection } from "./model";
import {
  layoutGraph,
  COL_GAP,
  NODE_H,
  NODE_W,
  PORT_GRAB_DX,
  PORT_GRAB_R,
  STUB_LEN,
  type GraphNode,
  type GraphPort,
  type Pt,
} from "./graphLayout";
import {
  applyViewPositions,
  clearViewPositions,
  loadViewPositions,
  saveViewPositions,
  type ViewPositions,
} from "./graphView";

/** 拖拽中的临时连线状态；坐标一律是画布坐标系（已扣除缩放与滚动）。 */
type DragState = {
  branchId: string;
  sceneId: string;
  from: Pt;
  to: Pt;
  over: string | null;
};

/** 缩放区间与步进：25%–200%，按钮每次 10%。 */
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.1;
/** 位移阈值：小于它按点击处理，达到才进入拖动（平移 / 节点拖动共用）。 */
const DRAG_THRESHOLD = 4;
/** 键盘微调步长（Alt + 方向键）。 */
const NUDGE_STEP = 10;
const clampZoom = (value: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

const hitScene = (nodes: { id: string; x: number; y: number }[], p: Pt) =>
  nodes.find(
    (n) =>
      p.x >= n.x && p.x <= n.x + NODE_W && p.y >= n.y && p.y <= n.y + NODE_H,
  )?.id ?? null;

/** 拖拽预览曲线：向左拖时用负向控制点，避免预览与原线打结。 */
function dragPath(from: Pt, to: Pt) {
  const span = to.x - from.x;
  const dx = Math.sign(span || 1) * Math.min(200, Math.max(40, Math.abs(span) * 0.45));
  return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
}

export default function Graph({
  project: p,
  activeSceneId,
  selection,
  goScene,
  branchSelect,
  branchConnect,
  clearSelection,
  notify,
  openHome,
}: {
  project: Project;
  activeSceneId: string;
  selection: Selection | null;
  goScene: (id: string) => void;
  branchSelect: (sceneId: string, id: string) => void;
  branchConnect: (branchId: string, targetId: string) => void;
  clearSelection: () => void;
  notify: (text: string) => void;
  /** 影游首页根节点点击回调：打开「首页」工作区（未传则 toast 提示）。 */
  openHome?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // 场景搜索：query 为输入原文，cursor 为 Enter 循环定位的当前匹配下标（-1 = 未定位）。
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(-1);

  const layout = useMemo(() => layoutGraph(p), [p]);
  // 影游首页根节点锚定入口场景（§3.2⑥：剧情图把首页画成入口前的特殊根节点）。
  const entryNode = layout.nodes.find((n) => n.entry);

  // 节点位置：浏览器缓存优先；没有缓存时用工程里导出的坐标。
  const [positions, setPositions] = useState<ViewPositions>({});
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  useEffect(() => {
    const cached = loadViewPositions(p.id);
    const fromProject = p.graphPositions ?? {};
    const loaded = Object.keys(cached).length ? cached : fromProject;
    positionsRef.current = loaded;
    setPositions(loaded);
  }, [p.id]);

  // 视图几何 = 自动分层布局 + 自定义位置（无自定义位置时原样返回 layout）。
  const view = useMemo(
    () => applyViewPositions(layout, p, positions),
    [layout, p, positions],
  );
  const { width, height, nodes, ports, branchEdges, jumpEdges } = view;

  const portOf = useMemo(
    () => new Map(ports.map((port) => [port.branchId, port])),
    [ports],
  );
  const nodeOf = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );

  const q = query.trim().toLowerCase();
  const matches = q
    ? nodes.filter((node) => node.name.toLowerCase().includes(q))
    : [];
  const matchIds = new Set(matches.map((node) => node.id));

  /**
   * 把目标节点在滚动容器里居中（按新缩放模型推导）。
   * 内容坐标 = 世界坐标 × 当前缩放：`.graph-size` 尺寸为「画布宽高 × zoom」，
   * `.graph-canvas` 以 `transform: scale(zoom)`（origin 左上）绘制，滚动由
   * `.graph-scroll` 承担。节点中心的「内容像素」因此是 (x + NODE_W/2)·scale 与
   * (y + NODE_H/2)·scale，各自减去滚动容器可视区的一半即为目标 scrollLeft / scrollTop。
   * 节点坐标取视图坐标（含用户拖拽后的位置），与自动分层布局解耦；缩放是用户视角，
   * 不再由 ResizeObserver 自动重置。
   */
  const centerOn = (nodeId: string) => {
    const node = nodeOf.get(nodeId);
    const scroll = scrollRef.current;
    if (!node || !scroll) return;
    const scale = zoomRef.current || 1;
    scroll.scrollTo({
      left: (node.x + NODE_W / 2) * scale - scroll.clientWidth / 2,
      top: (node.y + NODE_H / 2) * scale - scroll.clientHeight / 2,
      behavior: "auto",
    });
  };
  /** Enter 在匹配项之间循环：连续 Enter 跳到下一个，越过最后一个回到第一个。 */
  const stepMatch = (dir: number) => {
    if (!matches.length) return;
    const next = (cursor + dir + matches.length) % matches.length;
    setCursor(next);
    centerOn(matches[next].id);
  };
  const clearSearch = () => {
    setQuery("");
    setCursor(-1);
  };

  // ---- 缩放：滚轮以光标为锚点，rAF 合并；按钮按 10% 步进 ----
  const wheelAnchorRef = useRef<{
    wx: number;
    wy: number;
    vx: number;
    vy: number;
  } | null>(null);
  const pendingZoomRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);
  const zoomRafRef = useRef(0);
  const didFitRef = useRef(false);

  /**
   * 提交一帧滚轮缩放：先算出「光标下的世界坐标在缩放后仍停在光标处」所需的
   * 滚动偏移，再交给缩放后的 layout effect 落地，避免缩放瞬间的视觉跳变。
   */
  const commitWheelZoom = () => {
    zoomRafRef.current = 0;
    const next = pendingZoomRef.current;
    pendingZoomRef.current = null;
    if (next === null || next === zoomRef.current) return;
    const anchor = wheelAnchorRef.current;
    if (anchor)
      pendingScrollRef.current = {
        left: anchor.wx * next - anchor.vx,
        top: anchor.wy * next - anchor.vy,
      };
    setZoom(next);
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const pending = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (!el || !pending) return;
    el.scrollLeft = pending.left;
    el.scrollTop = pending.top;
  }, [zoom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    /** 把不同 deltaMode（行 / 页）归一化成像素。 */
    const toPixels = (event: WheelEvent) =>
      event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
    const onWheel = (event: WheelEvent) => {
      // 普通滚轮与 Ctrl/Cmd + 滚轮（触控板双指捏合同源）都以光标为锚点缩放；
      // 只有 Shift + 滚轮（且不带 Ctrl/Cmd）才是画布水平平移。
      if (!event.shiftKey || event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = el.getBoundingClientRect();
        const vx = event.clientX - rect.left;
        const vy = event.clientY - rect.top;
        const scale = zoomRef.current || 1;
        wheelAnchorRef.current = {
          wx: (el.scrollLeft + vx) / scale,
          wy: (el.scrollTop + vy) / scale,
          vx,
          vy,
        };
        const factor = Math.exp(-event.deltaY * toPixels(event) * 0.0015);
        const from = pendingZoomRef.current ?? scale;
        pendingZoomRef.current = clampZoom(from * factor);
        if (!zoomRafRef.current)
          zoomRafRef.current = requestAnimationFrame(commitWheelZoom);
        return;
      }
      // Shift + 滚轮：左右平移。
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      el.scrollLeft += delta * toPixels(event);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (zoomRafRef.current) cancelAnimationFrame(zoomRafRef.current);
      zoomRafRef.current = 0;
    };
  }, []);

  /** 适应画布：整图缩放到可视宽度内，并把视角复位到左上角。 */
  const fitCanvas = (canvasWidth: number) => {
    const el = scrollRef.current;
    const available = Math.max(1, (el?.clientWidth ?? canvasWidth) - 16);
    const next = clampZoom(Math.min(1, available / Math.max(1, canvasWidth)));
    if (next === zoomRef.current) {
      if (el) {
        el.scrollLeft = 0;
        el.scrollTop = 0;
      }
      pendingScrollRef.current = null;
      return;
    }
    pendingScrollRef.current = { left: 0, top: 0 };
    setZoom(next);
  };
  const fit = () => fitCanvas(width);

  // 自动适应只发生在首次挂载：此后窗口 / 容器尺寸变化不再改动用户视角。
  useLayoutEffect(() => {
    if (didFitRef.current) return;
    didFitRef.current = true;
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- 画布平移：空白处左键 / 中键拖动，位移 < 4px 视为空白单击 ----
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{
    id: number;
    sx: number;
    sy: number;
    sl: number;
    st: number;
    moved: boolean;
    button: number;
  } | null>(null);
  const clearSelectionRef = useRef(clearSelection);
  clearSelectionRef.current = clearSelection;

  const beginPan = (event: React.PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    const el = scrollRef.current;
    if (!el) return;
    const target = event.target as Element | null;
    // 命中节点 / 连线 / 端口 / 选项标签时不进入平移，交给它们各自的手势。
    if (target?.closest('button, [role="button"], .port-handle')) return;
    if (event.button === 1) event.preventDefault(); // 抑制中键自动滚动
    panRef.current = {
      id: event.pointerId,
      sx: event.clientX,
      sy: event.clientY,
      sl: el.scrollLeft,
      st: el.scrollTop,
      moved: false,
      button: event.button,
    };
    setPanning(true);
  };

  useEffect(() => {
    if (!panning) return;
    const el = scrollRef.current;
    const onMove = (event: PointerEvent) => {
      const pan = panRef.current;
      if (!el || !pan || event.pointerId !== pan.id) return;
      const dx = event.clientX - pan.sx;
      const dy = event.clientY - pan.sy;
      if (!pan.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      pan.moved = true;
      el.scrollLeft = pan.sl - dx;
      el.scrollTop = pan.st - dy;
    };
    const onUp = (event: PointerEvent) => {
      const pan = panRef.current;
      panRef.current = null;
      setPanning(false);
      if (!el || !pan || event.pointerId !== pan.id) return;
      // 空白处单击（位移 < 4px）清除当前选中；平移本身不产生任何历史。
      if (!pan.moved && pan.button === 0) clearSelectionRef.current();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [panning]);

  // ---- 节点拖拽移动：位置写入视图缓存，不进项目模型 ----
  const [nodeDrag, setNodeDrag] = useState<string | null>(null);
  const nodeDragRef = useRef<{
    id: string;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  } | null>(null);
  const nodeMovedRef = useRef(false);
  const dragPosRef = useRef<Pt | null>(null);
  const dragRafRef = useRef(0);
  const suppressClickRef = useRef(false);

  /** 落定一个节点的位置；persist 时同步写入视图缓存，并丢弃已删除场景的陈旧条目。 */
  const applyNodePosition = (id: string, point: Pt, persist: boolean) => {
    const next = { ...positionsRef.current, [id]: point };
    positionsRef.current = next;
    setPositions(next);
    if (!persist) return;
    const alive = new Set(p.scenes.map((scene) => scene.id));
    const pruned: ViewPositions = {};
    for (const [key, value] of Object.entries(next))
      if (alive.has(key)) pruned[key] = value;
    saveViewPositions(p.id, pruned);
  };

  const commitNodeDrag = () => {
    dragRafRef.current = 0;
    const drag = nodeDragRef.current;
    const point = dragPosRef.current;
    if (!drag || !point) return;
    applyNodePosition(drag.id, point, false);
  };

  const beginNodeDrag = (event: React.PointerEvent, node: GraphNode) => {
    if (event.button !== 0) return;
    suppressClickRef.current = false;
    nodeMovedRef.current = false;
    dragPosRef.current = null;
    nodeDragRef.current = {
      id: node.id,
      sx: event.clientX,
      sy: event.clientY,
      ox: node.x,
      oy: node.y,
    };
    setNodeDrag(node.id);
  };

  useEffect(() => {
    if (!nodeDrag) return;
    const onMove = (event: PointerEvent) => {
      const current = nodeDragRef.current;
      if (!current) return;
      const dx = event.clientX - current.sx;
      const dy = event.clientY - current.sy;
      if (!nodeMovedRef.current && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      nodeMovedRef.current = true;
      const scale = zoomRef.current || 1;
      dragPosRef.current = {
        x: current.ox + dx / scale,
        y: current.oy + dy / scale,
      };
      if (!dragRafRef.current)
        dragRafRef.current = requestAnimationFrame(commitNodeDrag);
    };
    const onUp = () => {
      const current = nodeDragRef.current;
      nodeDragRef.current = null;
      if (dragRafRef.current) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = 0;
      }
      if (current && nodeMovedRef.current) {
        // 拖动结束抑制随之而来的 click，避免误触发「打开场景」。
        suppressClickRef.current = true;
        const point = dragPosRef.current;
        if (point) applyNodePosition(current.id, point, true);
      }
      nodeMovedRef.current = false;
      dragPosRef.current = null;
      setNodeDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeDrag]);

  /** 整理布局：清空自定义位置，回到分层自动布局并执行一次适应画布。 */
  const relayout = () => {
    clearViewPositions(p.id);
    positionsRef.current = {};
    setPositions({});
    fitCanvas(layout.width);
  };

  // ---- 图上拖拽连线（既有行为，零改动） ----
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragging = drag !== null;
  const dragRef = useRef<DragState | null>(null);
  const layoutRef = useRef(view);
  const connectRef = useRef(branchConnect);
  const notifyRef = useRef(notify);
  dragRef.current = drag;
  layoutRef.current = view;
  connectRef.current = branchConnect;
  notifyRef.current = notify;

  const beginDrag = (event: React.PointerEvent, port: GraphPort) => {
    event.stopPropagation();
    if (port.stay) {
      notify(
        "该选项已设为留在本场。要连到其他场景，请先在属性里取消「提交后留在本场景」。",
      );
      return;
    }
    setDrag({
      branchId: port.branchId,
      sceneId: port.sceneId,
      from: { x: port.x, y: port.y },
      to: { x: port.x, y: port.y },
      over: null,
    });
  };

  useEffect(() => {
    if (!dragging) return;
    const toCanvas = (clientX: number, clientY: number): Pt => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      const scale = zoomRef.current || 1;
      return {
        x: (clientX - rect.left) / scale,
        y: (clientY - rect.top) / scale,
      };
    };
    const onMove = (event: PointerEvent) => {
      const p = toCanvas(event.clientX, event.clientY);
      const current = dragRef.current;
      if (!current) return;
      setDrag({ ...current, to: p, over: hitScene(layoutRef.current.nodes, p) });
    };
    const onUp = (event: PointerEvent) => {
      const current = dragRef.current;
      setDrag(null);
      if (!current) return;
      const p = toCanvas(event.clientX, event.clientY);
      const hit = hitScene(layoutRef.current.nodes, p);
      if (!hit) return; // 落在空白处：取消，模型不变
      if (hit === current.sceneId) {
        notifyRef.current("不能把分支连接到它所在的场景，请拖到其他场景。");
        return;
      }
      connectRef.current(current.branchId, hit);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, [dragging]);

  return (
    <section className="graph-workspace panel">
      <div className="panel-heading">
        <span>
          <GitBranch size={16} /> 剧情结构{" "}
          <small>
            {p.scenes.length} 个场景 ·{" "}
            {p.scenes.reduce(
              (n, s) =>
                n + s.choices.reduce((n, c) => n + c.branches.length, 0),
              0,
            )}{" "}
            条选择分支
          </small>
          {q && (
            <small className="graph-search-count" data-testid="graph-match-count">
              {matches.length ? `${matches.length} 处匹配` : "没有匹配的场景"}
            </small>
          )}
        </span>
        <div className="graph-search">
          <Search size={13} />
          <input
            data-testid="graph-search"
            aria-label="搜索场景"
            placeholder="搜索场景…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepMatch(1);
              } else if (e.key === "Escape") {
                e.preventDefault();
                clearSearch();
              }
            }}
          />
          {q && (
            <button
              className="icon-btn"
              aria-label="清除场景搜索"
              onClick={clearSearch}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <div className="graph-zoom">
          <button
            className="icon-btn"
            data-testid="graph-zoom-out"
            aria-label="缩小剧情图"
            onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
          >
            <Minus size={13} />
          </button>
          <span data-testid="graph-zoom-level">{Math.round(zoom * 100)}%</span>
          <button
            className="icon-btn"
            data-testid="graph-zoom-in"
            aria-label="放大剧情图"
            onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
          >
            <Plus size={13} />
          </button>
          <button
            className="icon-btn"
            data-testid="graph-zoom-fit"
            aria-label="适应剧情画布"
            onClick={fit}
          >
            <Maximize2 size={13} />
          </button>
          <button
            className="icon-btn"
            data-testid="graph-relayout"
            aria-label="整理布局"
            onClick={relayout}
          >
            <LayoutGrid size={13} />
          </button>
        </div>
      </div>
      <div
        className={`graph-scroll${panning ? " panning" : ""}`}
        ref={scrollRef}
        onPointerDown={beginPan}
        // 画布没有原生拖放源：拦掉 dragstart，避免浏览器用原生拖拽抢走节点拖动的指针序列。
        onDragStart={(event) => event.preventDefault()}
      >
        <div
          className="graph-size"
          style={{ width: width * zoom, height: height * zoom }}
        >
          <div
            className="graph-canvas"
            ref={canvasRef}
            style={{
              width,
              height,
              transform: `scale(${zoom})`,
              transformOrigin: "top left",
            }}
            data-columns={layout.columns}
          >
            <svg
              className="graph-lines"
              width={width}
              height={height}
              aria-label="剧情分支连线"
            >
              <defs>
                <marker
                  id="arrow-purple"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0 0L10 5 0 10" style={{ fill: "var(--accent)" }} />
                </marker>
                <marker
                  id="arrow-gray"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M0 0L10 5 0 10" style={{ fill: "var(--text-muted)" }} />
                </marker>
              </defs>
              {jumpEdges.map((edge, index) => (
                <g
                  key={`jump-${edge.sceneId}-${index}`}
                  className="edge-jump"
                  data-from={edge.sceneId}
                  data-target={edge.targetId}
                >
                  <path
                    d={edge.d}
                    fill="none"
                    style={{ stroke: "var(--text-muted)" }}
                    strokeWidth="1.6"
                    strokeDasharray="5 6"
                    markerEnd="url(#arrow-gray)"
                  />
                </g>
              ))}
              {branchEdges.map((edge) => {
                const port = portOf.get(edge.branchId)!;
                const active = selection?.id === edge.branchId;
                const connected = edge.connected;
                return (
                  <g
                    key={edge.branchId}
                    className={`edge-branch ${connected ? "connected" : edge.stay ? "stay" : "unconnected"}`}
                    data-branch={edge.branchId}
                    data-connected={connected ? "true" : "false"}
                    data-stay={edge.connected ? undefined : edge.stay ? "true" : undefined}
                    data-target={connected ? edge.targetId : ""}
                  >
                    <path
                      className={connected ? "edge-line" : "edge-stub"}
                      d={edge.d}
                      fill="none"
                      style={{
                        stroke: connected || edge.stay ? "var(--accent)" : "var(--danger)",
                      }}
                      strokeWidth={active ? 3 : 1.8}
                      strokeDasharray={connected ? undefined : "6 5"}
                      markerEnd={connected ? "url(#arrow-purple)" : undefined}
                    />
                    <path
                      role="button"
                      aria-label={`连线 ${port.text}`}
                      tabIndex={0}
                      d={edge.d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth="22"
                      onClick={() => branchSelect(edge.sceneId, edge.branchId)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter")
                          branchSelect(edge.sceneId, edge.branchId);
                      }}
                    />
                  </g>
                );
              })}
              {ports.map((port) => {
                const portActive = selection?.id === port.branchId;
                return (
                  <g
                    key={`port-${port.branchId}`}
                    className={`edge-port ${port.stay ? "stay" : port.target ? "connected" : "unconnected"} ${portActive ? "active" : ""}`}
                  >
                    <circle
                      cx={port.x}
                      cy={port.y}
                      r={portActive ? 5.5 : 3.5}
                      style={{
                        fill: port.stay || port.target ? "var(--accent-hover)" : "var(--danger)",
                        stroke: portActive ? "var(--accent)" : "none",
                      }}
                      strokeWidth="2"
                    />
                    <circle
                      className="port-handle"
                      data-testid={`port-${port.branchId}`}
                      cx={port.x + PORT_GRAB_DX}
                      cy={port.y}
                      r={PORT_GRAB_R}
                      fill="transparent"
                      onPointerDown={(event) => beginDrag(event, port)}
                    >
                      <title>{`拖动「${port.text}」到目标场景以建立连接`}</title>
                    </circle>
                  </g>
                );
              })}
              {/* 「播放完毕」独立输出端口：仅播放完成跳转的场景才有。 */}
              {nodes
                .filter((node) => node.jump)
                .map((node) => {
                  const cx = node.x + NODE_W / 2;
                  const cy = node.y + NODE_H;
                  return (
                    <path
                      key={`jump-port-${node.id}`}
                      className="jump-port"
                      d={`M ${cx} ${cy - 5} L ${cx + 5} ${cy} L ${cx} ${cy + 5} L ${cx - 5} ${cy} Z`}
                      style={{ fill: "var(--text-muted)" }}
                    />
                  );
                })}
              {drag && (
                <path
                  className="edge-drag"
                  d={dragPath(drag.from, drag.to)}
                  fill="none"
                  style={{ stroke: "var(--accent)" }}
                  strokeWidth="2"
                  strokeDasharray="5 5"
                  markerEnd="url(#arrow-purple)"
                />
              )}
            </svg>
            {nodes.map((node) => {
              const scene = p.scenes[node.sceneIndex];
              const matched = q !== "" && matchIds.has(node.id);
              const current = q !== "" && matches[cursor]?.id === node.id;
              return (
                <button
                  key={node.id}
                  data-testid={`node-${node.id}`}
                  draggable={false}
                  className={`scene-node ${activeSceneId === node.id ? "active" : ""} ${node.ending ? "ending" : ""} ${drag?.over === node.id ? "drop-target" : ""} ${nodeDrag === node.id ? "dragging" : ""} ${q ? (matched ? "search-match" : "search-dim") : ""} ${current ? "search-current" : ""}`}
                  style={{ left: node.x, top: node.y }}
                  onPointerDown={(event) => beginNodeDrag(event, node)}
                  onClick={() => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    goScene(node.id);
                  }}
                  onKeyDown={(event) => {
                    if (!event.altKey) return;
                    const dx =
                      event.key === "ArrowLeft"
                        ? -NUDGE_STEP
                        : event.key === "ArrowRight"
                          ? NUDGE_STEP
                          : 0;
                    const dy =
                      event.key === "ArrowUp"
                        ? -NUDGE_STEP
                        : event.key === "ArrowDown"
                          ? NUDGE_STEP
                          : 0;
                    if (!dx && !dy) return;
                    event.preventDefault();
                    applyNodePosition(
                      node.id,
                      { x: node.x + dx, y: node.y + dy },
                      true,
                    );
                  }}
                >
                  <div className="node-header">
                    <span>
                      {String(node.sceneIndex + 1).padStart(2, "0")}{" "}
                      <b>{node.name}</b>
                    </span>
                    <span className="node-marks">
                      {node.entry && <Flag size={13} />}
                      {node.ending && (
                        <i className="node-flag">
                          <Flag size={11} />
                          结局
                        </i>
                      )}
                    </span>
                  </div>
                  <SceneArt art={scene.art} thumb={scene.thumb} />
                  <div className="node-footer">
                    <span>
                      {node.entry ? "入口场景" : `${node.choiceCount} 个选择点`}
                    </span>
                    <span>{(duration(scene) / 1000).toFixed(1)}s</span>
                  </div>
                </button>
              );
            })}
            {p.home && (entryNode ?? layout.nodes[0]) && (
              (() => {
                // 首页根节点在入口场景前一列；入口已在最左列时贴画布左缘收窄。
                const anchor = entryNode ?? layout.nodes[0];
                const homeX = Math.max(8, anchor.x - COL_GAP);
                const edgeLeft = homeX + NODE_W;
                return (
                  <>
                    <i
                      className="graph-home-edge"
                      aria-hidden="true"
                      style={{
                        left: edgeLeft,
                        top: anchor.y + NODE_H / 2 - 1,
                        width: Math.max(8, anchor.x - edgeLeft),
                      }}
                    />
                    <button
                      type="button"
                      data-testid="graph-home-node"
                      className="scene-node home-root-node"
                      style={{ left: homeX, top: anchor.y }}
                      onClick={() =>
                        openHome
                          ? openHome()
                          : notify("在「首页」工作区编辑影游首页。")
                      }
                      title="影游首页：点击进入「首页」工作区编辑"
                    >
                      <div className="node-heading">
                        <span className="node-name">首页</span>
                        <span className="node-marks">
                          <i className="node-flag">根</i>
                        </span>
                      </div>
                      <div className="home-root-body">
                        <strong>{p.home.title ?? p.name}</strong>
                        <small>{(p.home.hotspots ?? []).length} 个热区</small>
                      </div>
                      <div className="node-footer">
                        <span>影游首页</span>
                        <span>图像映射</span>
                      </div>
                    </button>
                  </>
                );
              })()
            )}
            {ports.map((port) => (
              <button
                key={`label-${port.branchId}`}
                data-testid={`label-${port.branchId}`}
                draggable={false}
                className={`edge-label ${selection?.id === port.branchId ? "active" : ""} ${port.stay || port.target ? "" : "unconnected"}`}
                style={{ left: port.labelX, top: port.labelY }}
                onClick={() => branchSelect(port.sceneId, port.branchId)}
                onPointerDown={(event) => beginDrag(event, port)}
                title={`拖动可把「${port.text}」连接到其他场景`}
              >
                <span className="letter">{port.letter}</span>
                <span className="edge-text">{port.text}</span>
                <ArrowRight size={11} />
                {port.stay ? (
                  <small className="edge-stay">留在本场</small>
                ) : port.target ? (
                  <small>{nodeOf.get(port.target)?.name}</small>
                ) : (
                  <small className="edge-missing">未连接</small>
                )}
              </button>
            ))}
            {branchEdges
              .filter((edge) => !edge.connected)
              .map((edge) => {
                const port = portOf.get(edge.branchId)!;
                return (
                  <span
                    key={`badge-${edge.branchId}`}
                    className={`edge-badge${edge.stay ? " stay" : ""}`}
                    data-testid={
                      edge.stay
                        ? `stay-${edge.branchId}`
                        : `unconnected-${edge.branchId}`
                    }
                    style={{
                      left: port.x + STUB_LEN,
                      top: port.y,
                    }}
                  >
                    {edge.stay ? "留在本场" : "未连接"}
                  </span>
                );
              })}
          </div>
        </div>
      </div>
      {/* 空态引导与图例固定在面板层：不随画布缩放 / 平移移动，也不参与缩放。 */}
      {!layout.hasEdges && (
        <div className="graph-guide" data-testid="graph-guide">
          <GitBranch size={20} />
          {p.scenes.length === 0 ? (
            <p>还没有场景。先在左侧新增场景，再给它添加选择点。</p>
          ) : (
            <p>从场景右侧的分支端口拖到目标场景，建立连接。</p>
          )}
        </div>
      )}
      {layout.hasEdges && (
        <div className="graph-legend" data-testid="graph-legend">
          <span>
            <i className="purple-dot" />
            选择分支
          </span>
          <span>
            <i className="red-dash" />
            未连接分支
          </span>
          <span>
            <i />
            播放完成跳转（虚线）
          </span>
          <span>拖动端口或选项标签连线 · 点击连线编辑目标</span>
        </div>
      )}
      <div className="graph-footer">
        从左到右按故事流向分层 · 滚轮缩放、Shift+滚轮平移、空白处拖动平移 ·
        拖动节点调整摆放 ·「整理布局」恢复自动分层
      </div>
    </section>
  );
}
