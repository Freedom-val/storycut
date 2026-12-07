import { Field } from "./Fields";
import { loadEndingRecords } from "./storage";
import HomeMapEditor from "./HomeMapEditor";
import { type HomeConfig, type Project } from "./model";

/**
 * 影游首页编辑视图（§3.2⑥，图像映射是唯一形态）：映射画布（三画布 tab：
 * 首页热区 / 读档面板 / 设置面板，共用魔棒与手动框选工具）+ 标题区共享字段
 * （标题 / 副标题 / 署名 / 背景音乐 / logo / 警告文本）+ 存档与检查点开关 +
 * 图鉴登记摘要条。所有修改走 edit()（进撤销历史，与 Inspector 同粒度）。
 */
export default function HomeEditor({
  project,
  edit,
  notify,
}: {
  project: Project;
  edit: (fn: (p: Project) => void) => void;
  notify: (text: string) => void;
}) {
  const home = project.home;
  if (!home)
    return (
      <section className="home-editor panel" data-testid="home-editor">
        <div className="panel-heading">
          <span>影游首页</span>
        </div>
        <div className="home-editor-empty">
          <p>
            本项目尚未启用影游首页。启用后，试玩将先进入首页外壳（底图 / 热区 /
            前导页），由「开始游戏」热区进入口场景；未配置则保持现状直接试玩。
          </p>
          <button
            className="primary"
            data-testid="home-enable"
            onClick={() =>
              edit((p) => {
                // 图像映射唯一形态：启用即空的映射首页（进画布上传底图后框选）。
                p.home = { title: p.name };
              })
            }
          >
            启用影游首页
          </button>
        </div>
      </section>
    );
  const patchHome = (fn: (h: HomeConfig) => void) =>
    edit((p) => {
      if (p.home) fn(p.home);
    });
  return (
    <section className="home-editor panel" data-testid="home-editor">
      <div className="panel-heading">
        <span>
          <span className="local-dot" />
          影游首页 <b>{project.name}</b>
        </span>
        <button
          className="text-btn"
          data-testid="home-disable"
          onClick={() => edit((p) => { delete p.home; })}
        >
          停用首页
        </button>
      </div>
      <div className="home-editor-body">
        {/* 图鉴登记摘要条（二期 §3.2③，只读）：登记 N 个结局 + 本机达成进度。 */}
        <div className="home-gallery-summary" data-testid="home-gallery-summary">
          图鉴登记：本项目已登记{" "}
          <b>
            {
              project.scenes.filter(
                (s) => s.completion.type === "ending" && s.completion.gallery,
              ).length
            }{" "}
            个结局
          </b>{" "}
          · 预计图鉴{" "}
          <b>
            {
              loadEndingRecords().filter(
                (r) =>
                  r.projectId === project.id &&
                  project.scenes.some(
                    (s) =>
                      s.id === r.sceneId &&
                      s.completion.type === "ending" &&
                      s.completion.gallery,
                  ),
              ).length
            }
            /
            {
              project.scenes.filter(
                (s) => s.completion.type === "ending" && s.completion.gallery,
              ).length
            }
          </b>{" "}
          <small>（读本机达成记录，仅供创作者参考）</small>
        </div>
        {/* 映射画布：首页热区 / 读档面板 / 设置面板三 tab（底图 + 框选 + 属性）。 */}
        <HomeMapEditor
          project={project}
          home={home}
          patchHome={patchHome}
          edit={edit}
          notify={notify}
        />
        <fieldset className="home-editor-block">
          <legend>标题区</legend>
          <div className="home-editor-grid">
            <Field label="首页标题">
              <input
                aria-label="首页标题"
                value={home.title ?? ""}
                placeholder={`缺省：${project.name}`}
                maxLength={40}
                onChange={(e) =>
                  patchHome((h) => {
                    h.title = e.target.value || undefined;
                  })
                }
              />
            </Field>
            <Field label="副标题">
              <input
                aria-label="首页副标题"
                value={home.subtitle ?? ""}
                maxLength={40}
                onChange={(e) =>
                  patchHome((h) => {
                    h.subtitle = e.target.value || undefined;
                  })
                }
              />
            </Field>
            <Field label="署名">
              <input
                aria-label="首页署名"
                value={home.author ?? ""}
                maxLength={40}
                onChange={(e) =>
                  patchHome((h) => {
                    h.author = e.target.value || undefined;
                  })
                }
              />
            </Field>
            <Field label="背景音乐（音频素材，循环播放）">
              <select
                aria-label="背景音乐素材"
                value={home.musicAssetId ?? ""}
                onChange={(e) =>
                  patchHome((h) => {
                    h.musicAssetId = e.target.value || null;
                  })
                }
              >
                <option value="">无</option>
                {project.assets
                  .filter((a) => a.type === "audio")
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="logo 前导页文本">
              <input
                aria-label="logo 前导页文本"
                value={home.logoText ?? ""}
                placeholder="缺省无 logo 页"
                maxLength={40}
                onChange={(e) =>
                  patchHome((h) => {
                    h.logoText = e.target.value || null;
                  })
                }
              />
            </Field>
            <Field label="内容警告文本">
              <textarea
                aria-label="内容警告文本"
                value={home.warning ?? ""}
                placeholder="缺省无警告页"
                rows={2}
                maxLength={120}
                onChange={(e) =>
                  patchHome((h) => {
                    h.warning = e.target.value || null;
                  })
                }
              />
            </Field>
          </div>
        </fieldset>
        <fieldset className="home-editor-block">
          <legend>存档与检查点</legend>
          <label className="home-checkpoint-line" data-testid="home-checkpoint-line">
            <input
              type="checkbox"
              data-testid="home-checkpoint"
              checked={Boolean(home.checkpoint)}
              onChange={(e) =>
                patchHome((h) => {
                  h.checkpoint = e.target.checked || undefined;
                })
              }
            />
            场景进入时自动存档（检查点）
          </label>
          <small className="muted">
            开启后每次场景进入静默覆盖检查点槽（不占用手动 3 槽），玩家在结局页可「回检查点重试」。
          </small>
        </fieldset>
      </div>
    </section>
  );
}
