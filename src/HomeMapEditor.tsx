import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  Contrast,
  FolderOpen,
  Frame,
  Home as HomeIcon,
  ImagePlus,
  MousePointer2,
  Settings as SettingsIcon,
  Trash2,
  Wand2,
} from "lucide-react";
import { Field } from "./Fields";
import { ActionsEditor, ConditionEditor } from "./HomeShared";
import { mediaUrl, getStoredMedia, putMedia } from "./mediaStore";
import { IMAGE_ACCEPT, importMediaFiles } from "./mediaImport";
import { floodSelectRect } from "./homeMap";
import {
  uid,
  type HomeConfig,
  type HomeHotspot,
  type PanelRegion,
  type Project,
} from "./model";

type MapTool = "select" | "wand" | "rect" | "delete";
/** 工具栏按钮：lucide 图标 + 无障碍名 + 悬停浮层（功能名 + 一句话用途）。 */
const TOOLS: Array<{
  key: MapTool;
  label: string;
  tip: string;
  Icon: typeof MousePointer2;
}> = [
  {
    key: "select",
    label: "选择 / 调整",
    tip: "选择 / 调整 · 拖移框选区位置，手柄改大小",
    Icon: MousePointer2,
  },
  {
    key: "wand",
    label: "自动框选（魔棒）",
    tip: "自动框选（魔棒）· 点画面元素按颜色自动圈出区域",
    Icon: Wand2,
  },
  {
    key: "rect",
    label: "手动框选",
    tip: "手动框选 · 在画布上按住拖出一个矩形区域",
    Icon: Frame,
  },
  {
    key: "delete",
    label: "删除",
    tip: "删除 · 点击框选区即移除（可用撤销还原）",
    Icon: Trash2,
  },
];
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
/** 手动框选 / 拖拽缩放的最小尺寸（图像像素）。 */
const MIN_RECT_PX = 8;
/** 画布目标：首页热区 / 读档面板皮肤 / 设置面板皮肤（共用同一套工具）。 */
type CanvasTarget = "home" | "load" | "settings";
const CANVAS_TABS: Array<{
  key: CanvasTarget;
  label: string;
  tip: string;
  Icon: typeof HomeIcon;
}> = [
  { key: "home", label: "首页", tip: "首页画布 · 框选首页交互热区", Icon: HomeIcon },
  {
    key: "load",
    label: "读档面板",
    tip: "读档面板 · 设计读存档面板皮肤与槽位部件",
    Icon: FolderOpen,
  },
  {
    key: "settings",
    label: "设置面板",
    tip: "设置面板 · 设计设置面板皮肤与部件",
    Icon: SettingsIcon,
  },
];
const REGION_KIND_LABEL: Record<PanelRegion["kind"], string> = {
  back: "返回首页",
  "slot-0": "存档槽位 1",
  "slot-1": "存档槽位 2",
  "slot-2": "存档槽位 3",
  "slot-auto": "检查点槽",
  volume: "主音量滑杆",
  "toggle-subtitles": "字幕开关",
  reserved: "预留（即将推出）",
  deco: "纯装饰",
};
/** 归一化矩形（HomeHotspot.rect 与 PanelRegion.rect 同形状）。 */
type Rect = { x: number; y: number; w: number; h: number };

/**
 * 首页图像映射 + 可设计面板编辑器（三期）：三画布 tab（首页热区 / 读档面板 /
 * 设置面板）共用同一套工具（选择调整 / 魔棒自动框选 / 手动框选 / 删除）与
 * 容差滑杆。首页画布框选的是热区（六类型行为 + 条件 / 动作）；面板画布框选
 * 的是部件区域（kind 下拉，v1 无条件无动作）。所有修改走 patchHome（edit()
 * 撤销链）；图片文件 putMedia 落 IndexedDB（与场景导入一致，不入撤销）。
 */
