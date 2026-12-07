import { useEffect, useRef, useState } from "react";
import { enabled, type Run } from "./runtime";
import { mediaUrl } from "./mediaStore";
import type {
  ArtKey,
  HomeTrigger,
  PanelRegion,
  Project,
  Scene,
} from "./model";
import type { RunSave } from "./storage";
import type { TrackFlagKey, TrackView } from "./Timeline";
import SceneArt from "./SceneArt";

export type HomeStage =
  | "logo"
  | "warning"
  | "home"
  | "settings"
  | "credits"
  | "gallery"
  | "panel-load"
  | "panel-settings";

/**
 * 影游首页外壳的阶段内容（设计蓝本 §3，试玩侧）：首页本体 / logo 页 / 内容
 * 警告页 / 设置 / 制作名单。首页唯一形态是图像映射：底图 + 透明热区，热区
 * 可见 / 可用条件复用 runtime 的 enabled()（门控置灰原样生效）；底图走
 * mediaStore blob URL（无文件但素材带插画键时以 SceneArt 插画铺底），音乐
 * 音量随「主音量」会话设置，离开首页（进场景）随卸载即停。
 * 由 App 的 homeStage 分支挂在试玩布局的 play-main 里（调试面板同期可见）。
 */
export default function PlayerHome({
  project,
  stage,
  setStage,
  values,
  onMenuItem,
  onIntro,
  onLog,
  trackView,
  toggleTrack,
  introSeen,
  hasSaves,
  masterVolume,
  onMasterVolume,
  galleryEntries,
  unlocked,
  saves,
  onRestoreSlot,
}: {
  project: Project;
  stage: HomeStage;
  setStage: (s: HomeStage) => void;
  values: Run["values"];
  onMenuItem: (item: HomeTrigger) => void;
  /** logo / 警告页的继续：logo → 视配置进警告页；警告页继续 / 跳过 → 进游戏。 */
  onIntro: (kind: "logo" | "warning-continue" | "warning-skip") => void;
  /** 「首页:点击××」事件记录（App 侧写入首页事件流）。 */
  onLog: (detail: string) => void;
  trackView: TrackView;
  toggleTrack: (key: TrackFlagKey) => void;
  /** 此项目此前是否看过前导（「之后可点跳过」依据，localStorage 跨会话）。 */
  introSeen: boolean;
  /** 本项目是否存在任一存档（手动槽或检查点）：「继续游戏」无存档置灰。 */
  hasSaves: boolean;
  masterVolume: number;
  onMasterVolume: (v: number) => void;
  /** 结局图鉴数据：已登记结局（项目场景序）与本机达成 sceneId 集合（二期）。 */
  galleryEntries: Scene[];
  unlocked: Set<string>;
  /** 本项目全部存档（含 AUTO 检查点槽）：面板槽位部件的动态数据源（三期）。 */
  saves: RunSave[];
  /** 面板槽位点击恢复：走既有读档校验链，失败 toast 并留在面板。 */
  onRestoreSlot: (save: RunSave) => void;
}) {
  const home = project.home!;
  // 背景音乐音量随「主音量」会话设置（volume 是 DOM 属性，经 ref 同步）。
  const musicRef = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (musicRef.current) musicRef.current.volume = masterVolume / 100;
  }, [masterVolume]);
  // 面板（读档 / 设置）期间的 Esc：返回玩家首页。
  useEffect(() => {
    if (stage !== "panel-load" && stage !== "panel-settings") return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onLog("Esc 返回首页");
      setStage("home");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [stage, setStage, onLog]);

  // ---- logo 前导页：显示 logoText，点击任意处或 2s 后可继续 ----
  if (stage === "logo")
    return (
      <LogoStage
        text={home.logoText ?? ""}
        hasWarning={Boolean(home.warning)}
        onIntro={onIntro}
      />
    );

  // ---- 内容警告页：首次只有「继续」；看过前导（intro-seen 标记）后出现「跳过」
  // 直接进游戏。跨会话标记键：storycut.prototype.intro-seen.<projectId>。 ----
  if (stage === "warning")
    return (
      <div className="player-home stage-warning" data-testid="home-warning">
        <span className="eyebrow">CONTENT WARNING</span>
        <p className="home-warning-text">{home.warning}</p>
        <div className="home-warning-actions">
          <button
            className="primary"
            data-testid="home-warning-continue"
            onClick={() => {
              onLog("我已知晓，继续");
              onIntro("warning-continue");
            }}
          >
            我已知晓，继续
          </button>
          {introSeen && (
            <button
              className="subtle"
              data-testid="home-warning-skip"
              onClick={() => {
                onLog("跳过警告页");
                onIntro("warning-skip");
              }}
            >
              跳过
            </button>
          )}
        </div>
      </div>
    );

  // ---- 设置浮层：主音量滑杆 + 字幕开关（会话态）+ 无障碍占位行 ----
  if (stage === "settings")
    return (
      <div className="player-home stage-sub" data-testid="home-settings">
        <h2>设置</h2>
        <label className="home-setting-line">
          主音量
          <input
            type="range"
            aria-label="主音量"
            min={0}
            max={100}
            value={masterVolume}
            onChange={(e) => onMasterVolume(Number(e.target.value))}
          />
          <span className="mono">{masterVolume}%</span>
        </label>
        <label className="home-setting-line">
          <input
            type="checkbox"
            data-testid="home-setting-subtitles"
            checked={!trackView.hideSubtitles}
            onChange={() => toggleTrack("hideSubtitles")}
          />
          显示字幕
        </label>
        <p className="home-setting-placeholder">
          倒计时开关将在 D-009 落地后提供
        </p>
        <button
          className="primary"
          data-testid="home-settings-back"
          onClick={() => {
            onLog("关闭设置");
            setStage("home");
          }}
        >
          关闭
        </button>
      </div>
    );

  // ---- 制作名单浮层（静态页） ----
  if (stage === "credits")
    return (
      <div className="player-home stage-sub" data-testid="home-credits">
        <h2>制作名单</h2>
        <dl className="home-credits-list">
          <dt>作品</dt>
          <dd>{home.title ?? project.name}</dd>
          {home.author && (
            <>
              <dt>署名</dt>
              <dd>{home.author}</dd>
            </>
          )}
          <dt>制作</dt>
          <dd>使用 StoryCut 本地编排器制作</dd>
        </dl>
        <button
          className="primary"
          data-testid="home-credits-back"
          onClick={() => {
            onLog("关闭制作名单");
            setStage("home");
          }}
        >
          关闭
        </button>
      </div>
    );

  // ---- 可设计面板（三期）：读档 / 设置皮肤的部件化渲染 ----
  // skin 由 App 在热区点击时判定可用（图在 + 有区域）才会进入本阶段；
  // Esc 返回首页，槽位点击走既有读档校验（失败 toast 留在面板）。
  if (stage === "panel-load" || stage === "panel-settings") {
    const skin = home.panels?.[stage === "panel-load" ? "load" : "settings"];
    const skinUrl = skin?.imageAssetId
      ? mediaUrl(skin.imageAssetId)
      : undefined;
    const regions = skin?.regions ?? [];
    const renderRegion = (region: PanelRegion) => {
      const style = {
        left: `${region.rect.x * 100}%`,
        top: `${region.rect.y * 100}%`,
        width: `${region.rect.w * 100}%`,
        height: `${region.rect.h * 100}%`,
      };
      if (region.kind === "back")
        return (
          <button
            key={region.id}
            type="button"
            className="panel-region panel-region-btn"
            data-testid={`panel-region-${region.id}`}
            aria-label="返回首页"
            style={style}
            onClick={() => {
              console.log("BACK_CLICKED");
              onLog("返回首页");
              setStage("home");
            }}
          />
        );
      if (region.kind.startsWith("slot-")) {
        const slot =
          region.kind === "slot-auto" ? 3 : Number(region.kind.slice(5));
        const save = saves.find((s) => s.slot === slot);
        const sceneName = save
          ? (project.scenes.find((s) => s.id === save.run.sceneId)?.name ??
            "未知场景")
          : "";
        const label =
          region.kind === "slot-auto" ? "检查点" : `槽位 ${slot + 1}`;
        return (
          <button
            key={region.id}
            type="button"
            className={`panel-region panel-slot${save ? "" : " empty"}`}
            data-testid={`panel-region-${region.id}`}
            aria-label={save ? `${label}：${sceneName}` : `${label}：空`}
            style={style}
            disabled={!save}
            onClick={() => {
              if (!save) return;
              onLog(
                region.kind === "slot-auto"
                  ? "面板:读档 点击 检查点"
                  : `面板:读档 点击 槽 ${slot + 1}`,
              );
              onRestoreSlot(save);
            }}
          >
            {save ? (
              <>
                <b>{label}</b>
                <small>{new Date(save.savedAt).toLocaleString()}</small>
                <small>场景：{sceneName}</small>
              </>
            ) : region.kind === "slot-auto" ? (
              <small>暂无检查点</small>
            ) : (
              <small>— 空 —</small>
            )}
          </button>
        );
      }
      if (region.kind === "volume")
        return (
          <div
            key={region.id}
            className="panel-region panel-volume"
            data-testid={`panel-region-${region.id}`}
            style={style}
          >
            <input
              type="range"
              aria-label="主音量"
              min={0}
              max={100}
              value={masterVolume}
              onChange={(e) => onMasterVolume(Number(e.target.value))}
            />
          </div>
        );
      if (region.kind === "toggle-subtitles")
        return (
          <label
            key={region.id}
            className="panel-region panel-toggle"
            data-testid={`panel-region-${region.id}`}
            style={style}
          >
            <input
              type="checkbox"
              aria-label="显示字幕"
              checked={!trackView.hideSubtitles}
              onChange={() => toggleTrack("hideSubtitles")}
            />
          </label>
        );
      if (region.kind === "reserved")
        return (
          <div
            key={region.id}
            className="panel-region panel-reserved"
            data-testid={`panel-region-${region.id}`}
            style={style}
          >
            即将推出
          </div>
        );
      return (
        <div
          key={region.id}
          className="panel-region panel-deco"
          aria-hidden="true"
          style={style}
        />
      );
    };
    return (
      <div
        className="player-home stage-panel mode-map"
        data-testid={`home-panel-${stage === "panel-load" ? "load" : "settings"}`}
      >
        <div className="home-map-player">
          <div className="home-map-stage">
            {skinUrl && (
              <img
                className="home-map-image"
                src={skinUrl}
                alt={stage === "panel-load" ? "读档面板" : "设置面板"}
                draggable={false}
              />
            )}
            {regions.map((region) => renderRegion(region))}
          </div>
        </div>
      </div>
    );
  }

  // ---- 结局图鉴浮层（二期 §3.2③）：网格列出已登记结局，未达成显示 ??? + 提示 ----
  if (stage === "gallery") {
    const unlockedCount = galleryEntries.filter((s) =>
      unlocked.has(s.id),
    ).length;
    return (
      <div className="player-home stage-sub" data-testid="home-gallery">
        <h2>结局图鉴</h2>
        <p className="home-gallery-count" data-testid="home-gallery-count">
          已解锁 {unlockedCount} / {galleryEntries.length}
        </p>
        {galleryEntries.length ? (
          <div className="home-gallery-grid">
            {galleryEntries.map((s) => {
              const g =
                s.completion.type === "ending" ? s.completion.gallery : undefined;
              const hit = unlocked.has(s.id);
              return (
                <div
                  key={s.id}
                  className={`home-gallery-card${hit ? "" : " locked"}`}
                  data-testid={`gallery-card-${s.id}`}
                >
                  {hit ? (
                    <>
                      <strong>{g?.title || s.name}</strong>
                      {g?.desc && <p>{g.desc}</p>}
                    </>
                  ) : (
                    <>
                      <strong>???</strong>
                      <p>{g?.hint || "尚未到达"}</p>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="home-gallery-empty">本项目还没有登记任何结局。</p>
        )}
        <button
          className="primary"
          data-testid="home-gallery-back"
          onClick={() => {
            onLog("关闭结局图鉴");
            setStage("home");
          }}
        >
          关闭
        </button>
      </div>
    );
  }

  // ---- 首页本体（图像映射，唯一形态）：底图 + 透明热区 + 标题区 + 背景音乐 ----
  // 坐标换算基准 = contain 后的图像实际显示区（内层容器随图收缩包裹，热区
  // 百分比直接落在显示区内，两侧黑边不算）；点击分派与原菜单项同一链路
  // （actions 先执行 → 类型行为分流在 App.runHomeMenuItem）。
  const hotspots = (home.hotspots ?? []).filter((h) =>
    enabled(h.visible ?? null, values),
  );
  // 底图回退链：image 素材的真实文件 → <img> 铺底；素材无真实文件但带插画键
  // （内置演示即此用法）→ SceneArt 插画铺底；两者皆无 → 丢失提示兜底。
  const imageAsset = home.imageAssetId
    ? project.assets.find((a) => a.id === home.imageAssetId)
    : undefined;
  const imageFileUrl =
    imageAsset && imageAsset.type === "image"
      ? mediaUrl(imageAsset.id)
      : undefined;
  const imageFallbackArt: ArtKey | undefined =
    imageFileUrl || !imageAsset?.art ? undefined : imageAsset.art;
  const hasBackground = Boolean(imageFileUrl || imageFallbackArt);
  // 旧菜单模式项目迁移后 hotspots 为空：标题区 + 底图 + 引导提示（不白屏）。
  const noHotspots = (home.hotspots ?? []).length === 0;
  const musicUrl = home.musicAssetId ? mediaUrl(home.musicAssetId) : undefined;
  const emptyHint = (
    <div className="home-map-empty" data-testid="home-map-empty">
      <p>尚未定义交互热区，请在编辑器中框选。</p>
      <p className="muted">回编辑器「首页」工作区上传底图并用魔棒 / 手动框选圈定热区。</p>
    </div>
  );
  return (
    <div className="player-home stage-home mode-map" data-testid="home-screen">
      <header className="home-title-area">
        <h1>{home.title ?? project.name}</h1>
        {home.subtitle && <p className="home-subtitle">{home.subtitle}</p>}
        {home.author && <p className="home-author">© {home.author}</p>}
      </header>
      {musicUrl && (
        <audio
          key={musicUrl}
          ref={musicRef}
          data-testid="home-music"
          src={musicUrl}
          loop
          autoPlay
        />
      )}
      <div className="home-map-player">
        {hasBackground ? (
          <div className="home-map-stage">
            {imageFileUrl && (
              <img
                className="home-map-image"
                src={imageFileUrl}
                alt={home.title ?? project.name}
                draggable={false}
              />
            )}
            {!imageFileUrl && imageFallbackArt && (
              <div
                className="home-map-art"
                data-testid="home-map-art"
                aria-hidden="true"
              >
                <SceneArt art={imageFallbackArt} />
              </div>
            )}
            {hotspots.map((hot) => {
              // continue 是数据可用性（无存档置灰），其余热区只看门控条件。
              const noSave = hot.type === "continue" && !hasSaves;
              const usable = !noSave && enabled(hot.enabled ?? null, values);
              return (
                <button
                  key={hot.id}
                  type="button"
                  className={`home-hotspot${usable ? "" : " disabled"}`}
                  data-testid={`home-hotspot-${hot.id}`}
                  aria-label={hot.label}
                  title={
                    noSave
                      ? `${hot.label}（暂无存档）`
                      : usable
                        ? hot.label
                        : `${hot.label}（条件未满足）`
                  }
                  style={{
                    left: `${hot.rect.x * 100}%`,
                    top: `${hot.rect.y * 100}%`,
                    width: `${hot.rect.w * 100}%`,
                    height: `${hot.rect.h * 100}%`,
                  }}
                  disabled={!usable}
                  onClick={() => {
                    onLog(hot.label);
                    // 热区行为与原菜单项同管线：actions → 类型行为。
                    onMenuItem({
                      id: hot.id,
                      type: hot.type,
                      text: hot.label,
                      actions: hot.actions,
                    });
                  }}
                >
                  {hot.showLabel !== false && (
                    <span className="home-hotspot-label">{hot.label}</span>
                  )}
                </button>
              );
            })}
            {noHotspots && emptyHint}
          </div>
        ) : noHotspots ? (
          emptyHint
        ) : (
          <div className="home-map-missing" data-testid="home-map-missing">
            <p>首页底图不可用：素材文件丢失或未导入。</p>
            <p className="muted">
              回编辑器「首页」工作区重新上传底图后即可恢复。
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** logo 页：显示 logoText；2 秒防误触后可点击继续（按配置进警告页或开始游戏）。 */
function LogoStage({
  text,
  hasWarning,
  onIntro,
}: {
  text: string;
  hasWarning: boolean;
  onIntro: (kind: "logo") => void;
}) {
  // 「点击或 2s 后可继续」：2 秒内按钮禁用（防连点误触），之后可点击继续。
  const [past2s, setPast2s] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setPast2s(true), 2000);
    return () => clearTimeout(timer);
  }, []);
  const go = () => onIntro("logo");
  return (
    <div className="player-home stage-logo" data-testid="home-logo">
      <div className="home-logo-page">
        <span className="eyebrow">PRESENTS</span>
        <h1>{text}</h1>
      </div>
      <button
        className="primary"
        data-testid="home-logo-continue"
        disabled={!past2s}
        onClick={go}
      >
        点击继续
      </button>
      {hasWarning && <small className="home-logo-hint">接下来是内容警告</small>}
    </div>
  );
}
