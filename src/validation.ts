import {
  conditionVariableIds,
  duration,
  isCompare,
  STILL_MAX_MS,
  type PanelRegion,
  type Project,
  type Selection,
  type Condition,
  type Value,
  type Var,
} from "./model";
import { interpolationIds } from "./interpolate";
export type Issue = {
  code: string;
  severity: "block" | "warning";
  message: string;
  sceneId?: string;
  selection?: Selection;
};
export const compatible = (v: Var | undefined, value: Value) =>
  !!v &&
  typeof value === v.type &&
  (typeof value !== "number" || Number.isFinite(value));
function conditionError(p: Project, c: Condition): string | null {
  if (isCompare(c)) {
    const v = p.variables.find((item) => item.id === c.variableId);
    if (
      !compatible(v, c.value) ||
      !["eq", "gt", "gte", "lt", "lte"].includes(c.op) ||
      (v?.type === "boolean" && c.op !== "eq")
    )
      return "引用或类型不兼容。";
    return null;
  }
  if ("all" in c) {
    if (!c.all.length) return "的「全部满足」里没有子条件。";
    return c.all.map((item) => conditionError(p, item)).find(Boolean) ?? null;
  }
  if ("any" in c) {
    if (!c.any.length) return "的「任一满足」里没有子条件。";
    return c.any.map((item) => conditionError(p, item)).find(Boolean) ?? null;
  }
  return conditionError(p, c.not);
}
export function checkProject(p: Project): Issue[] {
  const result: Issue[] = [];
  const add = (
    code: string,
    message: string,
    sceneId?: string,
    selection?: Selection,
    severity: Issue["severity"] = "block",
  ) => result.push({ code, message, sceneId, selection, severity });
  if (!p.entry || !p.scenes.some((s) => s.id === p.entry))
    add("ENTRY_MISSING", "入口场景缺失，请选择一个入口场景。");
  const seenNames = new Set<string>();
  for (const s of p.scenes) {
    const key = s.name.trim();
    if (!key) continue;
    if (seenNames.has(key))
      add(
        "SCENE_NAME_DUP",
        `场景名「${key}」重复，建议改成可以区分的名字。`,
        s.id,
        { kind: "scene", id: s.id },
        "warning",
      );
    else seenNames.add(key);
  }
  const allIds = [
    ...p.assets,
    ...p.variables,
    ...p.scenes,
    ...p.scenes.flatMap((s) => [
      ...s.videos,
      ...s.audios,
      ...s.subtitles,
      ...s.choices,
      ...s.choices.flatMap((c) => c.branches),
      ...s.choices.flatMap((c) => c.branches.flatMap((b) => b.actions)),
    ]),
  ].map((x) => x.id);
  if (new Set(allIds).size !== allIds.length)
    add("DUPLICATE_ID", "项目存在重复对象 ID。");
  for (const v of p.variables) {
    if (!compatible(v, v.initial))
      add("VARIABLE_TYPE", `变量「${v.name}」初值与 ${v.type} 类型不兼容。`);
    if (!v.name.trim()) add("VARIABLE_NAME", "变量名称不能为空。");
  }
  for (const s of p.scenes) {
    const d = duration(s);
    const sceneSel: Selection = { kind: "scene", id: s.id };
    if (!s.videos.length)
      add(
        "SCENE_EMPTY",
        `场景「${s.name}」没有视频片段，添加演示素材后可试玩。`,
        s.id,
        sceneSel,
      );
    for (const v of s.videos) {
      const a = p.assets.find((a) => a.id === v.assetId);
      if (!a || (a.type !== "video" && a.type !== "image"))
        add("ASSET_MISSING", "画面片段引用的素材缺失。", s.id, {
          kind: "video",
          id: v.id,
        });
      else if (a.type === "image") {
        const span = v.outMs - v.inMs;
        if (
          !Number.isFinite(v.inMs) ||
          !Number.isFinite(v.outMs) ||
          v.inMs < 0 ||
          v.outMs <= v.inMs
        )
          add("VIDEO_RANGE", "图片片段的画面时长无效。", s.id, {
            kind: "video",
            id: v.id,
          });
        else if (span > STILL_MAX_MS)
          add(
            "VIDEO_RANGE",
            "图片片段最长 10 分钟，请缩短画面时长。",
            s.id,
            { kind: "video", id: v.id },
          );
      } else if (
        !Number.isFinite(v.inMs) ||
        !Number.isFinite(v.outMs) ||
        v.inMs < 0 ||
        v.outMs <= v.inMs ||
        v.outMs > a.durationMs
      )
        add("VIDEO_RANGE", "视频入点 / 出点超出源素材范围。", s.id, {
          kind: "video",
          id: v.id,
        });
      // 自由摆放：片段过短（<100ms）只警告不阻断，历史滑片仍可编辑。
      if (v.outMs - v.inMs < 100)
        add(
          "VIDEO_SLIVER",
          "视频片段过短（<100ms），建议删除或重新裁剪。",
          s.id,
          { kind: "video", id: v.id },
          "warning",
        );
    }
    // 自由摆放「禁止重叠」：任意两段区间相交即阻断（贴边相邻不算）。
    for (const v of s.videos) {
      const end = v.startMs + Math.max(0, v.outMs - v.inMs);
      const overlapping = s.videos.some((other) => {
        if (other.id === v.id) return false;
        const otherEnd = other.startMs + Math.max(0, other.outMs - other.inMs);
        return v.startMs < otherEnd && end > other.startMs;
      });
      if (overlapping)
        add("VIDEO_OVERLAP", "视频片段在时间轴上重叠，请拖开或裁剪。", s.id, {
          kind: "video",
          id: v.id,
        });
    }
    for (const sub of s.subtitles) {
      // 字幕区间只校验自身有效性（终点 > 起点、均为非负有限数）。场景时长是
      // 全轨最大终点（含字幕自身），「字幕超出场景时长」在新语义下不可能发生，
      // 旧 TIME_RANGE 的超时长分支随之退役；视频裁短不再牵动字幕。
      if (
        !Number.isFinite(sub.startMs) ||
        !Number.isFinite(sub.endMs) ||
        sub.startMs < 0 ||
        sub.endMs <= sub.startMs
      )
        add("TIME_RANGE", "字幕区间无效，请调整起止时刻。", s.id, {
          kind: "subtitle",
          id: sub.id,
        });
      if (
        s.subtitles.some(
          (other) =>
            other.id !== sub.id &&
            sub.startMs < other.endMs &&
            sub.endMs > other.startMs,
        )
      )
        add("SUBTITLE_OVERLAP", "字幕区间重叠，请调整为单轨区间。", s.id, {
          kind: "subtitle",
          id: sub.id,
        });
    }
    for (const a of s.audios) {
      const asset = p.assets.find((x) => x.id === a.assetId);
      const sel: Selection = { kind: "audio", id: a.id };
      if (!asset || asset.type !== "audio")
        add("ASSET_MISSING", "音频引用的素材缺失。", s.id, sel);
      else if (
        ![a.startMs, a.inMs, a.outMs, a.volume].every(Number.isFinite) ||
        a.inMs < 0 ||
        a.outMs <= a.inMs ||
        a.outMs > asset.durationMs ||
        a.startMs < 0 ||
        a.startMs + a.outMs - a.inMs > d ||
        a.volume < 0 ||
        a.volume > 1
      )
        add("AUDIO_RANGE", "音频区间或音量无效，请调整属性。", s.id, sel);
      const fadeIn = a.fadeInMs ?? 0;
      const fadeOut = a.fadeOutMs ?? 0;
      const span = Math.max(0, a.outMs - a.inMs);
      if (
        !Number.isFinite(fadeIn) ||
        !Number.isFinite(fadeOut) ||
        fadeIn < 0 ||
        fadeOut < 0 ||
        fadeIn + fadeOut > span
      )
        add(
          "AUDIO_FADE",
          "淡入加淡出超过了片段时长，请缩短淡化或加长片段。",
          s.id,
          sel,
          "warning",
        );
    }
    for (const c of s.choices) {
      const sel: Selection = { kind: "choice", id: c.id };
      if (!Number.isFinite(c.atMs) || c.atMs < 0 || c.atMs >= d)
        add("CHOICE_TIME", "选择点时间必须位于场景播放区间内。", s.id, sel);
      if (s.choices.some((x) => x.id !== c.id && x.atMs === c.atMs))
        add("CHOICE_DUPLICATE", "同一时刻不能有两个选择点。", s.id, sel);
      if (c.branches.length < 2 || c.branches.length > 10)
        add("CHOICE_OPTIONS", "每个选择点需要 2～10 个选项。", s.id, sel);
      if (c.timeoutMs !== undefined && c.timeoutMs !== 0) {
        if (!Number.isFinite(c.timeoutMs) || c.timeoutMs < 500)
          add(
            "CHOICE_TIMEOUT",
            "倒计时至少 0.5 秒。不需要倒计时时留空或填 0。",
            s.id,
            sel,
          );
        if (
          c.timeoutBranchId &&
          !c.branches.some((b) => b.id === c.timeoutBranchId)
        )
          add(
            "CHOICE_TIMEOUT",
            "倒计时的默认选项不存在，请重新指定。",
            s.id,
            sel,
          );
      }
      for (const b of c.branches) {
        const bs: Selection = { kind: "branch", id: b.id };
        if (!b.stay && (!b.target || !p.scenes.some((x) => x.id === b.target)))
          add(
            "BRANCH_UNCONNECTED",
            `选项「${b.text}」尚未连接有效目标场景。`,
            s.id,
            bs,
          );
        if (b.condition) {
          const bad = conditionError(p, b.condition);
          if (bad)
            add(
              "CONDITION_TYPE",
              `选项「${b.text}」的条件${bad}`,
              s.id,
              bs,
            );
        }
        for (const a of b.actions) {
          const v = p.variables.find((v) => v.id === a.variableId);
          if (
            !compatible(v, a.value) ||
            !["set", "add"].includes(a.op) ||
            (a.op === "add" && v?.type !== "number")
          )
            add(
              "ACTION_TYPE",
              `选项「${b.text}」的变量操作类型不兼容。`,
              s.id,
              bs,
            );
        }
      }
    }
    if (s.completion.type === "jump") {
      const target = s.completion.target;
      if (!p.scenes.some((x) => x.id === target))
        add("COMPLETION_MISSING", "播放完成后的目标场景缺失。", s.id, sceneSel);
    }
    if (s.completion.type === "switch") {
      if (
        !s.completion.cases.some((c) => c.target) &&
        !s.completion.elseTarget
      )
        add(
          "COMPLETION_MISSING",
          "按条件跳转还没有任何目标场景。",
          s.id,
          sceneSel,
        );
      const elseTarget = s.completion.elseTarget;
      if (elseTarget && !p.scenes.some((x) => x.id === elseTarget))
        add(
          "COMPLETION_MISSING",
          "按条件跳转的默认目标场景缺失。",
          s.id,
          sceneSel,
        );
      s.completion.cases.forEach((item, index) => {
        const v = p.variables.find((vr) => vr.id === item.condition.variableId);
        if (
          !compatible(v, item.condition.value) ||
          !["eq", "gt", "gte", "lt", "lte"].includes(item.condition.op) ||
          (v?.type === "boolean" && item.condition.op !== "eq")
        )
          add(
            "CONDITION_TYPE",
            `条件跳转第 ${index + 1} 条的条件引用或类型不兼容。`,
            s.id,
            sceneSel,
          );
        if (!item.target || !p.scenes.some((x) => x.id === item.target))
          add(
            "COMPLETION_MISSING",
            `条件跳转第 ${index + 1} 条还没有有效目标场景。`,
            s.id,
            sceneSel,
          );
      });
    }
    if (s.completion.type === "ending" && !s.completion.text.trim())
      add("ENDING_EMPTY", "结局名称不能为空。", s.id, sceneSel);
    // 插值引用缺失变量（FR-022）：警告级、不阻断保存 / 试玩 / 导出——
    // 与「条件 / 变量操作引用缺失变量 = 阻断」的分级依据：条件决定玩法流向，
    // 引用断裂即不可玩；插值只影响展示，缺失时退化为空串，游玩可继续。
    // 既有校验（字幕重叠、区间等）基于渲染前文本，区间语义不变。
    const interpChecks: Array<{
      text: string;
      label: string;
      sel: Selection;
    }> = [
      ...s.subtitles.map((x) => ({
        text: x.text,
        label: `字幕「${x.text.slice(0, 12)}」`,
        sel: { kind: "subtitle", id: x.id } as Selection,
      })),
      ...s.choices.flatMap((c) => [
        {
          text: c.prompt,
          label: `选择点「${c.prompt.slice(0, 12)}」`,
          sel: { kind: "choice", id: c.id } as Selection,
        },
        ...c.branches.map((b) => ({
          text: b.text,
          label: `选项「${b.text.slice(0, 12)}」`,
          sel: { kind: "branch", id: b.id } as Selection,
        })),
      ]),
    ];
    if (s.completion.type === "ending") {
      interpChecks.push({
        text: s.completion.text,
        label: `结局「${s.completion.text.slice(0, 12)}」`,
        sel: sceneSel,
      });
      const gallery = s.completion.gallery;
      if (gallery?.title)
        interpChecks.push({
          text: gallery.title,
          label: "图鉴标题",
          sel: sceneSel,
        });
      if (gallery?.desc)
        interpChecks.push({
          text: gallery.desc,
          label: "图鉴简介",
          sel: sceneSel,
        });
      if (gallery?.hint)
        interpChecks.push({
          text: gallery.hint,
          label: "图鉴提示",
          sel: sceneSel,
        });
      const dangling = (s.completion.recap?.variableIds ?? []).filter(
        (id) => !p.variables.some((v) => v.id === id),
      );
      if (dangling.length)
        add(
          "INTERP_DANGLING",
          `结局回顾引用了已删除的变量 ${dangling.join("、")}，试玩回顾会跳过它们。`,
          s.id,
          sceneSel,
          "warning",
        );
    }
    for (const item of interpChecks) {
      const unknown = interpolationIds(item.text).filter(
        (id) => !p.variables.some((v) => v.id === id),
      );
      if (unknown.length)
        add(
          "INTERP_MISSING",
          `${item.label}的插值变量 ${unknown.map((id) => `{{${id}}}`).join("、")} 不存在，试玩时将渲染为空串。`,
          s.id,
          item.sel,
          "warning",
        );
    }
  }
  // 影游首页（§3.2⑥ 校验项，均警告级不阻断）：开始入口缺失、条件引用变量
  // 不存在、音乐 / 底图 / 面板皮肤素材引用无效、面板缺必备部件区。
  // 定位统一路由到「首页」工作区（App.locate 对 HOME_* 前缀的处理）。
  if (p.home) {
    // 图像映射唯一形态：无 start 热区 = 无法进入正片（旧菜单项目迁移后
    // hotspots 为空，由此警告引导去编辑器框选）。
    const hasStart = (p.home.hotspots ?? []).some((h) => h.type === "start");
    if (!hasStart)
      add(
        "HOME_NO_START",
        "影游首页缺少「开始游戏」热区，玩家将无法进入正片。",
        undefined,
        undefined,
        "warning",
      );
    // 图像映射热区：条件引用变量存在性 + 底图 / 面板皮肤素材引用。
    for (const hot of p.home.hotspots ?? [])
      for (const c of [hot.visible, hot.enabled])
        if (
          c &&
          conditionVariableIds(c).some(
            (id) => !p.variables.some((v) => v.id === id),
          )
        )
          add(
            "HOME_CONDITION",
            `首页热区「${hot.label}」条件引用的变量不存在。`,
            undefined,
            undefined,
            "warning",
          );
    if (p.home.imageAssetId) {
      const image = p.assets.find((a) => a.id === p.home!.imageAssetId);
      // 底图回退链：image 素材的真实文件，或带插画键素材的 SceneArt 铺底
      // （内置演示即此用法）都算可用；两者皆无才是缺失。
      if (!image || (image.type !== "image" && !image.art))
        add(
          "HOME_ASSET_MISSING",
          "首页底图引用的素材缺失或不可渲染（无图片文件也无插画回退）。",
          undefined,
          undefined,
          "warning",
        );
    }
    if (p.home.musicAssetId) {
      const music = p.assets.find((a) => a.id === p.home!.musicAssetId);
      if (!music || music.type !== "audio")
        add(
          "HOME_ASSET_MISSING",
          "首页背景音乐引用的音频素材缺失或类型不符。",
          undefined,
          undefined,
          "warning",
        );
    }
    // 可设计面板（三期）：皮肤图缺失 / 类型非 image + 必备部件区缺失。
    // 皮肤 = 底图与区域绑定为整体：仅在创作者开始设计（有图或有区域）时校验。
    for (const panel of ["load", "settings"] as const) {
      const skin = p.home.panels?.[panel];
      if (!skin || (!skin.imageAssetId && !skin.regions.length)) continue;
      const panelName = panel === "load" ? "读档面板" : "设置面板";
      if (skin.imageAssetId) {
        const image = p.assets.find((a) => a.id === skin.imageAssetId);
        if (!image || image.type !== "image")
          add(
            "HOME_ASSET_MISSING",
            `${panelName}皮肤引用的图片素材缺失或类型不符。`,
            undefined,
            undefined,
            "warning",
          );
      }
      const kinds = new Set(skin.regions.map((r) => r.kind));
      const required: Array<[PanelRegion["kind"], string]> =
        panel === "load"
          ? [
              ["slot-0", "存档槽位 1"],
              ["slot-1", "存档槽位 2"],
              ["slot-2", "存档槽位 3"],
              ["slot-auto", "检查点槽"],
              ["back", "返回区"],
            ]
          : [
              ["volume", "主音量滑杆"],
              ["toggle-subtitles", "字幕开关"],
              ["back", "返回区"],
            ];
      for (const [kind, name] of required)
        if (!kinds.has(kind))
          add(
            "HOME_PANEL_INCOMPLETE",
            `${panelName}皮肤缺少「${name}」部件区，该部件将无法交互。`,
            undefined,
            undefined,
            "warning",
          );
    }
  }
  const reached = new Set<string>();
  const walk = (id: string | null) => {
    if (!id || reached.has(id)) return;
    reached.add(id);
    const s = p.scenes.find((s) => s.id === id);
    if (!s) return;
    s.choices.forEach((c) => c.branches.forEach((b) => walk(b.target)));
    if (s.completion.type === "jump") walk(s.completion.target);
  };
  walk(p.entry);
  p.scenes
    .filter((s) => !reached.has(s.id))
    .forEach((s) =>
      add(
        "SCENE_UNREACHABLE",
        `场景「${s.name}」从入口不可达。`,
        s.id,
        { kind: "scene", id: s.id },
        "warning",
      ),
    );
  return result;
}
