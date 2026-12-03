import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  ResearchMethodologyCheck,
  ResearchMethodologyConfig,
  ResearchMethodologyEvidence,
  ResearchMethodologyRegistry,
  ResearchMethodologySimulation,
  ResearchMethodologyVersion,
} from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";

const FREEZE_STATUS_LABELS: Record<string, string> = {
  draft_before_freeze: "草案待签字",
  pending_human_review: "待人工核对",
  frozen: "已签字冻结",
  blocked: "待补齐材料",
};

function freezeLabel(value?: string) {
  return FREEZE_STATUS_LABELS[value || ""] || value || "待核对";
}

export function ResearchMethodologyWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const canPackage = ["supervisor", "admin"].includes(actor?.role || "");
  const [config, setConfig] = useState<ResearchMethodologyConfig | null>(null);
  const [registry, setRegistry] = useState<ResearchMethodologyRegistry | null>(null);
  const [versions, setVersions] = useState<ResearchMethodologyVersion[]>([]);
  const [evidence, setEvidence] = useState<ResearchMethodologyEvidence>({ checks: [], simulations: [], packages: [] });
  const [latestCheck, setLatestCheck] = useState<ResearchMethodologyCheck | null>(null);
  const [latestSimulation, setLatestSimulation] = useState<ResearchMethodologySimulation | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("正在读取研究方法注册表...");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [nextConfig, nextRegistry, nextVersions, nextEvidence] = await Promise.all([
      safeHomeApi.getResearchMethodologyConfig(),
      safeHomeApi.getResearchMethodologyRegistry(),
      safeHomeApi.listResearchMethodologyVersions(),
      safeHomeApi.getResearchMethodologyEvidence(),
    ]);
    setConfig(nextConfig);
    setRegistry(nextRegistry);
    setVersions(nextVersions.items);
    setEvidence(nextEvidence);
    setStatus("研究方法与测量注册表已同步。");
  }, []);

  useEffect(() => {
    load().catch((error) => setStatus(formatSafeHomeError(error, "研究方法配置读取失败。")));
  }, [load]);

  async function runAction(label: string, action: () => Promise<void>) {
    setBusy(true);
    setStatus(`正在执行：${label}...`);
    try {
      await action();
      setStatus(`${label}已完成并已留存记录。`);
    } catch (error) {
      setStatus(formatSafeHomeError(error, `${label}失败，请核对账号权限。`));
    } finally {
      setBusy(false);
    }
  }

  const measures = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (registry?.measures || []).filter(
      (item) => !normalized || `${item.display_name} ${item.measure_id}`.toLowerCase().includes(normalized),
    );
  }, [query, registry]);

  const ninePoint = registry?.measures.find((item) => item.measure_id === "regulatory_focus_relationship_18");
  const latestVersion = versions[0];

  return (
    <section className="dashboardShell methodologyWorkbench researchNotebook" aria-label="研究方法与测量登记">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>研究方法与测量登记</h1>
          <p className="summary">
            统一管理研究问题定义、量表量尺口径、缺失值处理规范与分析前可行性仿真，为正式研究方案签字冻结准备完整证据包。
          </p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <span className="gateBadge gateBlocked">
            {config?.status === "draft_before_freeze" ? "待人工签字冻结" : "检查中"}
          </span>
        </div>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-researchmethodologyworkbench-1", label: "版本与仿真检查" },
          { id: "web-researchmethodologyworkbench-2", label: "测量与量尺登记" },
          { id: "web-researchmethodologyworkbench-3", label: "缺失值与待决项" },
        ]}
      />
      <div className="status" role="status" aria-live="polite">
        {status}
      </div>

      <div className="metricGrid" aria-label="方法准备概况">
        <article className="metricCard">
          <span>登记测量工具</span>
          <strong>{registry?.measures.length || 0}</strong>
        </article>
        <article className="metricCard">
          <span>结构检查记录</span>
          <strong>{evidence.checks.length}</strong>
        </article>
        <article className="metricCard">
          <span>合成仿真记录</span>
          <strong>{evidence.simulations.length}</strong>
        </article>
        <article className="metricCard">
          <span>待签字阻断项</span>
          <strong>{config?.unresolved_blocker_count ?? "—"}</strong>
        </article>
      </div>

      <div className="methodologyColumns" id="web-researchmethodologyworkbench-1" tabIndex={-1}>
        <section className="panel" aria-label="版本与结构检查">
          <div className="panelHeading">
            <div>
              <h2>版本同步与可行性检查</h2>
              <p className="rdScopeFootnote">依次完成版本同步、结构完整性检查、合成数据仿真，并打包生成待签字材料。</p>
            </div>
            {isAdmin ? (
              <button
                className="secondaryButton"
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction("同步研究方法版本", async () => {
                    await safeHomeApi.syncResearchMethodologyRegistry();
                    await load();
                  })
                }
              >
                同步版本
              </button>
            ) : null}
          </div>
          {latestVersion ? (
            <div className="versionPlate">
              <strong>当前版本：{latestVersion.version}</strong>
              <code>校验码 {latestVersion.registry_hash.slice(0, 12)}</code>
              <span>{freezeLabel(latestVersion.status)}</span>
            </div>
          ) : (
            <p className="emptyState">请先由管理员同步研究方法注册表后，再运行结构检查与合成仿真。</p>
          )}
          <div className="methodologyActions">
            <button
              className="primaryButton"
              type="button"
              disabled={busy || !latestVersion || !config?.workbench_enabled}
              onClick={() =>
                void runAction("结构完整性检查", async () => {
                  const result = await safeHomeApi.runResearchMethodologyChecks(latestVersion?.id);
                  setLatestCheck(result);
                  await load();
                })
              }
            >
              运行结构检查
            </button>
            <button
              className="secondaryButton"
              type="button"
              disabled={busy || !latestVersion || !config?.workbench_enabled}
              onClick={() =>
                void runAction("合成可行性仿真", async () => {
                  const result = await safeHomeApi.runResearchMethodologySimulation(latestVersion?.id);
                  setLatestSimulation(result);
                  await load();
                })
              }
            >
              运行合成仿真
            </button>
            {canPackage ? (
              <button
                className="secondaryButton"
                type="button"
                disabled={busy || evidence.checks.length === 0 || evidence.simulations.length === 0}
                onClick={() =>
                  void runAction("生成待签字证据包", async () => {
                    await safeHomeApi.createResearchMethodologyEvidencePackage(latestVersion?.id);
                    await load();
                  })
                }
              >
                打包待签字材料
              </button>
            ) : null}
          </div>
          <div className="methodologyEvidenceGrid">
            <div>
              <strong>{latestCheck ? (latestCheck.hard_check_passed ? "已通过" : "有待修项") : evidence.checks.length ? "已留存" : "待运行"}</strong>
              <span>结构检查</span>
            </div>
            <div>
              <strong>{latestSimulation?.metrics.contains_real_data === false || evidence.simulations.length ? "合成样本" : "待运行"}</strong>
              <span>仿真口径</span>
            </div>
            <div>
              <strong>{evidence.packages.length} 份</strong>
              <span>待签字材料包</span>
            </div>
          </div>
        </section>

        <section className="panel" aria-label="研究问题与报告规范">
          <div className="panelHeading">
            <div>
              <h2>五条核心研究主线</h2>
            </div>
          </div>
          <ol className="methodologyQuestionList">
            {(registry?.product_lines || []).map((item) => (
              <li key={item.id}>
                <strong>{item.primary_question}</strong>
                <span>解读约束：{item.prohibited_interpretation}</span>
              </li>
            ))}
          </ol>
          <h3 className="sectionSubheading">参考报告规范</h3>
          <div className="standardChips">
            {(registry?.reporting_standards || []).map((item) => (
              <a key={item.id} href={item.official_url} target="_blank" rel="noreferrer">
                <strong>{item.id}</strong>
                <span>{item.status}</span>
              </a>
            ))}
          </div>
        </section>
      </div>

      <section className="panel" aria-label="测量登记" id="web-researchmethodologyworkbench-2" tabIndex={-1}>
        <div className="panelHeading">
          <div>
            <h2>测量工具与量尺口径登记（{registry?.measures.length || 0} 项）</h2>
          </div>
          <label className="methodologySearch">
            <span>检索测量工具</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入量表名称" />
          </label>
        </div>
        <div className="scoreSeparationNotice">
          <div>
            <strong>九点原始量尺</strong>
            <span>1 至 9 分（原始作答留存）</span>
          </div>
          <span aria-hidden="true">→</span>
          <div>
            <strong>五点兼容换算</strong>
            <span>1 至 5 分（模型输入分列保存）</span>
          </div>
          <p>{ninePoint ? "两种计分口径分字段独立存储，报告与导出表格均明确标注量尺。" : "正在读取量尺映射说明。"}</p>
        </div>
        <div className="measureTableWrap">
          <table className="methodologyTable">
            <thead>
              <tr>
                <th>测量名称</th>
                <th>题目数</th>
                <th>核对状态</th>
                <th>冻结状态</th>
              </tr>
            </thead>
            <tbody>
              {measures.map((item) => (
                <tr key={item.measure_id}>
                  <td>
                    <strong>{item.display_name}</strong>
                  </td>
                  <td>{item.item_count} 题</td>
                  <td>{String(item.review_status || "待核对")}</td>
                  <td>
                    <span className="gateBadge gateBlocked">{freezeLabel(item.freeze_status)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="methodologyColumns compact" id="web-researchmethodologyworkbench-3" tabIndex={-1}>
        <section className="panel">
          <h2>缺失值与纵向分析规范</h2>
          <p>严格区分未暴露、未开始、中途退出、技术失败、主动撤回与随访失联；不做默认填零或简单均值插补。</p>
        </section>
        <section className="panel">
          <h2>冻结前待确认事项</h2>
          <ul className="blockerList">
            {(registry?.unresolved_blockers || []).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
