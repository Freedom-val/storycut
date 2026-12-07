import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { audioEnvelope } from "./clipOps";
import { clipAt, clipVisual, duration, type Project, type Scene } from "./model";
import type { CarriedAudio } from "./runtime";
import {
  ensureMediaUrl,
  mediaUrl,
  mediaVersion,
  subscribeMedia,
} from "./mediaStore";
import SceneArt from "./SceneArt";

/** 时钟与真实媒体的容许偏差（秒）：超过才纠正，避免每帧重置造成抖动。 */
const DRIFT_TOLERANCE_S = 0.25;

/**
 * 画面：当前时刻覆盖的视频片段若来自本地导入且文件可用，就用真实 <video> 播放，
 * 并与场景时钟同步（定位、播放 / 暂停）；文件不可用时回落到内置插画或导入时截取
 * 的静态帧。画面右上角的标签如实标注当前是真实播放还是模拟 / 静态帧。
 *
 * 声音：当前时刻命中的**各条音频泳道并行发声**——每条命中片段各出一个真实
 * <audio>，按片段音量播放并与场景时钟同步。片段级「停用」跳过发声（元素仍在、
 * 只是静音），轨级「静音」作用于全部泳道（优先于片段级停用）。
 */
export default function ClipScreen({
  project,
  scene,
  timeMs,
  playing,
  variant = "preview",
  muteAudio = false,
  carried = [],
}: {
  project: Project;
  scene: Scene | undefined;
  timeMs: number;
  playing: boolean;
  variant?: "preview" | "play";
  /** 音频轨静音（轨级视图态）：为 true 时该轨全部音频不发声（优先于片段级停用）。 */
  muteAudio?: boolean;
  /** 从上一个场景带过来、还没播完的延续音频。 */
  carried?: CarriedAudio[];
}) {
  useSyncExternalStore(subscribeMedia, mediaVersion);
  const hit = scene ? clipAt(project, scene, timeMs) : undefined;
  const asset = hit?.asset;
  const trackId = asset?.source ? asset.id : undefined;
  const url = trackId ? mediaUrl(trackId) : undefined;
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  /** 片段内的源时间：从素材的入点开始算。 */
  const wantedMs = hit ? hit.clip.inMs + Math.max(0, timeMs - hit.startMs) : 0;

  // 当前时刻覆盖的音频片段（含停用片段）：多泳道并行——每条命中的泳道各出一个
  // 真实 <audio> 同时发声（各按片段音量）。停用只影响发声，元素仍在、只是静音，
  // 便于用户与测试直接观察到「该片段不发声」；轨级静音优先于片段级停用。
  const audioHits = scene
    ? scene.audios.filter(
        (a) =>
          timeMs >= a.startMs &&
          timeMs < a.startMs + Math.max(0, a.outMs - a.inMs),
      )
    : [];
  const audioEls = useRef(new Map<string, HTMLAudioElement>());
  // 只有带本地文件（source）的素材才有真实 <audio>；演示素材仅模拟时钟。
  const sceneTracks = audioHits.flatMap((hit) => {
    const asset = project.assets.find((a) => a.id === hit.assetId);
    if (!asset?.source) return [];
    const length = Math.max(0, hit.outMs - hit.inMs);
    const local = Math.max(0, timeMs - hit.startMs);
    return [
      {
        key: hit.id,
        clipId: hit.id,
        asset,
        testId: "clip-audio",
        sourceMs: hit.inMs + local,
        muted: muteAudio || Boolean(hit.disabled),
        volume: audioEnvelope(hit.volume, hit.fadeInMs, hit.fadeOutMs, local, length),
      },
    ];
  });
  const carryTracks = carried.flatMap((item) => {
    const asset = project.assets.find((a) => a.id === item.assetId);
    if (!asset?.source) return [];
    const sourceMs = item.offsetMs + Math.max(0, timeMs);
    if (sourceMs >= item.outMs) return [];
    const length = Math.max(1, item.spanMs ?? item.outMs - item.offsetMs);
    const local = (item.localMs ?? 0) + Math.max(0, timeMs);
    return [
      {
        key: `carry-${item.id}`,
        clipId: item.id,
        asset,
        testId: "clip-audio-carry",
        sourceMs,
        muted: muteAudio,
        volume: audioEnvelope(
          item.volume,
          item.fadeInMs,
          item.fadeOutMs,
          local,
          length,
        ),
      },
    ];
  });
  const audioTracks = [...sceneTracks, ...carryTracks];

  useEffect(() => {
    if (trackId) void ensureMediaUrl(trackId);
  }, [trackId]);

  // 视频元素静音的最终判定（AND 叠加）：片段级「分离音频」静音、本地降级静音
  // （自动播放被拒时的兜底）与轨级音频静音任一为真即无声；画面照常播放。
  const videoMuted = muted || muteAudio || Boolean(hit?.clip.muted);
  useEffect(() => {
    const video = videoRef.current;
    // React 对 muted 属性的更新不可靠，这里显式同步 DOM property。
    if (video) video.muted = videoMuted;
  }, [videoMuted, url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    const wanted = wantedMs / 1000;
    if (Math.abs(video.currentTime - wanted) > DRIFT_TOLERANCE_S)
      video.currentTime = wanted;
  }, [url, wantedMs]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;
    if (!playing) {
      video.pause();
      return;
    }
    // 自动播放被拒（没有用户手势或带声音）时降级为静音重试，画面仍然能播。
    void video.play().catch(() => setMuted(true));
  }, [url, playing, muted]);

  const audioTrackKey = audioTracks.map((track) => track.key).join("|");
  useEffect(() => {
    for (const { asset } of audioTracks) void ensureMediaUrl(asset.id);
    // 依赖命中集合本身：命中变化时为新素材补拉媒体 URL。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioTrackKey]);

  // 命中的音频与画面同步：定位、播放 / 暂停、音量；静音（轨级、片段停用或未
  // 命中）时暂停不发声。每条泳道各自独立同步，互不干扰。
  useEffect(() => {
    for (const track of audioTracks) {
      const el = audioEls.current.get(track.key);
      if (!el) continue;
      const wanted = track.sourceMs / 1000;
      if (Math.abs(el.currentTime - wanted) > DRIFT_TOLERANCE_S)
        el.currentTime = wanted;
      el.volume = track.volume;
      el.muted = track.muted;
      if (!playing || track.muted) {
        el.pause();
        continue;
      }
      void el.play().catch(() => {});
    }
  });

  // 自由摆放模型：场景存在但当前时刻没有任何片段覆盖 = 空隙，渲染黑场占位，
  // 时钟继续走；片段覆盖区间内的一切行为不变。
  const inGap = !!scene && !hit && timeMs < duration(scene);
  const what = asset?.art ? "演示素材" : "本地导入素材";
  const how = url ? "真实播放" : asset?.source ? "静态帧" : "模拟媒体时钟";
  const label = inGap
    ? "空隙 / 无画面"
    : variant === "play"
      ? `${what} / ${how}`
      : asset?.art
        ? what
        : `${what} · ${how}`;
  const pictureOpacity = hit
    ? audioEnvelope(
        1,
        hit.clip.fadeInMs,
        hit.clip.fadeOutMs,
        Math.max(0, timeMs - hit.startMs),
        Math.max(1, hit.clip.outMs - hit.clip.inMs),
      )
    : 1;

  return (
    <>
      {inGap ? (
        <div className="gap-screen" role="img" aria-label="无画面">
          <span>无画面</span>
        </div>
      ) : url && asset?.type === "image" ? (
        <img
          className="scene-art clip-video"
          src={url}
          alt={asset.name}
          data-testid="clip-still"
          style={{ opacity: pictureOpacity }}
        />
      ) : url ? (
        <video
          ref={videoRef}
          className="scene-art clip-video"
          src={url}
          muted={videoMuted}
          playsInline
          preload="auto"
          aria-label={`本地导入素材 ${asset?.name ?? ""}`}
          style={{ opacity: pictureOpacity }}
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = wantedMs / 1000;
          }}
        />
      ) : (
        <SceneArt
          {...clipVisual(project, scene, timeMs)}
          style={{ opacity: pictureOpacity }}
        />
      )}
      {audioTracks.map((track) => {
        const url = mediaUrl(track.asset.id);
        return (
          <audio
            key={track.key}
            ref={(el) => {
              // 命中集合变化时同步 ref 表（卸载的元素从表里移除）。
              if (el) audioEls.current.set(track.key, el);
              else audioEls.current.delete(track.key);
            }}
            data-testid={track.testId}
            data-muted={track.muted ? "true" : "false"}
            data-clip-id={track.clipId}
            data-gain={track.volume.toFixed(3)}
            src={url}
            muted={track.muted}
            preload="auto"
            aria-label={`本地导入音频 ${track.asset.name ?? ""}`}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = track.sourceMs / 1000;
            }}
          />
        );
      })}
      {variant === "play" ? (
        <div className="screen-label">{label}</div>
      ) : (
        <span className="screen-label">{label}</span>
      )}
    </>
  );
}
