// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 家庭绑定页（/family，Stage 13 · W13-11）：迁回 CompanionShell 青瓷米纸陪伴外壳；
// 支持响应式登录态、10 位绑定码 5-5 等宽分段与一键复制、本地时区日期格式化及二步页内撤销绑定。
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CompanionShell } from "../components/CompanionShell";
import { GentleReleaseParticles } from "../components/CompanionMotionFx";
import { AppLink } from "../router";
import { API_ENDPOINTS } from "../../../../shared/constants/api";
import {
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  subscribeAuthSession,
  type AuthUser,
} from "../services/authState";
import { getApiBaseUrl } from "../services/domains/httpClient";
import { copyTextSafely } from "../components/topic/WritingFeedbackPanel";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface FamilyMember {
  id: string;
  parent_user_id: string;
  student_user_id: string | null;
  relation_label: string | null;
  status: string;
  created_at: string;
  confirmed_at: string | null;
  revoked_at: string | null;
  summary_boundary: string;
}

function authHeaders(): Record<string, string> {
  const token = getStoredAuthToken();
  return token
    ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
}

async function apiCall(
  url: string,
  options: RequestInit = {},
): Promise<{ ok: boolean; data?: unknown; error?: { message: string } }> {
  const base = getApiBaseUrl();
  const resp = await fetch(`${base}${url}`, {
    ...options,
    headers: { ...authHeaders(), ...((options.headers as Record<string, string>) || {}) },
  });
  return resp.json() as Promise<{ ok: boolean; data?: unknown; error?: { message: string } }>;
}

function localizeFamilyRole(role?: string | null): string {
  if (role === "parent" || role === "user") return "家长账号";
  if (role === "student") return "学生账号";
  if (role === "researcher") return "研究者";
  if (role === "supervisor") return "督导";
  if (role === "admin") return "管理员";
  return "家庭成员";
}

function statusBadge(status: string): string {
  if (status === "consumed") return "已绑定";
  if (status === "pending") return "等待确认";
  if (status === "locked") return "暂时锁定";
  if (status === "revoked") return "已撤销";
  return status;
}