export default function HomeMapEditor({
  project,
  home,
  patchHome,
  edit,
  notify,
}: {
  project: Project;
  home: HomeConfig;
  patchHome: (fn: (h: HomeConfig) => void) => void;
  edit: (fn: (p: Project) => void) => void;
  notify: (text: string) => void;
}) {
  // 画布目标 tab：首页 / 读档面板 / 设置面板（共用工具与交互）。
  const [canvasTab, setCanvasTab] = useState<CanvasTarget>("home");
  const [tool, setTool] = useState<MapTool>("select");
  const [tolerance, setTolerance] = useState(30);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const naturalRef = useRef({ w: 0, h: 0 });
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<
    | null
    | {
        kind: "move" | "resize";
        handle: string;
        startX: number;
        startY: number;
        orig: Rect;
        pointerId: number;
      }
  >(null);
  const rectStartRef = useRef<{ x: number; y: number } | null>(null);
  const [rectDraft, setRectDraft] = useState<Rect | null>(null);

  const imageIdOf = (target: CanvasTarget) =>
    target === "home"
      ? home.imageAssetId
      : home.panels?.[target]?.imageAssetId;
  const imageUrl = imageIdOf(canvasTab)
    ? mediaUrl(imageIdOf(canvasTab)!)
    : undefined;
  const entries: Array<{ id: string; rect: Rect }> =
    canvasTab === "home"
      ? home.hotspots ?? []
      : home.panels?.[canvasTab]?.regions ?? [];
  const selected =
    entries.find((h) => h.id === selectedId) ?? null;

  /** 写当前画布的矩形条目列表（首页=热区；面板=部件区域）。 */
  function writeEntries(
    mutate: (list: Array<{ id: string; rect: Rect }>) => Array<{ id: string; rect: Rect }>,
  ) {
    patchHome((cfg) => {
      if (!cfg) return;
      if (canvasTab === "home") {
        cfg.hotspots = mutate(cfg.hotspots ?? []) as HomeHotspot[];
        return;
      }
      cfg.panels = cfg.panels ?? {};
      const skin = cfg.panels[canvasTab] ?? {
        imageAssetId: null,
        regions: [],
      };
      cfg.panels[canvasTab] = {
        ...skin,
        regions: mutate(skin.regions) as PanelRegion[],
      };
    });
  }
  const patchHotspot = (id: string, fn: (h: HomeHotspot) => void) =>
    patchHome((cfg) => {
      const h = cfg.hotspots?.find((x) => x.id === id);
      if (h) fn(h);
    });
  const patchRegion = (id: string, fn: (r: PanelRegion) => void) =>
    patchHome((cfg) => {
      const r = cfg.panels?.[canvasTab as "load" | "settings"]?.regions.find(
        (x) => x.id === id,
      );
      if (r) fn(r);
    });
  const selectEntry = (id: string) => setSelectedId(id);
  const addEntry = (rect: Rect) => {
    const id = uid(canvasTab === "home" ? "hs" : "reg");
    writeEntries((list) => {
      if (canvasTab === "home") {
        return [
          ...list,
          {
            id,
            type: "start" as const,
            label: `热区 ${list.length + 1}`,
            rect,
          } as HomeHotspot,
        ];
      }
      return [...list, { id, kind: "deco" as const, rect } as PanelRegion];
    });
    setSelectedId(id);
  };
  const removeEntry = (id: string) => {
    writeEntries((list) => list.filter((x) => x.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  // ---- 底图上传 / 更换（当前画布） ----
  async function handleFiles(files: FileList | File[] | undefined) {
    const file = files ? files[0] : undefined;
    if (!file || importing) return;
    if (imageIdOf(canvasTab)) {
      const go = window.confirm(
        "更换底图将保留现有框选区（归一化坐标对同构图不漂移）；若新图构图不同，请自行核对框选区位置。确定更换吗？",
      );
      if (!go) return;
    }
    setImporting(true);
    try {
      const { imported, failures } = await importMediaFiles([file]);
      if (!imported.length) {
        notify(failures[0]?.reason ?? "图片导入失败");
        return;
      }
      const item = imported[0];
      if (item.asset.type !== "image") {
        notify("请选择 PNG / JPG / WEBP / GIF 图片");
        return;
      }
      const stored = await putMedia(item.asset.id, item.file);
      // 素材入列与底图引用必须落在同一次 edit 里：edit 基于渲染闭包中的项目
      // 快照做深拷贝，同 tick 连续两次 edit 会相互覆盖（后写胜出），拆开
      // 必丢素材记录（底图文件在 IndexedDB 仍在，项目里却查无此素材）。
      edit((p) => {
        p.assets.push(item.asset);
        if (!p.home) return;
        if (canvasTab === "home") {
          p.home.imageAssetId = item.asset.id;
          return;
        }
        p.home.panels = p.home.panels ?? {};
        p.home.panels[canvasTab] = {
          imageAssetId: item.asset.id,
          regions: p.home.panels[canvasTab]?.regions ?? [],
        };
      });
      setSelectedId(null);
      notify(
        stored
          ? "底图已上传，可开始框选。"
          : "底图已上传（本地存储写入失败，刷新后需重新上传）。",
      );
    } finally {
      setImporting(false);
    }
  }

  /** 自然尺寸（宽高在图片头里，load 时即可靠）供画布坐标换算使用；
   *  像素数据在魔棒点击时从 IndexedDB 原始文件另行解码获取。 */
  function handleImageLoad() {
    const img = imgRef.current;
    if (!img) return;
    naturalRef.current = { w: img.naturalWidth, h: img.naturalHeight };
  }
  /** 指针事件 → 底图像素坐标（画布 CSS 尺寸 ↔ 自然尺寸线性换算）。 */
  function toPixel(e: { clientX: number; clientY: number }) {
    const box = stageRef.current?.getBoundingClientRect();
    const { w, h } = naturalRef.current;
    if (!box || !w || !h) return { x: 0, y: 0 };
    return {
      x: Math.round(((e.clientX - box.left) / box.width) * w),
      y: Math.round(((e.clientY - box.top) / box.height) * h),
    };
  }

  // ---- 画布工具交互 ----
  async function stagePointerDown(e: ReactPointerEvent) {
    if (tool === "wand") {
      // 魔棒数据源：直接读 IndexedDB 里的原始图片文件，经 createImageBitmap
      // 强制完整解码后取像素——完全绕开 DOM <img> 的加载 / 解码时序问题。
      const assetId = imageIdOf(canvasTab);
      if (!assetId) return;
      let bitmap: ImageBitmap;
      try {
        const blob = await getStoredMedia(assetId);
        if (!blob) {
          notify("底图文件丢失，请重新上传。");
          return;
        }
        bitmap = await createImageBitmap(blob);
      } catch {
        notify("底图读取失败，请重试。");
        return;
      }
      naturalRef.current = { w: bitmap.width, h: bitmap.height };
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const px = toPixel(e);
      const result = floodSelectRect(
        data.data,
        bitmap.width,
        bitmap.height,
        px.x,
        px.y,
        tolerance,
      );
      if (!result.ok) {
        notify(
          result.reason === "too-big"
            ? "选中区域过大——请提高容差或改用手动框选"
            : "区域过小",
        );
        return;
      }
      addEntry(result.rect);
      return;
    }
    if (tool === "rect") {
      rectStartRef.current = toPixel(e);
      setRectDraft({
        x: rectStartRef.current.x,
        y: rectStartRef.current.y,
        w: 0,
        h: 0,
      });
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  }

  function stagePointerMove(e: ReactPointerEvent) {
    if (tool === "rect" && rectStartRef.current) {
      const px = toPixel(e);
      const start = rectStartRef.current;
      setRectDraft({
        x: Math.min(start.x, px.x),
        y: Math.min(start.y, px.y),
        w: Math.abs(px.x - start.x),
        h: Math.abs(px.y - start.y),
      });
      return;
    }
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const box = stageRef.current?.getBoundingClientRect();
    if (!box) return;
    const dx = (e.clientX - drag.startX) / box.width;
    const dy = (e.clientY - drag.startY) / box.height;
    const o = drag.orig;
    if (drag.kind === "move") {
      writeEntries((list) =>
        list.map((x) =>
          x.id === selectedId
            ? {
                ...x,
                rect: {
                  x: clamp01(o.x + dx),
                  y: clamp01(o.y + dy),
                  w: o.w,
                  h: o.h,
                },
              }
            : x,
        ),
      );
    } else {
      writeEntries((list) =>
        list.map((x) =>
          x.id === selectedId
            ? { ...x, rect: resizeRect(o, drag.handle, dx, dy) }
            : x,
        ),
      );
    }
    e.preventDefault();
  }

  function stagePointerUp(e?: ReactPointerEvent) {
    if (tool === "rect" && rectDraft) {
      const { w, h } = naturalRef.current;
      if (rectDraft.w >= MIN_RECT_PX && rectDraft.h >= MIN_RECT_PX) {
        addEntry({
          x: rectDraft.x / w,
          y: rectDraft.y / h,
          w: rectDraft.w / w,
          h: rectDraft.h / h,
        });
      } else {
        notify("区域过小");
      }
      setRectDraft(null);
      rectStartRef.current = null;
      return;
    }
    dragRef.current = null;
    if (e && e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  }

  /** 条目上的按下：选择工具进入拖移 / 手柄缩放；删除工具直接删除（撤销可还原）。 */
  function entryPointerDown(
    e: ReactPointerEvent,
    entry: { id: string; rect: Rect },
    handle?: string,
  ) {
    if (tool === "delete") {
      removeEntry(entry.id);
      return;
    }
    if (tool !== "select") return;
    e.stopPropagation();
    setSelectedId(entry.id);
    dragRef.current = {
      kind: handle ? "resize" : "move",
      handle: handle ?? "",
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...entry.rect },
      pointerId: e.pointerId,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  return (
    <>
      {/* 三画布切换：首页热区 / 读档面板皮肤 / 设置面板皮肤（共用工具）。 */}
      <div className="home-canvas-tabs" data-testid="home-canvas-tab">
        {CANVAS_TABS.map((t) => (
          <button
            key={t.key}
            className={canvasTab === t.key ? "active" : ""}
            aria-label={t.label}
            data-tip={t.tip}
            onClick={() => {
              setCanvasTab(t.key);
              setSelectedId(null);
            }}
          >
            <t.Icon size={14} />
            {t.label}
          </button>
        ))}
      </div>
      {!imageUrl ? (
        <div
          className="home-map-drop"
          data-testid={canvasTab === "home" ? "home-image-drop" : "panel-image-drop"}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void handleFiles(e.dataTransfer.files);
          }}
        >
          <p>
            {canvasTab === "home"
              ? "把首页美术图拖到这里，或点击选择图片（PNG / JPG / WEBP / GIF）。"
              : `把「${CANVAS_TABS.find((t) => t.key === canvasTab)?.label}」设计图拖到这里，或点击选择图片。`}
          </p>
          <p className="muted">
            {canvasTab === "home"
              ? "上传后用「自动框选（魔棒）」点选画面元素圈定热区，再为每个热区指派行为类型。"
              : "上传后框选部件区（槽位 / 音量 / 开关 / 返回等）；未配置皮肤的面板将回落默认浮层。"}
          </p>
          <button
            className="primary"
            disabled={importing}
            onClick={() => fileRef.current?.click()}
          >
            {importing ? "导入中…" : "选择图片"}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={IMAGE_ACCEPT}
            hidden
            onChange={(e) => {
              void handleFiles(e.target.files ?? undefined);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <div className="home-map-workbench">
          <div className="home-map-toolbar" data-testid="home-map-toolbar">
            {TOOLS.map((t) => (
              <button
                key={t.key}
                className={tool === t.key ? "active" : ""}
                data-testid={`home-tool-${t.key}`}
                aria-label={t.label}
                data-tip={t.tip}
                onClick={() => setTool(t.key)}
              >
                <t.Icon size={15} />
              </button>
            ))}
            {tool === "wand" && (
              <label className="home-tolerance-line" data-tip="容差 · 颜色相近判定阈值，越高圈得越粗">
                <Contrast size={14} />
                <input
                  type="range"
                  data-testid="home-tolerance"
                  aria-label="容差"
                  min={0}
                  max={80}
                  value={tolerance}
                  onChange={(e) => setTolerance(Number(e.target.value))}
                />
                <span className="mono">{tolerance}</span>
              </label>
            )}
            <button
              className="text-btn"
              data-testid={canvasTab === "home" ? "home-image-change" : "panel-image-change"}
              aria-label="更换底图"
              data-tip="更换底图 · 保留现有框选区（同构图坐标不漂移）"
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus size={15} />
              更换底图
            </button>
            <input
              ref={fileRef}
              type="file"
              accept={IMAGE_ACCEPT}
              hidden
              onChange={(e) => {
                void handleFiles(e.target.files ?? undefined);
                e.target.value = "";
              }}
            />
          </div>
          <div
            ref={stageRef}
            className={`home-map-canvas tool-${tool}`}
            data-testid="home-map-canvas"
            onPointerDown={stagePointerDown}
            onPointerMove={stagePointerMove}
            onPointerUp={stagePointerUp}
            onPointerCancel={stagePointerUp}
          >
            <img
              ref={imgRef}
              className="home-map-image"
              src={imageUrl}
              alt={canvasTab === "home" ? "首页底图" : "面板设计图"}
              draggable={false}
              onLoad={handleImageLoad}
            />
            {entries.map((entry, i) => (
              <div
                key={entry.id}
                className={`home-hotspot-box${selectedId === entry.id ? " selected" : ""}`}
                style={{
                  left: `${entry.rect.x * 100}%`,
                  top: `${entry.rect.y * 100}%`,
                  width: `${entry.rect.w * 100}%`,
                  height: `${entry.rect.h * 100}%`,
                }}
                onPointerDown={(e) => entryPointerDown(e, entry)}
                onPointerMove={stagePointerMove}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  stagePointerUp(e);
                }}
                onPointerCancel={(e) => {
                  e.stopPropagation();
                  stagePointerUp(e);
                }}
              >
                <span className="home-hotspot-badge">
                  {i + 1} ·{" "}
                  {canvasTab === "home"
                    ? ((entry as HomeHotspot).label || "热区")
                    : REGION_KIND_LABEL[(entry as PanelRegion).kind]}
                </span>
                {tool === "select" &&
                  selectedId === entry.id &&
                  HANDLES.map((handle) => (
                    <i
                      key={handle}
                      className={`home-hotspot-handle handle-${handle}`}
                      data-testid={`hotspot-handle-${handle}`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        entryPointerDown(e, entry, handle);
                      }}
                    />
                  ))}
              </div>
            ))}
            {rectDraft && (
              <div
                className="home-map-rect-draft"
                style={{
                  left: `${(rectDraft.x / Math.max(1, naturalRef.current.w)) * 100}%`,
                  top: `${(rectDraft.y / Math.max(1, naturalRef.current.h)) * 100}%`,
                  width: `${(rectDraft.w / Math.max(1, naturalRef.current.w)) * 100}%`,
                  height: `${(rectDraft.h / Math.max(1, naturalRef.current.h)) * 100}%`,
                }}
              />
            )}
          </div>
          {/* 属性面板：首页热区（类型 / 标识 / 条件 / 动作）vs 面板部件（kind）。 */}
          {selected ? (
            canvasTab === "home" && (selected as HomeHotspot).type ? (
              <div className="home-hotspot-panel" data-testid="hotspot-panel">
                <div className="home-item-head">
                  <b>热区属性 · {(selected as HomeHotspot).label || "未命名"}</b>
                  <button className="text-btn" onClick={() => setSelectedId(null)}>
                    取消选择
                  </button>
                </div>
                <Field label="行为类型">
                  <select
                    aria-label="热区类型"
                    data-testid="hotspot-type"
                    value={(selected as HomeHotspot).type}
                    onChange={(e) =>
                      patchHotspot(selected.id, (h) => {
                        h.type = e.target.value as HomeHotspot["type"];
                      })
                    }
                  >
                    <option value="start">开始游戏</option>
                    <option value="continue">继续游戏</option>
                    <option value="load">读取存档</option>
                    <option value="settings">设置</option>
                    <option value="credits">制作名单</option>
                    <option value="gallery">结局图鉴</option>
                  </select>
                </Field>
                <Field label="热区标识（无障碍名，「显示文字」开启时渲染在热区内）">
                  <input
                    aria-label="热区标识"
                    value={(selected as HomeHotspot).label}
                    maxLength={20}
                    onChange={(e) =>
                      patchHotspot(selected.id, (h) => {
                        h.label = e.target.value;
                      })
                    }
                  />
                </Field>
                {/* 显示文字（缺省开）：设计图自带文字时可关闭，热区回归纯透明。 */}
                <label className="home-checkpoint-line">
                  <input
                    type="checkbox"
                    data-testid="hotspot-show-label"
                    checked={(selected as HomeHotspot).showLabel !== false}
                    onChange={(e) =>
                      patchHotspot(selected.id, (h) => {
                        // 关闭落 false（显式关），开启回归缺省（undefined = 开）。
                        h.showLabel = e.target.checked ? undefined : false;
                      })
                    }
                  />
                  显示文字
                </label>
                <ConditionEditor
                  title="可见"
                  condition={(selected as HomeHotspot).visible}
                  project={project}
                  onChange={(c) =>
                    patchHotspot(selected.id, (h) => {
                      h.visible = c;
                    })
                  }
                />
                <ConditionEditor
                  title="可用"
                  condition={(selected as HomeHotspot).enabled}
                  project={project}
                  onChange={(c) =>
                    patchHotspot(selected.id, (h) => {
                      h.enabled = c;
                    })
                  }
                />
                <ActionsEditor
                  actions={(selected as HomeHotspot).actions}
                  project={project}
                  testId={selected.id}
                  onChange={(actions) =>
                    patchHotspot(selected.id, (h) => {
                      h.actions = actions;
                    })
                  }
                />
              </div>
            ) : (
              <div className="home-hotspot-panel" data-testid="panel-region-panel">
                <div className="home-item-head">
                  <b>
                    部件区域 ·{" "}
                    {
                      REGION_KIND_LABEL[
                        (selected as PanelRegion).kind
                      ]
                    }
                  </b>
                  <button className="text-btn" onClick={() => setSelectedId(null)}>
                    取消选择
                  </button>
                </div>
                <Field label="部件类型">
                  <select
                    aria-label="部件类型"
                    data-testid="panel-region-kind"
                    value={(selected as PanelRegion).kind}
                    onChange={(e) =>
                      patchRegion(selected.id, (r) => {
                        r.kind = e.target.value as PanelRegion["kind"];
                      })
                    }
                  >
                    {(
                      Object.keys(REGION_KIND_LABEL) as Array<
                        PanelRegion["kind"]
                      >
                    ).map((kind) => (
                      <option key={kind} value={kind}>
                        {REGION_KIND_LABEL[kind]}
                      </option>
                    ))}
                  </select>
                </Field>
                <small className="muted">
                  面板区域不带条件与动作（v1 从简）：运行时按部件类型渲染动态内容。
                </small>
              </div>
            )
          ) : (
            <p className="muted home-map-hint">
              「选择 / 调整」工具下点选{" "}
              {canvasTab === "home" ? "热区" : "部件区"}可编辑属性；魔棒与手动框选会生成新条目。
            </p>
          )}
        </div>
      )}
    </>
  );
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** 8 手柄缩放：以原矩形为基准，按方向改 x/y/w/h，clamp 到 0-1 且不小于最小尺寸。 */
function resizeRect(
  o: Rect,
  handle: string,
  dx: number,
  dy: number,
): Rect {
  let { x, y, w, h } = o;
  const min = 0.02;
  if (handle.includes("w")) {
    const nx = clamp01(o.x + dx);
    w = Math.max(min, o.w + (o.x - nx));
    x = o.x + o.w - w;
  }
  if (handle.includes("e")) w = Math.max(min, Math.min(1 - x, o.w + dx));
  if (handle.includes("n")) {
    const ny = clamp01(o.y + dy);
    h = Math.max(min, o.h + (o.y - ny));
    y = o.y + o.h - h;
  }
  if (handle.includes("s")) h = Math.max(min, Math.min(1 - y, o.h + dy));
  return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}
