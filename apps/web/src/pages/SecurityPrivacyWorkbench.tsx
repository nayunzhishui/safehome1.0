import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { IdentityMergeWorkflow, SecurityAuthorizationOperation, SecurityWorkbench } from "../../../../shared/types/api";
import { getStoredAuthUser } from "../services/authState";
import { safeHomeApi } from "../services/safehomeApi";
import { displayActorRole } from "../utils/displayLabels";

const ACTION_LABELS: Record<string, string> = {
  all: "全部动作",
  create: "新建",
  read: "查看",
  update: "修改",
  send: "发送",
  export: "导出",
  delete: "删除",
};

const MERGE_STATUS_LABELS: Record<string, string> = {
  candidate: "待人工确认",
  confirmed: "待执行合并",
  executed: "已执行合并",
  verified: "已核对完成",
  rolled_back: "已撤销恢复",
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: "高危",
  high: "较高",
  medium: "中等",
  low: "一般",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "安全与隐私核查数据暂时无法读取，请稍后重试。";
}

function statusLabel(status: string): string {
  return ({
    passed: "通过",
    failed: "未通过",
    evidence_pending: "待外部核验",
    open: "待处理",
    resolved: "已处理",
  } as Record<string, string>)[status] || status;
}

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("zh-CN");
}

