import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { UXGovernanceWorkbench } from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { safeHomeApi } from "../services/safehomeApi";

const GATE_LABELS: Record<string, string> = {
  touch_target: "触控目标尺寸",
  contrast: "文字与界面对比度",
  focus_visible: "键盘焦点可见性",
  accessible_name: "无障碍语义名称",
  heading_order: "标题层级结构",
  form_association: "表单标签关联",
  horizontal_overflow: "窄屏横向溢出",
  reduced_motion: "减弱动效偏好适配",
};

const HUMAN_EVIDENCE_LABELS: Record<string, string> = {
  large_text: "大字号阅读适配",
  screen_reader: "读屏软件朗读核验",
  wechat_embedded_browser: "微信内置浏览器兼容",
  android_ios: "安卓与苹果真机实测",
  formative_cognitive_interviews: "用户理解与可用性访谈",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "体验检查清单暂时无法读取，请稍后重试。";
}

export function ExperienceGovernanceWorkbench() {
  const actor = getStoredAuthUser();
  const canPackage = actor?.role === "admin" || actor?.role === "supervisor";
  const [data, setData] = useState<UXGovernanceWorkbench | null>(null);
  const [status, setStatus] = useState("正在读取页面覆盖统计与无障碍检查项…");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await safeHomeApi.getUXGovernanceWorkbench();
    setData(next);
    setStatus("已刷新小程序与网页端体验覆盖及无障碍门禁清单。");
  }, []);

  useEffect(() => {
    load().catch((error) => setStatus(messageOf(error)));
  }, [load]);

  const counts = useMemo(() => {
    const pages = data?.registry.pages || [];
    return {
      mini: pages.filter((item) => item.platform === "miniprogram").length,
      web: pages.filter((item) => item.platform === "web").length,
      draft: pages.filter((item) => item.draft_required).length,
      sensitive: pages.filter((item) => item.sensitivity === "high" || item.sensitivity === "critical").length,
    };
  }, [data]);

  async function packageEvidence() {
    setBusy(true);
    setStatus("正在生成体验核查归档包…");
    try {
      await safeHomeApi.createUXEvidencePackage();
      await load();
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dashboardShell uxGovernance governanceDesk" aria-label="体验与无障碍">
      <PageHeader className="dashboardHeader uxGovernanceHeader">
        <div>
          <h1>体验与无障碍</h1>
          <p className="summary">核查小程序与网页端页面覆盖、草稿防丢策略、8 项无障碍自动门禁与真机人工验收进度。</p>
        </div>
        <span className="gateBadge gateBlocked">真机与人工验收待补齐</span>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-experiencegovernanceworkbench-1", label: "双端导航结构" },
          { id: "web-experiencegovernanceworkbench-2", label: "无障碍检查项" },
          { id: "web-experiencegovernanceworkbench-3", label: "真机与人工核验" },
        ]}
      />

      <div className="status" role="status" aria-live="polite">{status}</div>

      <div className="uxMetricStrip" aria-label="体验覆盖统计">
        <article><strong>{counts.mini}</strong><span>小程序页面</span></article>
        <article><strong>{counts.web}</strong><span>网页端路由</span></article>
        <article><strong>{counts.draft}</strong><span>开启草稿保护</span></article>
        <article><strong>{counts.sensitive}</strong><span>高敏感内容页</span></article>
      </div>

      <div className="uxWorkbenchGrid" id="web-experiencegovernanceworkbench-1" tabIndex={-1}>
        <section className="panel" aria-labelledby="participant-ia-title">
          <h2 id="participant-ia-title">参与者主要入口</h2>
          <ol className="uxPathList">
            {(data?.registry.participant_information_architecture || ["记录", "练习", "了解自己", "人工支持"]).map((label, index) => (
              <li key={label}><span>{index + 1}</span><strong>{label}</strong></li>
            ))}
          </ol>
          <p className="rdScopeFootnote">保持核心动线稳定清晰，降低高频育儿场景下的查找负担。</p>
        </section>

        <section className="panel" aria-labelledby="researcher-ia-title">
          <h2 id="researcher-ia-title">研究者工作台分组</h2>
          <div className="workspaceChipList">
            {(data?.registry.researcher_information_architecture || []).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          <p className="rdScopeFootnote">按待处理、参与者、内容、研究与导出、系统状态五组组织，保留全部深链直达。</p>
        </section>
      </div>

      <section className="panel" aria-labelledby="gate-title" id="web-experiencegovernanceworkbench-2" tabIndex={-1}>
        <div className="panelHeading">
          <h2 id="gate-title">8 项自动化无障碍门禁</h2>
          <span>累计留档 {data?.audit_runs.length || 0} 次</span>
        </div>
        <div className="uxGateGrid">
          {(data?.registry.automated_gates || Object.keys(GATE_LABELS)).map((gate) => (
            <article key={gate}>
              <span aria-hidden="true">✓</span>
              <div>
                <strong>{GATE_LABELS[gate] || gate}</strong>
                <small>自动脚本校验配合人工抽检</small>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel" aria-labelledby="external-title" id="web-experiencegovernanceworkbench-3" tabIndex={-1}>
        <div className="panelHeading">
          <h2 id="external-title">真机与人工可用性核验项</h2>
          {canPackage ? (
            <button className="secondaryButton" type="button" disabled={busy} onClick={() => void packageEvidence()}>
              生成体验核对包
            </button>
          ) : null}
        </div>
        <div className="externalGateList">
          {(data?.external_gates || []).map((item) => (
            <article key={item.gate}>
              <strong>{HUMAN_EVIDENCE_LABELS[item.gate] || item.gate}</strong>
              <span>待人工记录</span>
            </article>
          ))}
        </div>
        <details className="rdExportHistoryDrawer">
          <summary>查看体验归档说明</summary>
          <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
            体验核对包仅汇总页面覆盖率与检查项通过状态，不包含访谈原话或参与者个人信息；大字号、读屏与双端真机测试需在发布前由人工补齐记录。
          </p>
        </details>
      </section>
    </section>
  );
}
