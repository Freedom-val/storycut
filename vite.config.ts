import { defineConfig } from "vite";

/**
 * 构建配置（面向「双击直接打开」）
 *
 * 1. base: "./"        —— 产物用相对路径
 * 2. format: "iife"    —— 关键：file:// 协议下浏览器会以 CORS 拦截 type="module"，
 *                         必须产出普通脚本（非 ESM）才能在本地双击运行
 * 3. inlineDynamicImports —— IIFE 不支持代码分割，强制打成一个包
 *
 * 构建后用 `node tools/make-single-file.js` 把 JS/CSS 内联进单个 HTML，
 * 得到「本地编排器-单文件版.html」，双击即可使用（无需任何服务）。
 */
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: "iife",
        inlineDynamicImports: true,
        entryFileNames: "assets/app.js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