export function SecurityPrivacyWorkbench() {
  const actor = getStoredAuthUser();
  const isAdmin = actor?.role === "admin";
  const [data, setData] = useState<SecurityWorkbench | null>(null);
  const [query, setQuery] = useState("");
  const [action, setAction] = useState("all");
  const [status, setStatus] = useState("正在读取安全扫描、权限矩阵与事件记录…");
  const [busy, setBusy] = useState(false);
  const [mergeSource, setMergeSource] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [mergeReason, setMergeReason] = useState("identity_conflict");
  const [mergeWorkflow, setMergeWorkflow] = useState<IdentityMergeWorkflow | null>(null);
  const [mergeMessage, setMergeMessage] = useState("");

  const load = useCallback(async () => {
    const next = await safeHomeApi.getSecurityWorkbench();
    setData(next);
    setStatus("已同步最新的安全配置扫描与全接口权限清单。");
  }, []);

  useEffect(() => {
    load().catch((error) => setStatus(messageOf(error)));
  }, [load]);

  const operations = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (data?.registry.authorization_matrix || []).filter((item) => {
      const matchesAction = action === "all" || item.action === action;
      const haystack = `${item.method} ${item.path} ${item.object_type} ${item.allowed_roles.join(" ")}`.toLowerCase();
      return matchesAction && (!normalized || haystack.includes(normalized));
    });
  }, [action, data, query]);

  async function runScan() {
    setBusy(true);
    setStatus("正在运行本地配置与供应链扫描…");
    try {
      const result = await safeHomeApi.runSecurityScan();
      setStatus(
        result.hard_checks_passed
          ? "本地安全硬检项已通过，外部环境与人工复核仍按上线流程单独记录。"
          : `本次扫描发现 ${result.blockers.length} 项待处理阻断项。`,
      );
      await load();
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  async function resolveEvent(id: string) {
    setBusy(true);
    try {
      await safeHomeApi.resolveSecurityEvent(id);
      await load();
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  async function createMergeCandidate() {
    if (!mergeSource.trim() || !mergeTarget.trim()) {
      setMergeMessage("请填写来源账号编号和保留账号编号。");
      return;
    }
    setBusy(true);
    setMergeMessage("正在生成只读预览…");
    try {
      const workflow = await safeHomeApi.createIdentityMergeCandidate({
        source_user_id: mergeSource.trim(),
        target_user_id: mergeTarget.trim(),
        reason_code: mergeReason,
        idempotency_key: `identity-merge-${mergeSource.trim()}-${mergeTarget.trim()}`,
      });
      setMergeWorkflow(workflow);
      setMergeMessage("合并候选已建立，请核对迁移数量后再依次确认与执行。");
    } catch (error) {
      setMergeMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  async function actOnMerge(nextAction: "confirm" | "execute" | "verify" | "rollback") {
    if (!mergeWorkflow) return;
    const actionLabel = ({
      confirm: "人工确认",
      execute: "执行合并",
      verify: "核对结果",
      rollback: "撤销合并",
    } as const)[nextAction];
    if ((nextAction === "execute" || nextAction === "rollback") && !window.confirm(`确认${actionLabel}？系统会完整保留操作日志与来源记录。`)) {
      return;
    }
    setBusy(true);
    setMergeMessage(`正在${actionLabel}…`);
    try {
      const workflow = await safeHomeApi.actOnIdentityMerge(
        mergeWorkflow.id,
        nextAction,
        mergeWorkflow.version,
        `identity-merge-${nextAction}-${mergeWorkflow.id}`,
      );
      setMergeWorkflow(workflow);
      setMergeMessage(`${actionLabel}已完成，当前状态：${MERGE_STATUS_LABELS[workflow.status] || workflow.status}。`);
    } catch (error) {
      setMergeMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  const registry = data?.registry;
  const latestRun = data?.runs[0] as { status?: string; summary?: { checks?: Array<{ id: string; status: string; severity: string }> } } | undefined;
  const openEvents = (data?.events || []).filter((item) => item.status === "open");
  const bypassCount = registry?.authorization_summary.showcase_bypass_operation_count ?? 0;

  return (
    <section className="dashboardShell securityWorkbench governanceDesk" aria-label="安全与隐私防护">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>安全与隐私防护</h1>
          <p className="summary">核查全站接口权限分配、配置安全扫描、参与者账号冲突合并与异常事件处置记录。</p>
        </div>
        <span className={`gateBadge ${bypassCount > 0 ? "gateBlocked" : "gatePassed"}`}>
          {bypassCount > 0 ? "正式上线前待闭环权限复核" : "权限核查正常"}
        </span>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-securityprivacyworkbench-1", label: "核查概览" },
          { id: "web-securityprivacyworkbench-2", label: "配置与威胁" },
          { id: "web-securityprivacyworkbench-3", label: "接口权限表" },
          { id: "web-securityprivacyworkbench-4", label: "账号冲突合并" },
          { id: "web-securityprivacyworkbench-5", label: "安全事件" },
        ]}
      />
      <div className="status" role="status" aria-live="polite">{status}</div>

      <section className="securityBoundary" aria-label="权限核查概览" id="web-securityprivacyworkbench-1" tabIndex={-1}>
        <div>
          <h2>接口与权限核查摘要</h2>
          <p>{registry?.temporary_showcase_exception.stop_condition || "上线前需确认所有展示型临时放行已关闭并复跑全量接口权限核验。"}</p>
        </div>
        <dl className="aiQaFacts">
          <div><dt>受管接口数</dt><dd>{registry?.authorization_summary.operation_count ?? "—"}</dd></div>
          <div><dt>展示例外项</dt><dd>{bypassCount}</dd></div>
          <div><dt>外部模型调用</dt><dd>关闭</dd></div>
          <div><dt>自动放行</dt><dd>关闭</dd></div>
        </dl>
      </section>

      <div className="securitySummaryGrid">
        <article className="panel">
          <strong>{registry?.asset_inventory.length ?? "—"}</strong>
          <h3>数据资产类别</h3>
          <p>覆盖账号、量表、情绪记录、消息、导出、备份等全链路处理与删除规则。</p>
        </article>
        <article className="panel">
          <strong>{(registry?.web_miniprogram_threats.length || 0) + (registry?.ai_threats.length || 0)}</strong>
          <h3>已登记风险点</h3>
          <p>逐项登记防护措施、检测方式、责任角色与待关注残余风险。</p>
        </article>
        <article className="panel">
          <strong>{data?.deletion_verifications.length ?? 0}</strong>
          <h3>删除核验记录</h3>
          <p>删除申请执行后自动校验关联业务记录归零或完成去识别匿名化。</p>
        </article>
        <article className="panel">
          <strong>{openEvents.length}</strong>
          <h3>待处理安全事件</h3>
          <p>记录异常登录、账号停用与安全策略动作的必要审计元数据。</p>
        </article>
      </div>

      <div className="securityColumns" id="web-securityprivacyworkbench-2" tabIndex={-1}>
        <section className="panel" aria-label="配置与供应链扫描">
          <div className="panelHeading">
            <h2>配置与供应链扫描</h2>
            {isAdmin ? (
              <button
                className="primaryButton"
                type="button"
                disabled={busy || !data?.scan_execution_enabled}
                onClick={() => void runScan()}
              >
                运行本地扫描
              </button>
            ) : null}
          </div>
          <div className="securityCheckList">
            {(latestRun?.summary?.checks || registry?.automated_scans.map((id) => ({ id, status: "待运行", severity: "常规检查" })) || []).map((item) => (
              <div key={item.id}>
                <strong>{item.id}</strong>
                <span>{statusLabel(item.status)}</span>
                <small>{SEVERITY_LABELS[item.severity] || item.severity}</small>
              </div>
            ))}
          </div>
        </section>

        <section className="panel" aria-label="关键风险清单">
          <div className="panelHeading">
            <h2>关键风险与防护清单</h2>
          </div>
          <div className="threatList">
            {[...(registry?.web_miniprogram_threats || []), ...(registry?.ai_threats || [])].map((item) => (
              <article key={item.id}>
                <div>
                  <strong>{item.id}</strong>
                  <span>{item.owner}</span>
                </div>
                <p>{item.mitigation}</p>
                <small>待关注项：{item.residual_risk}</small>
              </article>
            ))}
          </div>
        </section>
      </div>

      <section className="panel" aria-label="全接口权限表" id="web-securityprivacyworkbench-3" tabIndex={-1}>
        <div className="panelHeading">
          <h2>全接口对象权限表</h2>
          <span>{operations.length} 项接口</span>
        </div>
        <div className="securityFilters">
          <label>
            <span>搜索路径、对象或角色</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入路径关键词或角色名称" />
          </label>
          <label>
            <span>操作类型</span>
            <select value={action} onChange={(event) => setAction(event.target.value)}>
              {Object.entries(ACTION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="tableScroller" tabIndex={0} aria-label="接口权限表，可横向滚动">
          <table className="securityMatrix">
            <thead>
              <tr>
                <th>请求路径</th>
                <th>业务对象与操作</th>
                <th>允许角色</th>
                <th>数据范围</th>
                <th>防重复提交</th>
              </tr>
            </thead>
            <tbody>
              {operations.map((item: SecurityAuthorizationOperation) => (
                <tr key={item.operation_id}>
                  <td><strong>{item.method}</strong> <code>{item.path}</code></td>
                  <td>{item.object_type}（{ACTION_LABELS[item.action] || item.action}）</td>
                  <td>{item.allowed_roles.map(displayActorRole).join("、")}</td>
                  <td>{item.object_scope}</td>
                  <td>{item.idempotency.required ? "必须" : item.idempotency.supported ? "支持" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel" aria-label="参与者账号冲突合并" id="web-securityprivacyworkbench-4" tabIndex={-1}>
        <div className="panelHeading">
          <h2>参与者账号冲突合并</h2>
          <span className="gateBadge gateBlocked">仅管理员可操作</span>
        </div>
        <p className="rdScopeFootnote">用于处理同一位家长或学生因重复登录产生的两个参与者账号，执行前仅预览迁移条数，并支持窗口期内撤销。</p>
        {isAdmin ? (
          <>
            <div className="securityFilters" style={{ marginTop: 12 }}>
              <label>
                <span>来源账号编号</span>
                <input value={mergeSource} onChange={(event) => setMergeSource(event.target.value)} placeholder="将被停用的参与者账号编号" />
              </label>
              <label>
                <span>保留账号编号</span>
                <input value={mergeTarget} onChange={(event) => setMergeTarget(event.target.value)} placeholder="继续使用的参与者账号编号" />
              </label>
              <label>
                <span>合并原因</span>
                <select value={mergeReason} onChange={(event) => setMergeReason(event.target.value)}>
                  <option value="identity_conflict">快捷登录身份冲突</option>
                  <option value="duplicate_participant_account">重复参与者账号</option>
                  <option value="manual_recovery">人工核对恢复</option>
                </select>
              </label>
            </div>
            <button className="secondaryButton" type="button" disabled={busy} onClick={() => void createMergeCandidate()}>
              生成合并预览
            </button>
            {mergeWorkflow ? (
              <div className="securityBoundary" style={{ marginTop: 16 }}>
                <div>
                  <span className="rdRoleTag">{MERGE_STATUS_LABELS[mergeWorkflow.status] || mergeWorkflow.status}</span>
                  <h3>共 {mergeWorkflow.total_records} 条业务记录待迁移</h3>
                  <p>{mergeWorkflow.modules.map((item) => `${item.label} ${item.count} 条`).join("；") || "无业务记录需要迁移"}</p>
                  {mergeWorkflow.rollback_until ? <small>撤销截止时间：{formatTime(mergeWorkflow.rollback_until)}</small> : null}
                </div>
                <div className="dashboardActions">
                  {mergeWorkflow.status === "candidate" ? <button className="secondaryButton" type="button" disabled={busy} onClick={() => void actOnMerge("confirm")}>人工确认</button> : null}
                  {mergeWorkflow.status === "confirmed" ? <button className="primaryButton" type="button" disabled={busy} onClick={() => void actOnMerge("execute")}>执行合并</button> : null}
                  {mergeWorkflow.status === "executed" ? <button className="primaryButton" type="button" disabled={busy} onClick={() => void actOnMerge("verify")}>核对结果</button> : null}
                  {["executed", "verified"].includes(mergeWorkflow.status) ? <button className="secondaryButton" type="button" disabled={busy} onClick={() => void actOnMerge("rollback")}>撤销合并</button> : null}
                </div>
              </div>
            ) : null}
            {mergeMessage ? <div className="status compact" role="status" aria-live="polite">{mergeMessage}</div> : null}
          </>
        ) : (
          <p className="emptyState">账号冲突合并操作仅对管理员开放。</p>
        )}
      </section>

      <section className="panel" aria-label="安全事件记录" id="web-securityprivacyworkbench-5" tabIndex={-1}>
        <div className="panelHeading">
          <h2>安全事件记录</h2>
        </div>
        {data?.events.length ? (
          <div className="securityEventList">
            {data.events.map((item) => (
              <article key={String(item.id)}>
                <div>
                  <strong>{String(item.event_type)}</strong>
                  <span>{statusLabel(String(item.status))}</span>
                </div>
                <p>级别：{SEVERITY_LABELS[String(item.severity)] || String(item.severity)}，记录时间：{formatTime(String(item.created_at))}</p>
                {isAdmin && item.status === "open" ? (
                  <button className="secondaryButton" type="button" disabled={busy} onClick={() => void resolveEvent(String(item.id))}>
                    标记已处理
                  </button>
                ) : null}
              </article>
            ))}
          </div>
        ) : (
          <p className="emptyState">当前没有待处理的安全事件。</p>
        )}
        <details className="rdExportHistoryDrawer">
          <summary>查看安全核查说明</summary>
          <p className="rdScopeFootnote" style={{ marginTop: 8 }}>
            本页仅展示脱敏配置结果与必要审计元数据，不显示密钥、登录凭证或参与者日记原文；管理员与研究者账号不参与参与者账号合并流程。
          </p>
        </details>
      </section>
    </section>
  );
}
