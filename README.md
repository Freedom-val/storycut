# StoryCut · 本地互动影视编辑器

React + TypeScript + Vite 写的**本地**互动影游 / 互动影视编辑器（原名「本地编排器」）。  
可在浏览器里编排时间轴、剧情图、试玩分支，并可选接入你自己的 OpenAI 兼容 API 做 AI 编排与出图 / 出视频。

## 声明

1. **作者与版权**：本项目由 lihua（GitHub: [Freedom-val](https://github.com/Freedom-val)）开发并开源，版权归作者所有。
2. **许可**：以 [MIT License](./LICENSE) 授权。你可以自由使用、复制、修改和分发本软件，但须保留版权与许可声明。软件按「现状」提供，不附带任何明示或默示担保。
3. **快照说明**：本仓库是作者**当前桌面工程**整理出的去 IP 公开版（同步于 2026-12-07），已去掉未公开发布的影游剧情与相关素材；不一定与桌面原版逐行相同。之后在桌面原版上的改动可能尚未同步。
4. **内容范围**：内置演示已换成短通用示例，仅用于体验编辑器。本仓库**不含**未公开发布的影游剧情或相关素材。
5. **密钥与数据**：可选 AI 功能如需配置接口，API Key 只保存在你本机浏览器 `localStorage`。本仓库不包含任何密钥；项目数据默认也只存在本机。
6. **第三方服务**：可选接入的模型或接口由使用者自行配置，并自行承担费用与合规责任。本项目与这些服务提供方没有隶属或担保关系。

## 功能概览

- 多轨时间轴：视频 / 图片 / 字幕 / 音频，裁剪、拆分、拖拽摆放
- 剧情图：场景节点、分支连线、跳转与结局
- 试玩与存档、结局图鉴、影游首页（图像热区）
- 可导出可试玩的单文件 HTML（可选）
- AI 工作室（可选）：规划剧情结构；图像 / 视频生成（需你提供兼容接口）
- 项目保存在浏览器 `localStorage`；可导出 / 导入 JSON

## 环境要求

- Node.js 20+（建议 LTS）
- npm 10+

## 如何运行

```bash
npm install
npm start
# 或：npm run dev
# 或：./start.sh
# Windows 也可用 start.bat / 启动.bat
```

浏览器打开：**http://127.0.0.1:5180**

其它脚本：

| 命令 | 说明 |
|------|------|
| `npm run check` | TypeScript 类型检查 |
| `npm run build` | 类型检查 + 生产构建 |
| `npm test` | Playwright 端到端测试（需先装浏览器：`npx playwright install`） |

## AI / 出图出视频（可选）

不配置也能用编辑器。若要 AI 编排或生成画面：

1. 打开应用内 **AI 工作室**
2. 填写 OpenAI 兼容的 Base URL、模型名，以及你自己的 API Key
3. Key **只保存在本机浏览器 `localStorage`**，不会上传到本仓库，仓库内也**不包含任何 API Key**

## 内置演示

启动后可打开「示例影游」：少量占位场景与一条分支，仅用于体验编辑器，没有真实剧情。

## 技术栈

- React 19 · TypeScript · Vite 8
- Playwright（测试）

## 许可

[MIT](./LICENSE) © 2026 lihua

## English (short)

Local browser editor for interactive film-games (timeline, story graph, playtest, optional AI planning / image-video gen via your own OpenAI-compatible API). This tree is a **2026-12-07** public snapshot synced from the author's desktop project with unpublished stories/assets removed. Keys stay in `localStorage` only; none are shipped in the repo.

**Notice:** Copyright (c) 2026 lihua, released under the MIT License (see `LICENSE`). The repo does not include unpublished film-game stories or assets. Optional third-party model/API use is the user's responsibility; this project is not affiliated with those providers. Software is provided "as is", without warranty.
