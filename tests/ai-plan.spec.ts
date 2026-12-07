import { test, expect, type Page } from "@playwright/test";
import {
  applyAiPlan,
  explainRequestError,
  matchAiPreset,
  normalizePlan,
  planAttachEnding,
  planFromPrompt,
  previewAiPlan,
  requestAiPlan,
  reviewStory,
  scrubSecret,
} from "../src/aiPlan";
import { demoProject, newProject } from "../src/model";
import { exploreRoutes } from "../src/runtime";

const story = () => {
  const project = newProject("草案");
  project.entry = "scn_road";
  project.scenes = [
    {
      id: "scn_road",
      name: "开场",
      art: "fog",
      videos: [
        {
          id: "v1",
          assetId: "ast",
          startMs: 0,
          inMs: 0,
          outMs: 8000,
        },
      ],
      subtitles: [],
      audios: [],
      choices: [],
      completion: { type: "ending", text: "未完" },
    },
  ];
  project.assets = [
    { id: "ast", name: "公路.mp4", type: "video", durationMs: 8000, art: "fog" },
  ];
  return project;
};

const settings = {
  baseUrl: "https://api.example.test/v1",
  model: "demo-model",
  apiKey: "sk-secret-test-key",
  imageModel: "",
  videoModel: "",
};

test("本地指令：场景、选择、结局、变量、字幕和跳转写成一步方案", () => {
  const project = story();
  const plan = planFromPrompt(
    project,
    [
      "新增场景 走廊",
      "新增布尔变量 拿了字条",
      "在开场加字幕 有人敲门，说话人老方",
      "在开场 2秒加选择「要不要过去」：进去->走廊；留下",
      "走廊设为结局 你走了",
    ].join("\n"),
  );
  applyAiPlan(project, plan);
  const hall = project.scenes.find((scene) => scene.name === "走廊");
  expect(hall?.completion).toEqual({ type: "ending", text: "你走了" });
  expect(project.variables.map((item) => item.name)).toContain("拿了字条");
  const road = project.scenes[0];
  expect(road.subtitles[0]?.speaker).toBe("老方");
  expect(road.choices[0]?.atMs).toBe(2000);
  expect(road.choices[0]?.branches[0]?.target).toBe(hall?.id);
  expect(road.choices[0]?.branches[1]?.stay).toBe(true);
});

test("当前场景代词、接结局和写入前体检", () => {
  const project = story();
  const plan = planFromPrompt(project, "在这里加字幕 雾还没散", "开场");
  applyAiPlan(project, plan);
  expect(project.scenes[0].subtitles[0]?.text).toBe("雾还没散");

  const ending = planAttachEnding("开场");
  const preview = previewAiPlan(project, ending);
  expect(preview.fresh.some((issue) => issue.code === "SCENE_EMPTY")).toBe(true);
  applyAiPlan(project, ending);
  expect(project.scenes[0].completion).toMatchObject({ type: "jump" });
  expect(project.scenes.some((scene) => scene.name === "开场的结局")).toBe(true);

  const report = reviewStory(project);
  expect(report.summary).toContain("结构体检");
  expect(report.ops.every((op) => op.type === "say")).toBe(true);
});

test("示例影游按试玩规则能走到全部结局", () => {
  const report = exploreRoutes(demoProject());
  const names = report.endings.map((ending) => ending.name).sort();
  expect(report.truncated).toBe(false);
  expect(names).toEqual(["结局"].sort());
});


test("认不出的句子不改项目；模型 JSON 里的坏操作会被丢掉", () => {
  const project = story();
  const before = structuredClone(project);
  const plan = planFromPrompt(project, "把整个故事变得更吓人");
  expect(plan.ops.every((op) => op.type === "say")).toBe(true);
  applyAiPlan(project, plan);
  expect(project.scenes).toEqual(before.scenes);

  const normalized = normalizePlan({
    summary: "补一幕",
    ops: [
      { type: "scene", name: "后院" },
      { type: "choice", scene: "后院", prompt: "只有一个", options: [{ text: "走" }] },
      { type: "nope" },
    ],
  });
  expect(normalized.ops).toEqual([{ type: "scene", name: "后院" }]);

  const empty = normalizePlan({ summary: "空的", ops: [{ type: "nope" }] });
  expect(empty.ops).toEqual([
    { type: "say", text: "模型没有给出可写入的步骤。可以换一种说法，或改用本地指令。" },
  ]);
});

