/* 按素材 id 把目录里的文件打成 storycut-backup/1，供编辑器「导入备份」写回 IndexedDB。
 *
 * 文件名（不含扩展名）必须等于工程里的素材 id，例如 ast_door.mp4。
 *
 * 用法：
 *   node tools/pack-media-dir.cjs --dir=素材目录 --project=project.json --out=备份.json
 */
const fs = require("node:fs");
const path = require("node:path");

function arg(name) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : "";
}

const dir = arg("dir");
const projectPath = arg("project");
const out = arg("out");
if (!dir || !projectPath || !out) {
  console.error(
    "用法：node tools/pack-media-dir.cjs --dir=素材目录 --project=project.json --out=备份.json",
  );
  process.exit(1);
}

const MIME = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const project = JSON.parse(fs.readFileSync(projectPath, "utf8"));
const wanted = new Set((project.assets || []).map((asset) => asset.id));
const media = {};
let packed = 0;
for (const name of fs.readdirSync(dir)) {
  const id = path.parse(name).name;
  if (!wanted.has(id)) continue;
  const file = path.join(dir, name);
  if (!fs.statSync(file).isFile()) continue;
  const mime = MIME[path.extname(name).toLowerCase()] || "application/octet-stream";
  const body = fs.readFileSync(file).toString("base64");
  media[id] = `data:${mime};base64,${body}`;
  packed += 1;
}

fs.writeFileSync(
  out,
  JSON.stringify(
    {
      format: "storycut-backup/1",
      exportedAt: new Date().toISOString(),
      project,
      media,
    },
    null,
    2,
  ),
);
console.log(`已打包 ${packed} / ${wanted.size} 个素材到 ${out}`);
