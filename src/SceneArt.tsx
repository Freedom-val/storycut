import { useId, type CSSProperties } from "react";
import { Clapperboard } from "lucide-react";
import type { ArtKey } from "./model";

/** 各艺术键的展示名；aria-label 统一追加「统一演示场景插画」后缀。 */
const ART_LABELS: Record<ArtKey, string> = {
  fog: "雾夜公路",
  desk: "无人前台",
  sign: "住客须知木牌",
  hall: "壁炉厅堂",
  stairs: "三楼半楼梯",
  fourth: "不存在的四楼",
  room: "三零三房",
  night: "深夜房门",
  dawnlobby: "黎明大厅",
  bus: "清晨班车",
  dawn: "晨光",
  black: "查房",
  audio: "音频",
};

/** 简笔几何插画的公共色板：低饱和青灰 + 暖黄点缀。 */
const INK = "#0b1520";
const WALL = "#1e323d";
const WALL_DIM = "#141f2a";
const LINE = "#41525c";
const WARM = "#f0bd7c";
const WARM_SOFT = "#e8c690";
const PAPER = "#e9dfc8";

export default function SceneArt({
  art = "fog",
  thumb = "",
  className = "",
  style,
}: {
  art?: ArtKey | "media";
  /** 本地导入视频的缩略图 dataURL；有值时优先使用。 */
  thumb?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const id = useId().replaceAll(":", "");
  if (thumb)
    return (
      <img
        className={`scene-art ${className}`}
        src={thumb}
        alt="本地导入素材缩略图"
        style={style}
      />
    );
  if (art === "media")
    return (
      <div className={`media-art ${className}`} role="img" aria-label="本地导入素材占位图" style={style}>
        <Clapperboard size={17} />
        <span>本地素材</span>
      </div>
    );
  if (art === "audio")
    return (
      <div className={`audio-art ${className}`} style={style}>
        <span>♫</span>
        <div className="wave-bars">
          {Array.from({ length: 30 }, (_, i) => (
            <i key={i} style={{ height: `${18 + ((i * 23) % 55)}%` }} />
          ))}
        </div>
      </div>
    );
  const label = `${ART_LABELS[art]}，统一演示场景插画`;
  const common = {
    className: `scene-art ${className}`,
    viewBox: "0 0 960 540",
    preserveAspectRatio: "xMidYMid slice" as const,
    role: "img" as const,
    "aria-label": label,
    style,
  };
  /* 画面中央的暖色光晕：几乎每幅都用到的氛围件。 */
  const glow = (cx: number, cy: number, rx: number, ry: number, o = 0.5) => (
    <radialGradient id={`${id}g${cx}${cy}`} key={`${cx}${cy}`}>
      <stop stopColor={WARM} stopOpacity={o} />
      <stop offset="1" stopColor={WARM} stopOpacity="0" />
    </radialGradient>
  );
  const vignette = (
    <radialGradient id={`${id}vig`}>
      <stop offset=".4" stopColor="#030713" stopOpacity="0" />
      <stop offset="1" stopColor="#030713" stopOpacity=".85" />
    </radialGradient>
  );

  if (art === "fog")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}sky`} x2="0" y2="1">
            <stop stopColor="#0a1220" />
            <stop offset="1" stopColor="#1a2836" />
          </linearGradient>
          {glow(700, 250, 200, 160, 0.55)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}sky)`} />
        {/* 层叠雾带。 */}
        {[110, 190, 280, 380].map((y, i) => (
          <rect
            key={y}
            x="-40"
            y={y}
            width="1040"
            height={34 - i * 4}
            rx={17 - i * 2}
            fill="#233545"
            opacity={0.35 - i * 0.06}
          />
        ))}
        {/* 远处的一盏灯。 */}
        <ellipse cx="700" cy="250" rx="200" ry="160" fill={`url(#${id}g700250)`} />
        <rect x="694" y="212" width="12" height="150" fill="#242e38" />
        <rect x="684" y="196" width="32" height="12" rx="3" fill={WARM_SOFT} />
        <path d="M694 212L672 226 672 238 694 228Z" fill="#2a3540" />
        {/* 公路透视线与站牌。 */}
        <path d="M0 540L330 430 630 430 960 540Z" fill="#16222d" />
        <path d="M330 430L300 540M630 430L660 540" stroke={LINE} strokeWidth="4" opacity=".5" />
        <path d="M470 470L475 440 485 440 490 470" stroke={WARM} strokeWidth="6" opacity=".35" />
        <g transform="translate(180 330)">
          <rect x="-8" y="0" width="8" height="120" fill="#242e38" />
          <rect x="-46" y="-34" width="92" height="40" rx="4" fill={WALL_DIM} stroke={LINE} strokeWidth="3" />
          <text x="0" y="-8" textAnchor="middle" fill="#c9d4de" fontSize="17" letterSpacing="4">
            示例
          </text>
        </g>
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "desk")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor={INK} />
            <stop offset=".55" stopColor={WALL} />
            <stop offset="1" stopColor={WALL_DIM} />
          </linearGradient>
          {glow(480, 400, 260, 120, 0.35)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        <path d="M0 0L240 70 720 70 960 0Z" fill="#0c1420" />
        {/* 走廊深处的门。 */}
        <rect x="416" y="130" width="128" height="240" fill="#0a1018" stroke={LINE} strokeWidth="5" />
        <circle cx="530" cy="258" r="3" fill="#b8ad91" />
        <text x="480" y="120" textAnchor="middle" fill="#c9bda8" fontSize="15" letterSpacing="6">
          303
        </text>
        {/* 前台柜台。 */}
        <rect y="370" width="960" height="170" fill="#131c26" />
        <rect y="362" width="960" height="14" rx="4" fill="#26333f" />
        {/* 服务铃与柜台下的房卡。 */}
        <ellipse cx="700" cy="400" rx="90" ry="46" fill={`url(#${id}g480400)`} opacity=".5" />
        <path d="M676 396a24 24 0 0 1 48 0Z" fill={WARM_SOFT} />
        <rect x="668" y="396" width="64" height="8" rx="4" fill="#8a6a48" />
        <g transform="translate(300 428) rotate(-8)">
          <rect width="86" height="54" rx="6" fill={PAPER} opacity=".92" />
          <rect x="12" y="16" width="44" height="6" rx="3" fill="#8d8271" />
          <rect x="12" y="30" width="62" height="5" rx="2.5" fill="#b3a892" />
          <text x="60" y="14" textAnchor="middle" fill="#6e6353" fontSize="13">
            303
          </text>
        </g>
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "sign")
    return (
      <svg {...common}>
        <defs>{vignette}</defs>
        <rect width="960" height="540" fill={WALL_DIM} />
        <rect width="960" height="540" fill={`url(#${id}w)`} opacity=".4" />
        {/* 木牌。 */}
        <rect x="210" y="86" width="540" height="368" rx="10" fill="#3a3226" stroke="#57503f" strokeWidth="6" />
        <rect x="232" y="108" width="496" height="324" rx="6" fill="#4a4030" />
        <text x="480" y="168" textAnchor="middle" fill={PAPER} fontSize="30" letterSpacing="10">
          住 客 须 知
        </text>
        <path d="M300 190H660" stroke="#6b5f47" strokeWidth="2" />
        {/* 三行规则。 */}
        {[
          "一、雾散之前，请勿离开旅馆。",
          "二、夜间若有查房敲门，请勿应答；",
          "　　本旅馆没有查房。",
          "三、本旅馆只有三层。楼梯若多出",
          "　　一层，请当作没看见。",
        ].map((t, i) => (
          <text key={i} x="286" y={244 + i * 42} fill={i === 0 ? PAPER : "#d8cdb4"} fontSize="23" opacity={1 - i * 0.08}>
            {t}
          </text>
        ))}
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "hall")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor={INK} />
            <stop offset=".5" stopColor="#243540" />
            <stop offset="1" stopColor={WALL_DIM} />
          </linearGradient>
          {glow(480, 380, 300, 200, 0.5)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        <path d="M0 0L210 64 750 64 960 0Z" fill="#0c1420" />
        {/* 壁炉：砖拱与旺火。 */}
        <rect x="360" y="150" width="240" height="240" fill="#0d141d" stroke="#4a5a64" strokeWidth="6" />
        <path d="M400 390V250a80 80 0 0 1 160 0v140Z" fill="#080d14" />
        <ellipse cx="480" cy="380" rx="180" ry="150" fill={`url(#${id}g480380)`} />
        <path d="M445 385q20-36 35-14t38-26q10 30-16 44 26 4 20 24l-104 0q-16-16 27-28Z" fill={WARM} opacity=".9" />
        <path d="M466 392q10-20 20-6t18-12q4 16-12 22Z" fill={WARM_SOFT} />
        {/* 水壶（炉上）与藤椅。 */}
        <rect x="452" y="392" width="56" height="10" rx="3" fill="#3a3128" />
        <path d="M462 392l8-26h20l8 26Z" fill="#8a6a48" />
        <path d="M498 372q16 2 14 16" stroke="#8a6a48" strokeWidth="5" fill="none" />
        <g transform="translate(120 320)">
          <rect x="0" y="40" width="120" height="14" rx="4" fill="#2a333d" />
          <rect x="8" y="54" width="10" height="90" fill="#202933" />
          <rect x="102" y="54" width="10" height="90" fill="#1c2530" />
          <rect x="104" y="-30" width="10" height="86" fill="#182230" />
          <path d="M104 -30q-70 8-64 74" stroke="#182230" strokeWidth="10" fill="none" />
        </g>
        <path d="M0 440L210 380 750 380 960 440 960 540 0 540Z" fill="#101823" />
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "stairs")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor={INK} />
            <stop offset=".5" stopColor="#22323d" />
            <stop offset="1" stopColor={WALL_DIM} />
          </linearGradient>
          {glow(620, 170, 190, 130, 0.4)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        {/* 向上的主楼梯。 */}
        {[0, 1, 2, 3, 4].map((i) => (
          <path
            key={i}
            d={`M${120 + i * 60} ${470 - i * 46}h150v-38h-${150}Z`}
            fill={i % 2 ? "#1c2b36" : "#22333f"}
            stroke="#31424d"
            strokeWidth="2"
            opacity={1 - i * 0.12}
          />
        ))}
        {/* 扶手。 */}
        <path d="M150 420L760 216" stroke="#3d4a55" strokeWidth="9" />
        <path d="M180 470V420M420 392V342M660 314V264" stroke="#2c3944" strokeWidth="8" />
        {/* 转角处多出的一段台阶 + 暖灯。 */}
        <ellipse cx="620" cy="170" rx="190" ry="130" fill={`url(#${id}g620170)`} />
        {[0, 1].map((i) => (
          <path
            key={i}
            d={`M700 ${150 + i * 42}h140v-34h-${140}Z`}
            fill="#1c2b36"
            stroke="#31424d"
            strokeWidth="2"
            opacity={0.75 - i * 0.2}
          />
        ))}
        <ellipse cx="770" cy="96" rx="34" ry="12" fill={WARM_SOFT} />
        <path d="M770 108V64" stroke="#2a3540" strokeWidth="6" />
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "fourth")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor={INK} />
            <stop offset=".55" stopColor="#25333d" />
            <stop offset="1" stopColor={WALL_DIM} />
          </linearGradient>
          <linearGradient id={`${id}crack`} x2="0" y2="1">
            <stop stopColor={WARM} />
            <stop offset="1" stopColor="#c98d5b" stopOpacity=".2" />
          </linearGradient>
          {glow(480, 300, 240, 200, 0.3)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        {/* 走廊地面线。 */}
        <path d="M0 470L960 470" stroke="#31424d" strokeWidth="3" opacity=".5" />
        {/* 唯一的门，门缝透出暖光。 */}
        <rect x="340" y="110" width="280" height="360" fill="#0a1018" stroke="#5c6668" strokeWidth="7" />
        <rect x="358" y="128" width="244" height="342" fill="#101a24" />
        <rect x="596" y="300" width="8" height="160" fill={`url(#${id}crack)`} />
        <ellipse cx="480" cy="300" rx="240" ry="200" fill={`url(#${id}g480300)`} opacity=".55" />
        {/* 钉满的字条（最新的一张墨迹很新）。 */}
        {[
          { x: 372, y: 148, r: -6, fresh: false },
          { x: 452, y: 138, r: 4, fresh: false },
          { x: 528, y: 150, r: -3, fresh: false },
          { x: 396, y: 214, r: 5, fresh: false },
          { x: 492, y: 222, r: -5, fresh: false },
          { x: 566, y: 210, r: 6, fresh: false },
          { x: 376, y: 292, r: 3, fresh: false },
          { x: 470, y: 306, r: -4, fresh: true },
        ].map((n, i) => (
          <g key={i} transform={`translate(${n.x} ${n.y}) rotate(${n.r})`}>
            <rect width="76" height="52" rx="3" fill={n.fresh ? PAPER : "#cfc4aa"} opacity={n.fresh ? 0.96 : 0.72} />
            <rect x="10" y="10" width="56" height="4" rx="2" fill="#8d8271" />
            <rect x="10" y="20" width="44" height="4" rx="2" fill="#a99e88" />
            <rect x="10" y="30" width="52" height="4" rx="2" fill="#a99e88" />
            <circle cx={n.fresh ? 64 : 38} cy="6" r="3" fill="#b3453f" opacity=".85" />
          </g>
        ))}
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "room")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor="#121a26" />
            <stop offset=".55" stopColor="#26313f" />
            <stop offset="1" stopColor="#101722" />
          </linearGradient>
          {glow(560, 250, 220, 180, 0.28)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        <path d="M0 0L190 58 770 58 960 0Z" fill="#0c1420" />
        {/* 床：铺得整齐。 */}
        <path d="M0 430L240 380 960 430 960 540 0 540Z" fill="#131d29" />
        <rect x="60" y="330" width="330" height="70" rx="8" fill="#1c2937" stroke="#33424e" strokeWidth="3" />
        <rect x="60" y="306" width="96" height="34" rx="8" fill="#dfe4e8" opacity=".8" />
        <path d="M156 330h234" stroke="#33424e" strokeWidth="3" />
        {/* 半瓶水。 */}
        <g transform="translate(470 306)">
          <rect x="0" y="14" width="26" height="52" rx="8" fill="#9fb6c4" opacity=".8" />
          <rect x="4" y="34" width="18" height="30" rx="6" fill="#7ea0b4" opacity=".85" />
          <rect x="8" y="0" width="10" height="16" rx="3" fill="#5f7d8e" />
        </g>
        {/* 书桌 + 抽屉里的日记一角。 */}
        <rect x="580" y="300" width="300" height="16" rx="3" fill="#2a333d" />
        <rect x="600" y="316" width="14" height="120" fill="#202933" />
        <rect x="846" y="316" width="14" height="120" fill="#1c2530" />
        <rect x="640" y="322" width="180" height="26" fill="#141d27" stroke="#31404c" strokeWidth="2" />
        <rect x="716" y="332" width="28" height="6" rx="3" fill="#3d4a55" />
        <g transform="translate(600 274) rotate(-7)">
          <rect width="64" height="44" rx="3" fill="#5b4a3a" />
          <text x="32" y="30" textAnchor="middle" fill={PAPER} fontSize="16" opacity=".85">
            日记
          </text>
        </g>
        {/* 床头钉着的字条。 */}
        <g transform="translate(392 196) rotate(4)">
          <rect width="96" height="64" rx="3" fill={PAPER} opacity=".94" />
          <text x="48" y="26" textAnchor="middle" fill="#6e6353" fontSize="13">
            敲三下的，
          </text>
          <text x="48" y="46" textAnchor="middle" fill="#6e6353" fontSize="13">
            是自己人
          </text>
        </g>
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "night")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor="#080d15" />
            <stop offset=".5" stopColor="#101a26" />
            <stop offset="1" stopColor="#070b12" />
          </linearGradient>
          <linearGradient id={`${id}gap`} x2="0" y2="1">
            <stop stopColor={WARM} stopOpacity=".8" />
            <stop offset="1" stopColor={WARM} stopOpacity="0" />
          </linearGradient>
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        {/* 深夜房门。 */}
        <rect x="300" y="80" width="360" height="420" fill="#0a1018" stroke="#48545e" strokeWidth="7" />
        <rect x="322" y="102" width="316" height="376" fill="#0e1721" />
        <rect x="322" y="102" width="316" height="376" fill="none" stroke="#233240" strokeWidth="2" opacity=".6" />
        {/* 猫眼。 */}
        <circle cx="480" cy="200" r="17" fill="#05080d" stroke="#5c6668" strokeWidth="5" />
        <circle cx="480" cy="200" r="7" fill={WARM} opacity=".35" />
        {/* 门把。 */}
        <rect x="586" y="296" width="34" height="12" rx="6" fill="#7d7461" />
        {/* 门缝下的黑与一线光。 */}
        <rect x="300" y="492" width="360" height="8" fill="#030609" />
        <rect x="440" y="486" width="80" height="6" fill={`url(#${id}gap)`} />
        <path d="M440 492l30 48h-70Z" fill={WARM} opacity=".06" />
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "dawnlobby")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}w`} x1="0" x2="1">
            <stop stopColor="#101a28" />
            <stop offset=".5" stopColor="#2b3a46" />
            <stop offset="1" stopColor="#0e1620" />
          </linearGradient>
          <linearGradient id={`${id}morn`} x2="0" y2="1">
            <stop stopColor="#f2d9a8" stopOpacity=".5" />
            <stop offset="1" stopColor="#f2d9a8" stopOpacity="0" />
          </linearGradient>
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}w)`} />
        {/* 高窗：黎明的光。 */}
        <rect x="120" y="70" width="180" height="250" fill="#0d1522" stroke="#3d4a55" strokeWidth="5" />
        <rect x="132" y="82" width="156" height="226" fill={`url(#${id}morn)`} />
        <path d="M210 82V308M132 195H288" stroke="#3d4a55" strokeWidth="4" />
        <path d="M120 320L340 470 60 470Z" fill="#f2d9a8" opacity=".08" />
        {/* 柜台与退房单。 */}
        <rect y="380" width="960" height="160" fill="#141d28" />
        <rect y="372" width="960" height="12" rx="4" fill="#26333f" />
        <g transform="translate(430 396) rotate(3)">
          <rect width="180" height="64" rx="4" fill={PAPER} opacity=".95" />
          <text x="16" y="24" fill="#6e6353" fontSize="15">
            退房单
          </text>
          <path d="M16 34h148" stroke="#b3a892" strokeWidth="2" />
          <rect x="16" y="42" width="96" height="10" rx="2" fill="none" stroke="#8d8271" strokeWidth="1.5" />
          <text x="126" y="52" fill="#8d8271" fontSize="11">
            备注：
          </text>
        </g>
        {/* 楼梯口阴影里背着包的人影。 */}
        <g transform="translate(760 300)" opacity=".82">
          <ellipse cx="0" cy="-52" rx="15" ry="19" fill="#0c141d" />
          <path d="M-20 -30Q0 -44 21 -31L30 60 -28 60Z" fill="#0d1620" />
          <path d="M-26 -26q-14 26-6 62M27 -26q14 26 6 62" stroke="#0a1119" strokeWidth="12" fill="none" />
        </g>
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "bus")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}sky`} x2="0" y2="1">
            <stop stopColor="#15202e" />
            <stop offset="1" stopColor="#33465a" />
          </linearGradient>
          {glow(480, 330, 320, 140, 0.25)}
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}sky)`} />
        {[70, 130, 190].map((y, i) => (
          <rect key={y} x="-40" y={y} width="1040" height="20" rx="10" fill="#41566b" opacity={0.3 - i * 0.08} />
        ))}
        {/* 班车侧面，车门打开。 */}
        <rect x="140" y="170" width="680" height="230" rx="26" fill="#33505f" stroke="#48626f" strokeWidth="6" />
        <rect x="170" y="196" width="120" height="76" rx="8" fill="#0d1721" />
        <rect x="310" y="196" width="120" height="76" rx="8" fill="#0d1721" />
        <rect x="450" y="196" width="120" height="76" rx="8" fill="#122231" />
        {/* 打开的车门（停靠侧）。 */}
        <g>
          <rect x="620" y="190" width="130" height="200" rx="8" fill="#0d1721" stroke="#48626f" strokeWidth="4" />
          <rect x="632" y="202" width="106" height="120" rx="6" fill="#16303f" opacity=".8" />
          <rect x="756" y="190" width="26" height="200" rx="6" fill="#2b4450" />
          <ellipse cx="480" cy="330" rx="320" ry="120" fill={`url(#${id}g480330)`} opacity=".5" />
          <path d="M620 390h136" stroke={WARM_SOFT} strokeWidth="5" opacity=".6" />
        </g>
        <circle cx="240" cy="416" r="30" fill="#101a24" stroke="#3d4a55" strokeWidth="7" />
        <circle cx="700" cy="416" r="30" fill="#101a24" stroke="#3d4a55" strokeWidth="7" />
        <path d="M0 470h960" stroke="#243240" strokeWidth="5" />
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "dawn")
    return (
      <svg {...common}>
        <defs>
          <linearGradient id={`${id}sky`} x2="0" y2="1">
            <stop stopColor="#1a2836" />
            <stop offset="1" stopColor="#5a6d7d" />
          </linearGradient>
          <linearGradient id={`${id}sun`} x2="0" y2="1">
            <stop stopColor="#f6d9a0" />
            <stop offset="1" stopColor="#f6d9a0" stopOpacity="0" />
          </linearGradient>
          {vignette}
        </defs>
        <rect width="960" height="540" fill={`url(#${id}sky)`} />
        <circle cx="760" cy="170" r="66" fill={`url(#${id}sun)`} />
        <circle cx="760" cy="170" r="34" fill="#f2cd92" opacity=".9" />
        {/* 车窗框。 */}
        <rect x="90" y="110" width="780" height="330" rx="18" fill="#0d1721" stroke="#48626f" strokeWidth="9" />
        <rect x="120" y="140" width="720" height="270" rx="10" fill="#16283a" />
        {/* 窗外雾山与散开的雾。 */}
        <path d="M120 340L300 240 430 320 560 230 720 330 840 280V410H120Z" fill="#22384c" opacity=".85" />
        {[250, 310, 370].map((y, i) => (
          <rect key={y} x="120" y={y} width="720" height="16" rx="8" fill="#41566b" opacity={0.28 - i * 0.07} />
        ))}
        {/* 窗沿的两张车票。 */}
        <g transform="translate(360 448)">
          <rect width="120" height="44" rx="5" fill={PAPER} opacity=".95" />
          <path d="M24 0v44" stroke="#b3a892" strokeWidth="2" strokeDasharray="4 4" />
          <text x="66" y="28" textAnchor="middle" fill="#6e6353" fontSize="15">
            示例 → 城
          </text>
        </g>
        <g transform="translate(508 456) rotate(5)">
          <rect width="120" height="44" rx="5" fill={PAPER} opacity=".95" />
          <path d="M24 0v44" stroke="#b3a892" strokeWidth="2" strokeDasharray="4 4" />
          <text x="66" y="28" textAnchor="middle" fill="#6e6353" fontSize="15">
            示例 → 城
          </text>
        </g>
        <rect width="960" height="540" fill={`url(#${id}vig)`} />
      </svg>
    );

  if (art === "black")
    return (
      <svg {...common}>
        <defs>
          <radialGradient id={`${id}halo`}>
            <stop stopColor="#2a3a49" />
            <stop offset="1" stopColor="#04070c" />
          </radialGradient>
        </defs>
        <rect width="960" height="540" fill="#04070c" />
        <rect width="960" height="540" fill={`url(#${id}halo)`} opacity=".6" />
        {/* 工牌轮廓：没有名字。 */}
        <g transform="translate(480 250)">
          <rect x="-110" y="-140" width="220" height="280" rx="16" fill="none" stroke="#46586a" strokeWidth="7" opacity=".9" />
          <rect x="-44" y="-164" width="88" height="44" rx="8" fill="#0a121b" stroke="#46586a" strokeWidth="6" />
          <ellipse cx="0" cy="-52" rx="40" ry="46" fill="none" stroke="#46586a" strokeWidth="6" opacity=".8" />
          <path d="M-78 96Q0 48 78 96" fill="none" stroke="#46586a" strokeWidth="6" opacity=".8" />
          <rect x="-70" y="-16" width="140" height="14" rx="7" fill="#46586a" opacity=".28" />
        </g>
        <text x="480" y="470" textAnchor="middle" fill="#5c6f82" fontSize="22" letterSpacing="14" opacity=".75">
          查 房 · 请 配 合
        </text>
      </svg>
    );

  // 全部 12 键均已覆盖；到此不可达。
  return (
    <div className={`media-art ${className}`} role="img" aria-label={label} style={style}>
      <Clapperboard size={17} />
      <span>本地素材</span>
    </div>
  );
}