test("接入方式按已保存的地址回显，密钥不会出现在错误文案里", () => {
  expect(matchAiPreset({ ...settings, baseUrl: "", model: "", apiKey: "" })).toBe("local");
  expect(
    matchAiPreset({
      ...settings,
      baseUrl: "https://api.deepseek.com/v1/",
      model: "deepseek-chat",
    }),
  ).toBe("deepseek");
  expect(matchAiPreset(settings)).toBe("custom");
  expect(scrubSecret("Authorization Bearer sk-secret-test-key 失败")).toContain("Bearer ***");
  expect(scrubSecret("用了 sk-secret-test-key")).not.toContain("sk-secret-test-key");
  expect(explainRequestError(new TypeError("Failed to fetch"), "失败")).toContain("连不上接口");
});

test("模型返回分段内容和超时会被转成可展示的方案或错误", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: [
                { type: "text", text: '{"summary":"加一场","ops":[{"type":"scene","name":"后院"}]}' },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  try {
    const plan = await requestAiPlan(story(), "新增场景 后院", settings);
    expect(plan.ops).toEqual([{ type: "scene", name: "后院" }]);
  } finally {
    globalThis.fetch = original;
  }

  globalThis.fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")),
      );
    });
  try {
    await expect(requestAiPlan(story(), "新增场景 后院", settings, undefined, { timeoutMs: 20 })).rejects.toThrow(
      /超时/,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("界面：AI 编排按指令写入新场景，变量面板仍可从侧栏打开", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await page.getByRole("button", { name: "AI编排工作区" }).click();
  await expect(page.getByTestId("ai-studio")).toBeVisible();
  await page.getByTestId("ai-prompt").fill("新增场景 侧廊测试\n侧廊测试设为结局 灯灭了");
  await page.getByTestId("ai-generate").click();
  await expect(page.getByTestId("ai-plan")).toContainText("侧廊测试");
  await page.getByTestId("ai-apply").click();
  await expect(
    page.locator(".scene-list-item").filter({ hasText: "侧廊测试" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "打开变量面板" }).click();
  await expect(page.getByRole("dialog")).toContainText("变量与状态");
  expect(errors).toEqual([]);
});

test("界面：结构体检只出报告，从当前场景接结局会先标出空场景", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await page.getByRole("button", { name: "AI编排工作区" }).click();
  await page.getByTestId("ai-review").click();
  await expect(page.getByTestId("ai-plan")).toContainText("结构体检");
  await expect(page.getByTestId("ai-apply")).toBeDisabled();
  await page.getByTestId("ai-discard").click();
  await expect(page.getByTestId("ai-plan")).toHaveCount(0);
  await page.getByTestId("ai-attach-ending").click();
  await expect(page.getByTestId("ai-plan")).toContainText("开场的结局");
  await expect(page.getByTestId("ai-check")).toContainText("没有视频片段");
  await page.getByTestId("ai-apply").click();
  await expect(
    page.locator(".scene-list-item").filter({ hasText: "开场的结局" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("空项目从 AI 磁贴新建后直接停在 AI 工作区", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("storycut.prototype.projects.v1", "[]");
  });
  await page.goto("/");
  await page.getByTestId("feature-tile-ai").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("项目名称").fill("AI 新项目");
  await dialog.getByRole("button", { name: /创建项目/ }).click();
  await expect(page.getByTestId("ai-studio")).toBeVisible();
  await page.getByTestId("ai-prompt").fill("新增场景 第一幕");
  await page.getByTestId("ai-generate").click();
  await page.getByTestId("ai-apply").click();
  await expect(page.getByLabel("场景名称", { exact: true })).toHaveValue("第一幕");
});

test("界面：保存过的接入方式会回显，路线报告在出方案后让开", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "storycut.prototype.ai.v1",
      JSON.stringify({
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        apiKey: "",
        imageModel: "",
        videoModel: "",
      }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await page.getByRole("button", { name: "AI编排工作区" }).click();
  await expect(page.getByTestId("ai-preset")).toHaveValue("deepseek");
  await page.getByLabel("用模型写方案").uncheck();
  await page.getByTestId("ai-routes").click();
  await expect(page.getByTestId("ai-route-report")).toBeVisible();
  await page.getByTestId("ai-prompt").fill("新增场景 侧屋");
  await page.getByTestId("ai-generate").click();
  await expect(page.getByTestId("ai-plan")).toContainText("侧屋");
  await expect(page.getByTestId("ai-route-report")).toHaveCount(0);
});
