import { PageHeader, DetailSection } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import { formatSafeHomeError, SafeHomeApiClient } from "../services/safehomeApi";
import type { Goal, GoalStatus } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

const api = new SafeHomeApiClient();

const STATUS_LABELS: Record<GoalStatus, string> = {
  active: "进行中",
  done: "已完成",
  paused: "已暂停",
};

function formatDateTime(value?: string | null) {
  if (!value) return "未记录";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function displayText(value?: string | number | null) {
  if (value === undefined || value === null || value === "") return "未填写";
  return String(value);
}

export function GoalsManagement() {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [message, setMessage] = useState("正在读取练习目标...");
  const [goals, setGoals] = useState<Goal[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [statusFilter, setStatusFilter] = useState<GoalStatus | "">("");

  async function loadGoals() {
    setStatus("loading");
    setMessage("正在读取练习目标...");
    try {
      const result = await api.listGoals();
      setGoals(result.items);
      setSelectedId((prev) =>
        result.items.some((item) => item.id === prev) ? prev : result.items[0]?.id || "",
      );
      setStatus("success");
      setMessage(result.items.length > 0 ? `已读取 ${result.items.length} 个练习目标。` : "当前还没有练习目标记录。");
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "练习目标读取失败，请确认当前账号权限。"));
    }
  }

  useEffect(() => {
    void loadGoals();
  }, []);

  const filteredGoals = useMemo(
    () => (statusFilter ? goals.filter((goal) => goal.status === statusFilter) : goals),
    [goals, statusFilter],
  );

  const selectedGoal = useMemo(
    () => filteredGoals.find((goal) => goal.id === selectedId) ?? filteredGoals[0],
    [filteredGoals, selectedId],
  );

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="练习目标管理">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>练习目标管理</h1>
          <p className="summary">查看参与者设定的每周练习目标、高频场景与进展状态，观察日常练习落地情况。</p>
        </div>
        <div className="dashboardActions">
          <a className="secondaryButton" href="/dashboard">
            返回总览
          </a>
          <button className="primaryButton" type="button" onClick={() => void loadGoals()} disabled={status === "loading"}>
            {status === "loading" ? "同步中..." : "刷新目标"}
          </button>
        </div>
      </PageHeader>

      {status === "error" ? <div className="status error">{message}</div> : null}

      <div className="metricGrid" aria-label="目标概况">
        <MetricCard label="全部目标" value={goals.length} />
        <MetricCard label="进行中" value={goals.filter((goal) => goal.status === "active").length} />
        <MetricCard label="已完成" value={goals.filter((goal) => goal.status === "done").length} />
        <MetricCard label="已暂停" value={goals.filter((goal) => goal.status === "paused").length} />
      </div>

      <div className="privacyReviewToolbar" aria-label="状态筛选">
        <label>
          目标状态
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as GoalStatus | "")}>
            <option value="">全部状态</option>
            <option value="active">进行中</option>
            <option value="done">已完成</option>
            <option value="paused">已暂停</option>
          </select>
        </label>
      </div>

      <div className="dashboardGrid goalsGrid">
        <section className="listPanel" aria-label="目标列表">
          <div className="sectionTitleRow">
            <h2>目标列表</h2>
            <span className="countBadge">{filteredGoals.length} 条</span>
          </div>

          {filteredGoals.length === 0 ? (
            <div className="emptyState">{status === "loading" ? "正在读取目标..." : "当前筛选条件下暂无目标记录。"}</div>
          ) : (
            <div className="recordList">
              {filteredGoals.map((goal) => (
                <button
                  className={`recordItem ${selectedGoal?.id === goal.id ? "active" : ""}`}
                  key={goal.id}
                  type="button"
                  onClick={() => setSelectedId(goal.id)}
                >
                  <span className="recordScene">{goal.scene}</span>
                  <span className="recordDescription">{goal.smart_goal}</span>
                  <span className="recordMeta">
                    {STATUS_LABELS[goal.status]} / {formatDateTime(goal.created_at)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="detailPanel" aria-label="目标详情">
          <div className="sectionTitleRow">
            <h2>目标详情</h2>
            {selectedGoal ? <span className="countBadge">{STATUS_LABELS[selectedGoal.status]}</span> : null}
          </div>

          {selectedGoal ? (
            <div className="detailContent">
              <DetailSection title="目标内容">
                <DetailRow label="高频场景" value={selectedGoal.scene} />
                <DetailRow label="具体目标" value={selectedGoal.smart_goal} />
                <DetailRow label="练习动机" value={selectedGoal.motivation} />
              </DetailSection>
              <DetailSection title="时间与归属">
                <DetailRow label="开始日期" value={selectedGoal.start_date} />
                <DetailRow label="当前状态" value={STATUS_LABELS[selectedGoal.status]} />
                <DetailRow label="参与者" value={selectedGoal.user_id ? `参与者 ${selectedGoal.user_id.slice(-6)}` : "匿名参与者"} />
                <DetailRow label="创建时间" value={formatDateTime(selectedGoal.created_at)} />
                <DetailRow label="更新时间" value={formatDateTime(selectedGoal.updated_at)} />
              </DetailSection>
            </div>
          ) : (
            <div className="emptyState">从左侧选择一条目标查看详细内容。</div>
          )}
        </section>
      </div>
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: number }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{displayText(value)}</span>
    </div>
  );
}
