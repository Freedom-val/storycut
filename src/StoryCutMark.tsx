/**
 * StoryCut 品牌标识 v3：被剪开的游戏手柄（定稿：飞片方案）。
 * 斜置的简化手柄被一道斜切缝剪断——左半保留十字方向键，右半化作
 * 两块碎片沿切缝方向飞出。手柄是「游戏」，剪开的断裂就是 Story「Cut」。
 * 纯 SVG、单色 currentColor，18/20px 与独立图标文件共用同一份几何；
 * 独立资产（SVG / PNG / ICO）见 docs/品牌图标/。
 */
export default function StoryCutMark({
  size = 20,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={`storycut-mark ${className}`}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="StoryCut 标识"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-testid="storycut-mark"
    >
      <g transform="translate(2 0) rotate(-18 24 24)">
        {/* 手柄左半：圆角胶囊左段 + 斜切断口 */}
        <path d="M13 16.5 H22.2 L25.8 31.5 H13 A7.5 7.5 0 0 1 5.5 24 A7.5 7.5 0 0 1 13 16.5 Z" />
        {/* 十字方向键 */}
        <path d="M14.5 20.6 v6.8 M11.1 24 h6.8" />
        {/* 被剪下、沿切缝方向飞出的两块碎片 */}
        <path d="M31 13.5 37.5 10 40 15 33.5 18.5Z" />
        <path d="M40.5 21.5 44.5 19.2 46 22 42 24.3Z" />
      </g>
    </svg>
  );
}
