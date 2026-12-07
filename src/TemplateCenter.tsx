import { useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, LayoutGrid, Search, X } from "lucide-react";
import type { Project } from "./model";

/**
 * 模板中心独立视图（剪映首页式入口）。
 *
 * 只负责“浏览 / 搜索 / 空态”这一层视图，模板卡片的渲染、使用与删除全部由
 * App 注入（`renderCard` 复用既有的 `templateCard`，行为与首页完全一致），
 * 因此本组件不持有模板数据、不写存储、不复制任何持久化逻辑。
 */
export default function TemplateCenter({
  templates,
  renderCard,
  onBack,
}: {
  templates: Project[];
  renderCard: (t: Project) => ReactNode;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  // 按模板名子串过滤，忽略大小写与首尾空格。
  const keyword = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      keyword
        ? templates.filter((t) => t.name.toLowerCase().includes(keyword))
        : templates,
    [templates, keyword],
  );
  const hasTemplates = templates.length > 0;
  return (
    <main className="home-main template-center">
      <header className="template-center-header">
        <button
          className="icon-btn"
          data-testid="template-center-back"
          aria-label="返回首页"
          onClick={onBack}
        >
          <ArrowLeft size={17} />
        </button>
        <div className="template-center-title">
          <h1>
            模板中心
            <span className="template-count">{templates.length}</span>
          </h1>
          <p>复用整个项目：素材、场景与变量一起带走</p>
        </div>
      </header>
      {hasTemplates && (
        <div className="template-search">
          <Search size={15} />
          <input
            data-testid="template-center-search"
            aria-label="搜索模板"
            placeholder="搜索模板…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="template-search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery("")}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {!hasTemplates ? (
        <div className="home-empty template-empty">
          <span className="home-empty-icon">
            <LayoutGrid size={26} />
          </span>
          <strong>还没有模板</strong>
          <p>
            在编辑器顶栏或项目卡片上点「存为模板」，把一个完整的项目（素材、场景、变量）沉淀为可复用的起点。
          </p>
          <button className="primary" onClick={onBack}>
            <ArrowLeft size={16} />
            返回首页
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="home-empty template-empty">
          <span className="home-empty-icon">
            <Search size={24} />
          </span>
          <strong>没有匹配的模板</strong>
          <p>换个关键词试试，或清空搜索查看全部模板。</p>
        </div>
      ) : (
        <div className="project-grid">{filtered.map(renderCard)}</div>
      )}
    </main>
  );
}
