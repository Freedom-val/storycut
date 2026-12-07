import type { Project } from "./model";

/** 单页可玩 HTML：工程和媒体内嵌，打开即可试玩。 */
export function buildPlayableHtml(
  project: Project,
  media: Record<string, string> = {},
) {
  const payload = JSON.stringify({ project, media }).replace(/</g, "\\u003c");
  const title = project.name.replace(/[<>&]/g, "");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  body { margin: 0; background: #0c0d10; color: #eceae4; font-family: "Microsoft YaHei", sans-serif; }
  main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0 0 12px; }
  .stage { position: relative; background: #000; aspect-ratio: 16/9; overflow: hidden; }
  video, img.still { width: 100%; height: 100%; object-fit: contain; background: #000; }
  .name { position: absolute; left: 16px; bottom: 16px; color: #fff; text-shadow: 0 1px 4px #000; }
  .subs { position: absolute; left: 0; right: 0; bottom: 18%; text-align: center; color: #fff; text-shadow: 0 1px 3px #000; }
  .subs em { display: block; font-style: normal; color: #d7c27a; font-size: 13px; }
  .choices { display: grid; gap: 8px; margin-top: 12px; }
  button { background: #eceae4; color: #161616; border: 0; border-radius: 8px; padding: 10px 14px; text-align: left; }
  button[disabled] { opacity: 0.45; }
  .ending { margin-top: 16px; }
</style>
</head>
<body>
<main>
  <h1>${title}</h1>
  <div class="stage" id="stage"></div>
  <div class="choices" id="choices"></div>
  <div class="ending" id="ending"></div>
</main>
<script>
const DATA = ${payload};
const project = DATA.project;
const media = DATA.media || {};
const sceneOf = Object.fromEntries(project.scenes.map((s) => [s.id, s]));
const stage = document.getElementById("stage");
const choiceBox = document.getElementById("choices");
const endingBox = document.getElementById("ending");
let run = null;
let timer = 0;

function freshValues() {
  const values = {};
  for (const variable of project.variables) values[variable.id] = variable.initial;
  return values;
}
function enabled(c, values) {
  if (!c) return true;
  if (Array.isArray(c.all)) return c.all.every((item) => enabled(item, values));
  if (Array.isArray(c.any)) return c.any.some((item) => enabled(item, values));
  if (c.not) return !enabled(c.not, values);
  const left = values[c.variableId];
  const right = c.value;
  if (c.op === "eq") return left === right;
  if (typeof left !== "number" || typeof right !== "number") return false;
  if (c.op === "gt") return left > right;
  if (c.op === "gte") return left >= right;
  if (c.op === "lt") return left < right;
  if (c.op === "lte") return left <= right;
  return false;
}
function duration(scene) {
  let end = 0;
  for (const clip of scene.videos || []) end = Math.max(end, clip.startMs + Math.max(0, clip.outMs - clip.inMs));
  for (const line of scene.subtitles || []) end = Math.max(end, line.endMs);
  for (const clip of scene.audios || []) end = Math.max(end, clip.startMs + Math.max(0, clip.outMs - clip.inMs));
  for (const choice of scene.choices || []) end = Math.max(end, choice.atMs + 1);
  return end;
}
function applyActions(actions) {
  for (const action of actions || []) {
    if (action.op === "set") run.values[action.variableId] = action.value;
    else if (typeof run.values[action.variableId] === "number" && typeof action.value === "number")
      run.values[action.variableId] += action.value;
  }
}
function enter(sceneId) {
  const scene = sceneOf[sceneId];
  if (!scene) {
    run.status = "error";
    run.ending = "场景不存在";
    paint();
    return;
  }
  run.sceneId = sceneId;
  run.timeMs = 0;
  run.choiceId = null;
  run.status = "playing";
  paint();
}
function finishScene() {
  const scene = sceneOf[run.sceneId];
  const done = scene.completion || { type: "ending", text: scene.name };
  if (done.type === "jump") {
    if (!done.target) { run.status = "error"; run.ending = "跳转没有目标"; paint(); return; }
    enter(done.target);
    return;
  }
  if (done.type === "switch") {
    const hit = (done.cases || []).find((item) => enabled(item.condition, run.values));
    const target = hit ? hit.target : done.elseTarget;
    if (!target) { run.status = "error"; run.ending = "条件跳转没有去处"; paint(); return; }
    enter(target);
    return;
  }
  run.status = "ended";
  run.ending = done.text || scene.name;
  paint();
}
function pendingChoice(scene) {
  return (scene.choices || []).find((choice) => run.timeMs >= choice.atMs && !run.consumed[choice.id] && !choice.disabled);
}
function tick(delta) {
  if (!run || run.status !== "playing" || run.choiceId) return;
  const scene = sceneOf[run.sceneId];
  if (!scene) return;
  const waiting = pendingChoice(scene);
  if (waiting && run.timeMs >= waiting.atMs) {
    run.timeMs = waiting.atMs;
    run.choiceId = waiting.id;
    run.choiceElapsed = 0;
    paint();
    return;
  }
  const next = run.timeMs + delta;
  const end = duration(scene);
  if (next >= end) {
    run.timeMs = end;
    finishScene();
    return;
  }
  run.timeMs = next;
  paint();
}
function choose(branchId, viaTimeout) {
  const scene = sceneOf[run.sceneId];
  const choice = (scene.choices || []).find((item) => item.id === run.choiceId);
  const branch = choice && choice.branches.find((item) => item.id === branchId);
  if (!branch || !enabled(branch.condition, run.values)) return;
  applyActions(branch.actions);
  run.consumed[choice.id] = true;
  run.choiceId = null;
  if (branch.stay) { paint(); return; }
  const target = viaTimeout && choice.timeoutBranchId ? choice.timeoutBranchId : branch.target;
  if (!target) { run.status = "error"; run.ending = "选项没有目标"; paint(); return; }
  enter(target);
}
function start() {
  const entry = sceneOf[project.entry] ? project.entry : (project.scenes[0] && project.scenes[0].id);
  run = { sceneId: entry || "", timeMs: 0, values: freshValues(), consumed: {}, choiceId: null, choiceElapsed: 0, status: entry ? "playing" : "error", ending: entry ? "" : "没有可播放的场景" };
  paint();
}
function esc(text) {
  return String(text == null ? "" : text).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}
function paint() {
  const scene = run && sceneOf[run.sceneId];
  choiceBox.innerHTML = "";
  endingBox.innerHTML = "";
  if (!run) {
    stage.innerHTML = '<button id="begin">开始</button>';
    document.getElementById("begin").onclick = start;
    return;
  }
  if (!scene || run.status === "error" || run.status === "ended") {
    stage.innerHTML = "";
    endingBox.textContent = run.ending || (run.status === "ended" ? "播放结束" : "无法播放");
    const again = document.createElement("button");
    again.textContent = "再看一遍";
    again.onclick = start;
    endingBox.appendChild(again);
    return;
  }
  const hit = (scene.videos || []).find((clip) => !clip.disabled && run.timeMs >= clip.startMs && run.timeMs < clip.startMs + Math.max(0, clip.outMs - clip.inMs));
  const src = hit ? media[hit.assetId] : "";
  const asset = hit && project.assets.find((item) => item.id === hit.assetId);
  const local = hit ? Math.max(0, run.timeMs - hit.startMs) : 0;
  const span = hit ? Math.max(1, hit.outMs - hit.inMs) : 1;
  let opacity = 1;
  if (hit) {
    const fadeIn = hit.fadeInMs || 0;
    const fadeOut = hit.fadeOutMs || 0;
    if (fadeIn > 0 && local < fadeIn) opacity = local / fadeIn;
    if (fadeOut > 0 && span - local < fadeOut) opacity = Math.min(opacity, (span - local) / fadeOut);
  }
  const visualKey = hit ? hit.id : "name";
  if (stage.dataset.clip !== visualKey || stage.dataset.scene !== scene.id) {
    stage.dataset.clip = visualKey;
    stage.dataset.scene = scene.id;
    if (src && asset && asset.type === "image") stage.innerHTML = '<img class="still" alt="" src="' + src + '">';
    else if (src) stage.innerHTML = '<video playsinline src="' + src + '"></video>';
    else stage.innerHTML = '<div class="name"></div>';
  }
  const picture = stage.querySelector("video, img, .name");
  if (picture) picture.style.opacity = String(opacity);
  if (picture && picture.classList.contains("name")) picture.textContent = scene.name;
  const video = stage.querySelector("video");
  if (video && hit && Math.abs(video.currentTime - (hit.inMs + local) / 1000) > 0.4)
    video.currentTime = (hit.inMs + local) / 1000;
  if (video && video.paused) video.play().catch(() => {});
  let subs = stage.querySelector(".subs");
  const lines = (scene.subtitles || []).filter((line) => !line.disabled && run.timeMs >= line.startMs && run.timeMs < line.endMs);
  if (!subs) {
    subs = document.createElement("div");
    subs.className = "subs";
    stage.appendChild(subs);
  }
  subs.innerHTML = lines.map((line) => (line.speaker ? "<em>" + esc(line.speaker) + "</em>" : "") + esc(line.text)).join("<br>");
  if (run.choiceId) {
    const choice = (scene.choices || []).find((item) => item.id === run.choiceId);
    for (const branch of (choice && choice.branches) || []) {
      const button = document.createElement("button");
      button.textContent = branch.text;
      button.disabled = !enabled(branch.condition, run.values);
      button.onclick = () => choose(branch.id, false);
      choiceBox.appendChild(button);
    }
  }
}
setInterval(() => {
  if (!run || run.status !== "playing") return;
  if (run.choiceId) {
    const scene = sceneOf[run.sceneId];
    const choice = scene && (scene.choices || []).find((item) => item.id === run.choiceId);
    if (choice && choice.timeoutMs) {
      run.choiceElapsed += 100;
      if (run.choiceElapsed >= choice.timeoutMs) {
        const branch = choice.branches.find((item) => item.id === choice.timeoutBranchId) || choice.branches.find((item) => enabled(item.condition, run.values));
        if (branch) choose(branch.id, true);
      }
    }
    return;
  }
  tick(100);
}, 100);
paint();
</script>
</body>
</html>`;
}
