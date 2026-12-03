import { PageHeader } from "../components/WebUi";

interface DeferredAdminPageProps {
  path: string;
}

export function DeferredAdminPage({ path }: DeferredAdminPageProps) {
  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="页面暂未启用">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>该工作台页面暂未启用</h1>
          <p className="summary">当前访问路径未配置独立管理视图，请返回总览或切换到已开放的工作台栏目。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <a className="primaryButton" href="/diaries">
            查看情绪记录
          </a>
        </div>
      </PageHeader>

      <div className="status">当前访问路径：{path}</div>

      <section className="panel" aria-label="启用说明">
        <h2>说明</h2>
        <p className="rdScopeFootnote">如需开通此路径的独立功能，请在确认业务范围与权限分配后再接入对应接口。</p>
      </section>
    </section>
  );
}
