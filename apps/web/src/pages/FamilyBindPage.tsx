import { PageHeader } from "../components/WebUi";
import { useEffect, useState } from "react";

import { API_ENDPOINTS } from "../../../../shared/constants/api";
import { getStoredAuthToken, getStoredAuthUser, type AuthUser } from "../services/authState";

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
  return token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
}

async function apiCall(url: string, options: RequestInit = {}): Promise<{ ok: boolean; data?: unknown; error?: { message: string } }> {
  const base = import.meta.env.VITE_SAFEHOME_API_BASE_URL ?? "";
  const resp = await fetch(`${base}${url}`, { ...options, headers: { ...authHeaders(), ...(options.headers as Record<string, string> || {}) } });
  return resp.json() as Promise<{ ok: boolean; data?: unknown; error?: { message: string } }>;
}

function localizeFamilyRole(role?: string | null): string {
  if (role === "parent" || role === "user") return "家长";
  if (role === "student") return "学生";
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

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== "undefined") {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "true");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      return copied;
    } catch {
      return false;
    }
  }
  return false;
}

export function FamilyBindPage() {
  const user: AuthUser | null = getStoredAuthUser();
  const isParent = user?.role === "parent";
  const isStudent = user?.role === "student";
  const isLoggedIn = !!user && !!getStoredAuthToken();

  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [membersStatus, setMembersStatus] = useState<LoadStatus>("idle");
  const [membersMessage, setMembersMessage] = useState("");

  const [bindCode, setBindCode] = useState("");
  const [codeStatus, setCodeStatus] = useState<LoadStatus>("idle");
  const [codeMessage, setCodeMessage] = useState("");
  const [copiedState, setCopiedState] = useState<"idle" | "copied" | "failed">("idle");

  const [inputCode, setInputCode] = useState("");
  const [bindStatus, setBindStatus] = useState<LoadStatus>("idle");
  const [bindMessage, setBindMessage] = useState("");

  const [pendingUnbindId, setPendingUnbindId] = useState<string | null>(null);
  const [unbindBusyId, setUnbindBusyId] = useState<string | null>(null);
  const [unbindFeedback, setUnbindFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (isLoggedIn) void loadMembers();
  }, []);

  async function loadMembers() {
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
  }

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
        setCodeMessage("10 位绑定码已生成，请分享给学生确认。");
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
    const ok = await copyTextToClipboard(bindCode);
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
      const body = await apiCall(`${API_ENDPOINTS.familyUnbind}`, {
        method: "DELETE",
        body: JSON.stringify({ link_id: linkId }),
        headers: { "Content-Type": "application/json" },
      } as RequestInit);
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

  if (!isLoggedIn) {
    return (
      <section className="dashboardShell familyPage" aria-label="家庭绑定">
        <PageHeader className="dashboardHeader">
          <div>
            <h1>家庭绑定</h1>
            <p className="summary">请先登录后生成或输入 10 位家庭绑定码。</p>
          </div>
        </PageHeader>
        <section className="guidanceBox familyCard">
          <p>仅家长账号与学生账号可建立家庭关联；绑定后可随时撤销。</p>
          <div className="familyActionRow">
            <a className="primaryButton" href="/login?next=%2Ffamily">登录账号</a>
            <a className="secondaryButton" href="/register?next=%2Ffamily">注册新账号</a>
          </div>
        </section>
      </section>
    );
  }

  const displayName = user?.nickname || user?.username || "当前账号";
  const roleLabel = localizeFamilyRole(user?.role);

  return (
    <section className="dashboardShell familyPage" aria-label="家庭绑定">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>家庭绑定</h1>
        </div>
        <p className="subtitle">当前身份：{roleLabel}（{displayName}）</p>
      </PageHeader>

      <section className="guidanceBox familyCard" aria-label="绑定说明">
        <h2>绑定规则与隐私边界</h2>
        <ul className="familyRuleList">
          <li>家长生成 10 位数字绑定码，学生输入确认后即建立关联。</li>
          <li>家长默认仅查看授权后的支持性摘要，不查看学生的自由文本原文。</li>
          <li>任意一方均可随时在下方撤销绑定，撤销后立即停止关联视图。</li>
        </ul>
      </section>

      {isParent ? (
        <section className="guidanceBox familyCard familySection">
          <h2>生成绑定码</h2>
          <p className="familyLead">点击下方按钮生成一个新的 10 位数字绑定码，发送给学生端输入确认。</p>
          <div className="familyActionRow">
            <button
              className="primaryButton"
              type="button"
              onClick={() => { void createBindCode(); }}
              disabled={codeStatus === "loading"}
            >
              {codeStatus === "loading" ? "正在生成…" : bindCode ? "重新生成绑定码" : "生成绑定码"}
            </button>
          </div>
          {bindCode ? (
            <div className="bindCodeCard" role="region" aria-label="已生成的家庭绑定码">
              <span className="bindCodeLabel">10 位家庭绑定码</span>
              <div className="bindCodeRow">
                <strong className="bindCodeValue">{bindCode}</strong>
                <button
                  type="button"
                  className="secondaryButton bindCodeCopyBtn"
                  onClick={() => { void handleCopyCode(); }}
                >
                  {copiedState === "copied" ? "已复制" : "复制绑定码"}
                </button>
              </div>
              <small className="bindCodeHint">
                有效期 24 小时；连续输错过多将暂时锁定。{copiedState === "failed" ? " 请手动长按或选中上方数字复制。" : ""}
              </small>
            </div>
          ) : null}
          {codeMessage ? (
            <div className={`status compact ${codeStatus}`} role={codeStatus === "error" ? "alert" : "status"} aria-live="polite">
              {codeMessage}
            </div>
          ) : null}
        </section>
      ) : null}

      {isStudent ? (
        <section className="guidanceBox familyCard familySection">
          <h2>输入绑定码</h2>
          <div className="familyBindInputRow">
            <label className="tokenField">
              10 位数字绑定码
              <input
                className="bindCodeInput"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="请输入 10 位数字"
                inputMode="numeric"
                maxLength={10}
              />
            </label>
            <button
              className="primaryButton"
              type="button"
              onClick={() => { void bindWithCode(); }}
              disabled={bindStatus === "loading"}
            >
              {bindStatus === "loading" ? "正在确认…" : "确认绑定"}
            </button>
          </div>
          {bindMessage ? (
            <div className={`status compact ${bindStatus}`} role={bindStatus === "error" ? "alert" : "status"} aria-live="polite">
              {bindMessage}
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="guidanceBox familyCard familyRelations">
        <h2>当前绑定关系</h2>
        {membersMessage ? (
          <div className={`status compact ${membersStatus}`} role={membersStatus === "error" ? "alert" : "status"} aria-live="polite">
            {membersMessage}
          </div>
        ) : null}
        {unbindFeedback ? (
          <div className={`status compact ${unbindFeedback.tone}`} role={unbindFeedback.tone === "error" ? "alert" : "status"} aria-live="polite">
            {unbindFeedback.text}
          </div>
        ) : null}
        {members.length === 0 && membersStatus === "success" ? (
          <p className="muted">暂无绑定关系。</p>
        ) : (
          <ul className="familyRelationList">
            {members.map((m, index) => {
              const canUnbind = m.status === "consumed" || m.status === "pending" || m.status === "locked";
              const isConfirming = pendingUnbindId === m.id;
              const isBusy = unbindBusyId === m.id;
              return (
                <li className="familyRelationItem" key={m.id}>
                  <div className="familyRelationMeta">
                    <div className="familyRelationTitle">
                      <strong>{m.relation_label || `家庭关联 ${index + 1}`}</strong>
                      <span className={`familyStatusTag is-${m.status}`}>{statusBadge(m.status)}</span>
                    </div>
                    <p className="familyRelationSub">
                      {m.confirmed_at
                        ? `确认日期：${m.confirmed_at.slice(0, 10)}`
                        : `创建日期：${m.created_at.slice(0, 10)}`}
                      {m.summary_boundary ? `（${m.summary_boundary}）` : ""}
                    </p>
                  </div>
                  {canUnbind ? (
                    <div className="familyRelationActions">
                      {isConfirming ? (
                        <div className="familyConfirmRow">
                          <span className="familyConfirmPrompt">确认撤销此绑定？</span>
                          <button
                            className="secondaryButton familyDangerBtn"
                            type="button"
                            disabled={isBusy}
                            onClick={() => { void confirmUnbind(m.id); }}
                          >
                            {isBusy ? "撤销中…" : "确认撤销"}
                          </button>
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={isBusy}
                            onClick={() => setPendingUnbindId(null)}
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          className="secondaryButton familyUnbind"
                          type="button"
                          onClick={() => {
                            setUnbindFeedback(null);
                            setPendingUnbindId(m.id);
                          }}
                        >
                          撤销绑定
                        </button>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
