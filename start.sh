#!/usr/bin/env bash
# 本地启动 StoryCut 互动影视编辑器（开发服务器）
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -d node_modules ]]; then
  echo "正在安装依赖…"
  npm install
fi
echo "启动开发服务器：http://127.0.0.1:5180"
npm start
