/* =============================================================================
 * 生成「双击即可打开」的入口文件
 *   1) 双击打开.html          —— 引用 dist/ 下的 js/css（轻量，构建后仍可用）
 *   2) 本地编排器-单文件版.html —— 把 js/css 全部内联，单文件可直接拷走分发
 *   用法： node tools/make-single-file.js
 *   前提： 先执行 npx vite build（产物为 IIFE 的 app.js + style.css）
 * ========================================================================== */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const JS = path.join(DIST, "assets", "app.js");
const CSS = path.join(DIST, "assets", "style.css");

if (!fs.existsSync(JS) || !fs.existsSync(CSS)) {
  console.error("缺少构建产物，请先运行： npx vite build");
  process.exit(1);
}

const html = (head, bodyScript) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="#11141d" />
<title>本地编排器</title>
${head}
</head>
<body>
<div id="root"></div>
${bodyScript}
</body>
</html>
`;

/* ---------- 1) 引用式入口 ---------- */
const linkEntry = html(
  '<link rel="stylesheet" href="./dist/assets/style.css" />',
  '<script src="./dist/assets/app.js"></script>'
);
fs.writeFileSync(path.join(ROOT, "双击打开.html"), linkEntry, "utf8");

/* ---------- 2) 单文件内联版 ---------- */
const css = fs.readFileSync(CSS, "utf8");
/* 内联到 <script> 里时，必须打断 </script> 字面量，否则提前结束脚本块 */
const js = fs.readFileSync(JS, "utf8").replace(/<\/script>/gi, "<\\/script>");

const single = html(
  `<style>\n${css}\n</style>`,
  `<script>\n${js}\n</script>`
);
const singlePath = path.join(ROOT, "本地编排器-单文件版.html");
fs.writeFileSync(singlePath, single, "utf8");

const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0) + " KB";
console.log("已生成：");
console.log("  双击打开.html            " + kb(path.join(ROOT, "双击打开.html")));
console.log("  本地编排器-单文件版.html " + kb(singlePath));
console.log("说明：两个文件都使用普通 <script>（非 module），file:// 下可直接运行。");