function formatBindCodeGrouped(code: string): string {
  const digits = String(code || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return code;
}

function formatLocalDay(iso?: string | null): string {
  const raw = String(iso || "").trim();
  if (!raw) return "";
  const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)
    ? `${raw.replace(" ", "T")}Z`
    : raw;
  const parsed = new Date(normalized);
  if (Number.isFinite(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return raw.slice(0, 10);
}

export function FamilyBindPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const user: AuthUser | null = getStoredAuthToken() ? getStoredAuthUser() : null;
  const userId = user?.id || "";
  const isParent = user?.role === "parent";
  const isStudent = user?.role === "student";
  const isLoggedIn = Boolean(user && userId);

  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [membersStatus, setMembersStatus] = useState<LoadStatus>("idle");
  const [membersMessage, setMembersMessage] = useState("");

  const [bindCode, setBindCode] = useState("");
  const [codeStatus, setCodeStatus] = useState<LoadStatus>("idle");
  const [codeMessage, setCodeMessage] = useState("");
  const [copiedState, setCopiedState] = useState<"idle" | "copied" | "failed">("idle");
  const [releaseSeq, setReleaseSeq] = useState(0);

  const [inputCode, setInputCode] = useState("");
  const [bindStatus, setBindStatus] = useState<LoadStatus>("idle");
  const [bindMessage, setBindMessage] = useState("");

  const [pendingUnbindId, setPendingUnbindId] = useState<string | null>(null);
  const [unbindBusyId, setUnbindBusyId] = useState<string | null>(null);
  const [unbindFeedback, setUnbindFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadMembers = useCallback(async () => {
    if (!userId) return;
    setMembersStatus("loading");
    setMembersMessage("");
    try {
      const body = await apiCall(API_ENDPOINTS.familyMembers);
      if (body.ok) {
        setMembers((body.data as { items: FamilyMember[] }).items || []);
        setMembersStatus("success");
      } else {
        setMembersStatus("error");
        setMembersMessage(body.error?.message ?? "读取绑定关系失败，请稍后重试。");
      }
    } catch {
      setMembersStatus("error");
      setMembersMessage("网络请求失败，请检查网络连接后重试。");
    }
  }, [userId]);

  useEffect(() => {
    setBindCode("");
    setCodeMessage("");
    setInputCode("");
    setBindMessage("");
    setPendingUnbindId(null);
    setUnbindFeedback(null);
    if (isLoggedIn && (isParent || isStudent)) {
      void loadMembers();
    } else {
      setMembers([]);
      setMembersStatus("idle");
    }
  }, [isLoggedIn, isParent, isStudent, loadMembers]);

  async function createBindCode() {
    setCodeStatus("loading");
    setCodeMessage("");
    setCopiedState("idle");
    try {
      const body = await apiCall(API_ENDPOINTS.familyCreateBindCode, {
        method: "POST",
        body: JSON.stringify({ relation_label: "家长" }),
      });
      if (body.ok) {
        const data = body.data as { bind_code: string };
        setBindCode(data.bind_code);
        setCodeStatus("success");
        setCodeMessage("10 位绑定码已生成，可复制发送给学生端确认。");
        setReleaseSeq((s) => s + 1);
        await loadMembers();
      } else {
        setCodeStatus("error");
        setCodeMessage(body.error?.message ?? "生成绑定码失败，请稍后重试。");
      }
    } catch {
      setCodeStatus("error");
      setCodeMessage("网络请求失败，请稍后重试。");
    }
  }

  async function handleCopyCode() {
    if (!bindCode) return;
    const ok = await copyTextSafely(bindCode);
    setCopiedState(ok ? "copied" : "failed");
    if (ok) {
      window.setTimeout(() => setCopiedState("idle"), 2500);
    }
  }

  async function bindWithCode() {
    if (inputCode.length !== 10) {
      setBindStatus("error");
      setBindMessage("绑定码必须是 10 位数字。");
      return;
    }
    setBindStatus("loading");
    setBindMessage("");
    try {
      const body = await apiCall(API_ENDPOINTS.familyBindStudent, {
        method: "POST",
        body: JSON.stringify({ bind_code: inputCode }),
      });
      if (body.ok) {
        setBindStatus("success");
        setBindMessage("家庭绑定已完成。");
        setInputCode("");
        setReleaseSeq((s) => s + 1);
        await loadMembers();
      } else {
        setBindStatus("error");
        setBindMessage(body.error?.message ?? "绑定失败，请核对绑定码后重试。");
      }
    } catch {
      setBindStatus("error");
      setBindMessage("网络请求失败，请稍后重试。");
    }
  }

  async function confirmUnbind(linkId: string) {
    if (unbindBusyId) return;
    setUnbindBusyId(linkId);
    setUnbindFeedback(null);
    try {
      const body = await apiCall(API_ENDPOINTS.familyUnbind, {
        method: "DELETE",
        body: JSON.stringify({ link_id: linkId }),
        headers: { "Content-Type": "application/json" },
      });
      if (body.ok) {
        setPendingUnbindId(null);
        setUnbindFeedback({ tone: "success", text: "已撤销该家庭绑定关系。" });
        await loadMembers();
      } else {
        setUnbindFeedback({ tone: "error", text: body.error?.message ?? "撤销绑定未能完成，请稍后重试。" });
      }
    } catch {
      setUnbindFeedback({ tone: "error", text: "网络请求失败，绑定关系未改变。" });
    } finally {
      setUnbindBusyId(null);
    }
  }

  const displayName = user?.nickname || user?.username || "当前账号";
  const roleLabel = localizeFamilyRole(user?.role);

  return (
    <CompanionShell
      title="家庭绑定"
      subtitle="通过 10 位一次性绑定码建立家长与学生关联，任一方随时可撤销"
      requireAuth
      authPromptTitle="登录后管理家庭绑定"
      authPromptDescription="仅家长账号与学生账号可生成或输入 10 位家庭绑定码；建立关联后仅共享授权摘要，不查看自由文本原文。"
    >
      <div className="cp-privacy-column">
        <section className="cp-card cp-privacy-section" aria-labelledby="family-rules-heading">
          <div className="cp-row-between">
            <h2 id="family-rules-heading" className="cp-card-title">绑定规则与隐私边界</h2>
            <span className="cp-help">{roleLabel}（{displayName}）</span>
          </div>
          <ul className="cp-privacy-list">
            <li>
              <strong>一次性 10 位数字绑定码</strong>
              <p>家长生成 10 位数字绑定码（24 小时内有效），学生端输入确认后即建立关联。</p>
            </li>
            <li>
              <strong>严格保护学生书写隐私</strong>
              <p>家长默认仅查看授权后的支持性摘要，不查看学生的自由文本原文。</p>
            </li>
            <li>
              <strong>双方随时可单方撤销</strong>
              <p>任意一方均可随时在下方撤销绑定，撤销后立即停止关联视图。</p>
            </li>
          </ul>
        </section>

        {!isParent && !isStudent ? (
          <section className="cp-card cp-privacy-section">
            <h2 className="cp-card-title">仅家长与学生账号支持家庭绑定</h2>
            <p className="cp-help">
              当前账号角色为「{roleLabel}」，无需使用家庭绑定码。如需查看参与者管理，请返回对应工作台。
            </p>
            <div className="cp-row">
              <AppLink to="/privacy" className="cp-btn cp-btn-outline cp-btn-sm">
                返回隐私中心
              </AppLink>
            </div>
          </section>
        ) : null}

        {isParent ? (
          <section className="cp-card cp-privacy-section cp-family-code-card" aria-labelledby="family-create-heading">
            <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" />
            <div className="cp-privacy-head">
              <h2 id="family-create-heading" className="cp-card-title">生成 10 位家庭绑定码</h2>
              <p className="cp-help">点击下方按钮生成一个新的绑定码，发送给学生端输入确认即可。</p>
            </div>
            <div className="cp-row">
              <button
                className="cp-btn cp-btn-primary"
                type="button"
                onClick={() => void createBindCode()}
                disabled={codeStatus === "loading"}
              >
                {codeStatus === "loading" ? "正在生成…" : bindCode ? "重新生成绑定码" : "生成绑定码"}
              </button>
            </div>
            {bindCode ? (
              <div className="cp-family-code-box" role="region" aria-label="已生成的家庭绑定码">
                <span className="cp-help">10 位家庭绑定码（24 小时有效）</span>
                <div className="cp-row-between cp-family-code-row">
                  <strong className="cp-family-code-digits cp-tabular-nums">
                    {formatBindCodeGrouped(bindCode)}
                  </strong>
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => void handleCopyCode()}
                  >
                    {copiedState === "copied" ? "已复制绑定码" : "复制绑定码"}
                  </button>
                </div>
                <p className="cp-help cp-copy-flush">
                  连续输错过多将暂时锁定。
                  {copiedState === "failed" ? " 请手动选中上方数字复制。" : ""}
                </p>
              </div>
            ) : null}
            {codeMessage ? (
              <p
                className={`cp-privacy-status is-${codeStatus === "error" ? "error" : "success"}`}
                role={codeStatus === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {codeMessage}
              </p>
            ) : null}
          </section>
        ) : null}

        {isStudent ? (
          <section className="cp-card cp-privacy-section cp-family-code-card" aria-labelledby="family-input-heading">
            <GentleReleaseParticles triggerSeq={releaseSeq} tone="celadon" />
            <div className="cp-privacy-head">
              <h2 id="family-input-heading" className="cp-card-title">输入家长提供的绑定码</h2>
              <p className="cp-help">输入 10 位数字绑定码并确认，即可与家长账号建立受边界保护的关联。</p>
            </div>
            <div className="cp-grw-goal-input-row">
              <input
                className="cp-input cp-family-code-input cp-tabular-nums"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="请输入 10 位数字绑定码"
                inputMode="numeric"
                maxLength={10}
                aria-label="10 位数字绑定码"
              />
              <button
                className="cp-btn cp-btn-primary"
                type="button"
                onClick={() => void bindWithCode()}
                disabled={bindStatus === "loading"}
              >
                {bindStatus === "loading" ? "正在确认…" : "确认绑定"}
              </button>
            </div>
            {bindMessage ? (
              <p
                className={`cp-privacy-status is-${bindStatus === "error" ? "error" : "success"}`}
                role={bindStatus === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {bindMessage}
              </p>
            ) : null}
          </section>
        ) : null}

        {isParent || isStudent ? (
          <section className="cp-card cp-privacy-section" aria-labelledby="family-list-heading">
            <div className="cp-row-between">
              <h2 id="family-list-heading" className="cp-card-title">当前绑定关系</h2>
              <span className="cp-help cp-tabular-nums">{members.length} 条</span>
            </div>

            {membersMessage ? (
              <p className={`cp-privacy-status is-${membersStatus === "error" ? "error" : "info"}`} role={membersStatus === "error" ? "alert" : "status"}>
                {membersMessage}
              </p>
            ) : null}

            {unbindFeedback ? (
              <p className={`cp-privacy-status is-${unbindFeedback.tone}`} role={unbindFeedback.tone === "error" ? "alert" : "status"}>
                {unbindFeedback.text}
              </p>
            ) : null}

            {membersStatus === "loading" && members.length === 0 ? (
              <p className="cp-help">正在读取当前绑定关系…</p>
            ) : members.length === 0 ? (
              <p className="cp-help">暂无家庭绑定关系。上方生成或输入 10 位绑定码后，会显示在这里。</p>
            ) : (
              <ul className="cp-privacy-consent-list">
                {members.map((m, index) => {
                  const canUnbind = m.status === "consumed" || m.status === "pending" || m.status === "locked";
                  const isConfirming = pendingUnbindId === m.id;
                  const isBusy = unbindBusyId === m.id;
                  return (
                    <li className="cp-privacy-consent-row" key={m.id}>
                      <div className="cp-stack-xs">
                        <div className="cp-privacy-identity-title">
                          <strong>{m.relation_label || `家庭关联 ${index + 1}`}</strong>
                          <span className={`cp-privacy-identity-state${m.status === "consumed" ? " is-connected" : ""}`}>
                            {statusBadge(m.status)}
                          </span>
                        </div>
                        <span className="cp-help cp-tabular-nums">
                          {m.confirmed_at
                            ? `确认日期：${formatLocalDay(m.confirmed_at)}`
                            : `创建日期：${formatLocalDay(m.created_at)}`}
                          {m.summary_boundary ? `（${m.summary_boundary}）` : ""}
                        </span>
                      </div>
                      {canUnbind ? (
                        isConfirming ? (
                          <div className="cp-row">
                            <button
                              type="button"
                              className="cp-btn cp-btn-danger cp-btn-sm"
                              disabled={isBusy}
                              onClick={() => void confirmUnbind(m.id)}
                            >
                              {isBusy ? "撤销中…" : "确认撤销"}
                            </button>
                            <button
                              type="button"
                              className="cp-btn cp-btn-ghost cp-btn-sm"
                              disabled={isBusy}
                              onClick={() => setPendingUnbindId(null)}
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            onClick={() => {
                              setUnbindFeedback(null);
                              setPendingUnbindId(m.id);
                            }}
                          >
                            撤销绑定
                          </button>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="cp-row">
              <AppLink to="/privacy" className="cp-btn cp-btn-ghost cp-btn-sm">
                ← 返回隐私中心
              </AppLink>
              <AppLink to="/companion" className="cp-btn cp-btn-ghost cp-btn-sm">
                回到今日工作台
              </AppLink>
            </div>
          </section>
        ) : null}
      </div>
    </CompanionShell>
  );
}
