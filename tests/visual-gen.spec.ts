import { test, expect } from "@playwright/test";
import {
  b64ToBlob,
  createVisualFile,
  readJobStatus,
  readMedia,
  readVideoJob,
  visualApiReady,
} from "../src/visualGen";
import type { AiSettings } from "../src/aiPlan";

const local: AiSettings = {
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "qwen2.5",
  apiKey: "",
  imageModel: "",
  videoModel: "",
};

test("出图结果可以读出 base64、地址或顶层字段", () => {
  expect(readMedia({ data: [{ b64_json: "aGVsbG8=" }] })).toEqual({
    b64: "aGVsbG8=",
  });
  expect(readMedia({ data: [{ url: "https://example.test/a.png" }] })).toEqual({
    url: "https://example.test/a.png",
  });
  expect(readMedia({ url: "data:image/png;base64,aGVsbG8=" })).toEqual({
    url: "data:image/png;base64,aGVsbG8=",
  });
  expect(readMedia({})).toBeNull();
  expect(visualApiReady(local)).toBe(true);
  expect(visualApiReady({ ...local, baseUrl: "" })).toBe(false);
});

test("视频任务读出多种 id，base64 能还原成文件内容", () => {
  expect(readVideoJob({ id: "vid_1", status: "queued" })).toBe("vid_1");
  expect(readVideoJob({ task_id: "task_9" })).toBe("task_9");
  expect(readVideoJob({ data: [{ url: "https://example.test/a.mp4" }] })).toBeNull();
  expect(readJobStatus({ status: "succeeded" })).toBe("completed");
  expect(readJobStatus({ status: "failed" })).toBe("failed");
  const blob = b64ToBlob(btoa("png"), "image/png");
  expect(blob.size).toBe(3);
  expect(blob.type).toBe("image/png");
});

test("出图：本地接口可不填密钥，首次失败后会去掉 response_format 再试", async () => {
  const original = globalThis.fetch;
  const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const png = btoa("png");
  globalThis.fetch = async (input, init) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url: String(input), body });
    const auth = new Headers(init?.headers).get("Authorization");
    expect(auth).toBeNull();
    if (calls.length === 1) return new Response("no b64", { status: 400 });
    return new Response(JSON.stringify({ data: [{ b64_json: png }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const file = await createVisualFile("雾中的旅馆门口", "image", local);
    expect(file.name).toMatch(/^画面-.*\.png$/);
    expect(await file.text()).toBe("png");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body?.response_format).toBe("b64_json");
    expect(calls[1]?.body?.response_format).toBeUndefined();
  } finally {
    globalThis.fetch = original;
  }
});

test("出视频：queued 之后 succeeded 即可取回文件；取消会停掉轮询", async () => {
  const original = globalThis.fetch;
  const bytes = new Uint8Array([0, 1, 2, 3]);
  let polls = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/videos") && !url.endsWith("/videos/vid_1") && !url.includes("/content")) {
      return new Response(JSON.stringify({ id: "vid_1", status: "queued" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("/videos/vid_1")) {
      polls += 1;
      return new Response(JSON.stringify({ id: "vid_1", status: "succeeded" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("/content")) {
      return new Response(bytes, { status: 200, headers: { "Content-Type": "video/mp4" } });
    }
    return new Response("missing", { status: 404 });
  };
  try {
    const file = await createVisualFile("走廊里的灯一闪", "video", { ...local, apiKey: "sk-test" }, { pollMs: 0 });
    expect(file.name).toMatch(/^视频-.*\.mp4$/);
    expect(file.size).toBe(4);
    expect(polls).toBeGreaterThan(0);
  } finally {
    globalThis.fetch = original;
  }

  const controller = new AbortController();
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith("/videos")) {
      return new Response(JSON.stringify({ id: "vid_hang", status: "queued" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    });
  };
  try {
    const pending = createVisualFile("一直在转", "video", local, {
      signal: controller.signal,
      pollMs: 20,
    });
    controller.abort("cancel");
    await expect(pending).rejects.toThrow(/已取消|AbortError|The operation was aborted/);
  } finally {
    globalThis.fetch = original;
  }
});

test("预览下方有一句话生成画面和视频的入口", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "打开演示项目", exact: true }).click();
  await expect(page.getByTestId("visual-prompt")).toBeVisible();
  await expect(page.getByTestId("visual-still")).toBeVisible();
  await expect(page.getByTestId("visual-video")).toBeVisible();
  await page.getByTestId("visual-still").click();
  await expect(page.locator(".toast")).toContainText("先写一句");
  await page.getByTestId("visual-prompt").fill("旅馆门口的雾");
  await page.getByTestId("visual-still").click();
  await expect(page.locator(".toast")).toContainText("先在 AI 编排里填好接口地址");
  await expect(page.getByTestId("visual-setup")).toBeVisible();
  await page.getByTestId("visual-setup").click();
  await expect(page.getByTestId("ai-studio")).toBeVisible();
});
