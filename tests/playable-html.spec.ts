import { test, expect } from "@playwright/test";
import { blankScene, demoProject, newProject } from "../src/model";
import { buildPlayableHtml } from "../src/playableHtml";

test("可玩页面内嵌工程名、开始按钮和组合条件", () => {
  const project = newProject("夜路");
  const scene = blankScene(1);
  project.scenes.push(scene);
  project.entry = scene.id;
  project.variables.push({
    id: "var_trust",
    name: "信任",
    type: "number",
    initial: 1,
  });
  scene.choices.push({
    id: "ch_1",
    atMs: 1000,
    prompt: "怎么办",
    branches: [
      {
        id: "br_1",
        text: "留下",
        target: null,
        stay: true,
        condition: {
          all: [
            { variableId: "var_trust", op: "gte", value: 1 },
            { not: { variableId: "var_trust", op: "gt", value: 9 } },
          ],
        },
        actions: [],
      },
    ],
  });
  const html = buildPlayableHtml(project, {});
  expect(html).toContain("夜路");
  expect(html).toContain("开始");
  expect(html).toContain("留下");
  expect(html).toContain("var_trust");
  expect(html).not.toContain("</script><script");
  const demo = buildPlayableHtml(demoProject());
  expect(demo).toContain("示例影游");
});
