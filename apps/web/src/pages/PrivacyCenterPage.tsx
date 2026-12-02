// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// Web 隐私中心：公网 2C 模式采用青瓷米纸编辑部外壳（CompanionShell），聚焦数据最小化、W2-03 7 天冷静期自助注销、
// 个人数据摘要导出、已连接登录方式管理与永久免费紧急求助；仅在 internal-admin 模式下保留研究授权状态区。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CompanionShell } from "../components/CompanionShell";
import { PageHeader, SectionNavigation } from "../components/WebUi";
import { AppLink, navigate } from "../router";
import {
  clearAuthSession,
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  subscribeAuthSession,
} from "../services/authState";
import { getApiBaseUrl } from "../services/domains/httpClient";
import {
  formatAccountError,
  PUBLIC_ACCOUNT_ENDPOINTS as API_ENDPOINTS,
  publicAccountApi,
  type SelfDeleteStatus,
} from "../services/domains/publicAccountApi";
import { getAnonymousUserId } from "../services/userIdentity";
import type { IdentityStatus, PrivacyRequest } from "../../../../shared/types/api";

const IS_INTERNAL_ADMIN = import.meta.env.MODE === "internal-admin";

type LoadStatus = "idle" | "loading" | "success" | "error";

function formatLocalDateTime(iso?: string | null): string {
  if (!iso) return "待系统确认";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 16).replace("T", " ");
  return parsed.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function clearLocalTrialData(): number {
  if (typeof window === "undefined" || !window.localStorage) return 0;
  const keysToRemove: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key && key.toLowerCase().startsWith("safehome")) {
      keysToRemove.push(key);
    }
  }
  keysToRemove.forEach((key) => window.localStorage.removeItem(key));
  return keysToRemove.length;
}

function PublicPrivacyCenter2C() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const authUser = getStoredAuthUser();
  const isLoggedIn = Boolean(authUser && getStoredAuthToken());

  // 7 天冷静期自助注销状态
  const [selfDeleteStatus, setSelfDeleteStatus] = useState<SelfDeleteStatus | null>(null);
  const [selfDeleteLoadState, setSelfDeleteLoadState] = useState<LoadStatus>("idle");
  const [selfDeleteBusy, setSelfDeleteBusy] = useState(false);
  const [selfDeleteFeedback, setSelfDeleteFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");

  // 未登录态：清空本机匿名试用记录
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [localClearNotice, setLocalClearNotice] = useState("");

  // 数据摘要导出
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);

  // 已连接登录方式（微信 / 手机号）
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus | null>(null);
  const [identityLoadState, setIdentityLoadState] = useState<LoadStatus>("idle");
  const [identityFeedback, setIdentityFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);
  const [pendingUnbind, setPendingUnbind] = useState<"wechat" | "phone" | null>(null);
  const [unbindBusy, setUnbindBusy] = useState(false);
  const identityRequestSeqRef = useRef(0);
  const authUserId = authUser?.id || "";

  const loadSelfDeleteStatus = useCallback(async () => {
    if (!isLoggedIn) {
      setSelfDeleteStatus(null);
      setSelfDeleteLoadState("idle");
      return;
    }
    setSelfDeleteLoadState("loading");
    try {
      const result = await publicAccountApi.getSelfDeleteStatus();
      setSelfDeleteStatus(result);
      setSelfDeleteLoadState("success");
    } catch (error) {
      setSelfDeleteLoadState("error");
      setSelfDeleteFeedback({
        tone: "error",
        text: formatAccountError(error, "暂时未能读取当前账号的注销状态，请稍后重试。"),
      });
    }
  }, [isLoggedIn]);

  useEffect(() => {
    void loadSelfDeleteStatus();
  }, [loadSelfDeleteStatus]);

  const loadIdentityStatus = useCallback(async () => {
    const seq = ++identityRequestSeqRef.current;
    if (!isLoggedIn || !authUserId) {
      setIdentityStatus(null);
      setIdentityLoadState("idle");
      setIdentityFeedback(null);
      return;
    }
    setIdentityLoadState("loading");
    try {
      const res = await publicAccountApi.getIdentityStatus();
      if (identityRequestSeqRef.current !== seq) return;
      setIdentityStatus(res);
      setIdentityLoadState("success");
      setIdentityFeedback(null);
    } catch (error) {
      if (identityRequestSeqRef.current !== seq) return;
      setIdentityStatus(null);
      setIdentityLoadState("error");
      setIdentityFeedback({
        tone: "error",
        text: formatAccountError(error, "暂时未能获取已连接登录方式，不影响正常使用，请稍后重试。"),
      });
    }
  }, [isLoggedIn, authUserId]);

  useEffect(() => {
    void loadIdentityStatus();
    return () => {
      identityRequestSeqRef.current += 1;
    };
  }, [loadIdentityStatus]);

  const isCoolingOff = Boolean(
    selfDeleteStatus &&
      (selfDeleteStatus.status === "cooling_off" ||
        selfDeleteStatus.status === "scheduled" ||
        selfDeleteStatus.can_cancel),
  );

  async function handleRequestSelfDelete(event: React.FormEvent) {
    event.preventDefault();
    if (!confirmDeleteChecked || selfDeleteBusy) return;
    setSelfDeleteBusy(true);
    setSelfDeleteFeedback(null);
    try {
      const next = await publicAccountApi.requestSelfDelete({
        confirm_delete: true,
        reason: deleteReason.trim() || undefined,
      });
      setSelfDeleteStatus(next);
      setSelfDeleteLoadState("success");
      setConfirmDeleteChecked(false);
      setDeleteReason("");
      setSelfDeleteFeedback({
        tone: "success",
        text: next.already_scheduled
          ? "当前账号已处于 7 天冷静期内，期内可随时一键撤销。"
          : "已提交注销申请并进入 7 天冷静期。期间如改变主意，可随时在此一键撤销。",
      });
    } catch (error) {
      setSelfDeleteFeedback({
        tone: "error",
        text: formatAccountError(error, "提交注销申请未能完成，请稍后重试。"),
      });
    } finally {
      setSelfDeleteBusy(false);
    }
  }

  async function handleCancelSelfDelete() {
    if (selfDeleteBusy) return;
    setSelfDeleteBusy(true);
    setSelfDeleteFeedback(null);
    try {
      const next = await publicAccountApi.cancelSelfDelete();
      setSelfDeleteStatus(next);
      setSelfDeleteLoadState("success");
      setSelfDeleteFeedback({
        tone: "success",
        text: "已撤销注销申请，你的账号与云端记录已完整保留。",
      });
    } catch (error) {
      setSelfDeleteFeedback({
        tone: "error",
        text: formatAccountError(error, "撤销注销申请未能完成，请稍后重试。"),
      });
    } finally {
      setSelfDeleteBusy(false);
    }
  }

  async function handleExportMyData() {
    if (!isLoggedIn || exportBusy) return;
    setExportBusy(true);
    setExportFeedback(null);
    try {
      const summary = await publicAccountApi.exportMyPrivacyData();
      const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const blob = new Blob([JSON.stringify(summary, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `xinan-data-summary-${dateStamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportFeedback({
        tone: "success",
        text: "个人脱敏数据摘要（JSON）已开始下载。",
      });
    } catch (error) {
      setExportFeedback({
        tone: "error",
        text: formatAccountError(error, "导出数据摘要暂时未能完成，请稍后重试。"),
      });
    } finally {
      setExportBusy(false);
    }
  }

  async function handleConfirmUnbind(identityType: "wechat" | "phone") {
    if (!identityStatus || unbindBusy) return;
    setUnbindBusy(true);
    setIdentityFeedback(null);
    try {
      await publicAccountApi.unbindIdentity(identityType, identityStatus.auth_epoch);
      clearAuthSession();
      navigate("/login");
    } catch (error) {
      setIdentityFeedback({
        tone: "error",
        text: formatAccountError(error, "解除该登录方式未能完成，请刷新后重试。"),
      });
      setPendingUnbind(null);
    } finally {
      setUnbindBusy(false);
    }
  }

  function handleClearLocalRecords() {
    const removed = clearLocalTrialData();
    setConfirmClearLocal(false);
    setLocalClearNotice(
      removed > 0
        ? `已清空本机浏览器中的 ${removed} 项试用记录与草稿。`
        : "本机浏览器中目前没有残留的试用记录。",
    );
  }

  return (
    <CompanionShell
      title="隐私中心"
      subtitle="数据最小化、归属透明，所有个人记录由你自主查看、导出与注销。"
    >
      <div className="cp-privacy-column">
        {/* ==================== 7 天冷静期自助注销 ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-delete">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-delete" className="cp-card-title">7 天冷静期自助注销</h2>
            <p className="cp-help">无需人工审批；提交后有 7 天冷静期，期内随时可一键撤销。</p>
          </div>

          {!isLoggedIn ? (
            <div className="cp-stack">
              <p className="cp-privacy-copy">
                你当前处于免登录试用状态，本页的试用记录仅保存在当前设备的浏览器里，不会形成云端账号。你可以随时一键清空本机试用记录；如需管理云端账号注销，请先登录对应账号。
              </p>

              {!confirmClearLocal ? (
                <div className="cp-row">
                  <button
                    type="button"
                    className="cp-btn cp-btn-outline"
                    onClick={() => {
                      setLocalClearNotice("");
                      setConfirmClearLocal(true);
                    }}
                  >
                    清空本机试用记录
                  </button>
                  <AppLink to="/login?next=%2Fprivacy" className="cp-btn cp-btn-secondary">
                    登录管理云端账号
                  </AppLink>
                </div>
              ) : (
                <div className="cp-privacy-confirm-box" role="region" aria-label="确认清空本机试用记录">
                  <p className="cp-privacy-copy">
                    确认清空当前浏览器里保存的匿名分诊、工坊草稿与收藏句子？清空后本机记录无法恢复。
                  </p>
                  <div className="cp-row">
                    <button
                      type="button"
                      className="cp-btn cp-btn-danger"
                      onClick={handleClearLocalRecords}
                    >
                      确认清空本机记录
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost"
                      onClick={() => setConfirmClearLocal(false)}
                    >
                      暂不清空
                    </button>
                  </div>
                </div>
              )}

              {localClearNotice ? (
                <p className="cp-privacy-status is-success" role="status" aria-live="polite">
                  {localClearNotice}
                </p>
              ) : null}
            </div>
          ) : selfDeleteLoadState === "loading" && !selfDeleteStatus ? (
            <p className="cp-help" aria-live="polite">正在读取当前账号的注销状态…</p>
          ) : selfDeleteLoadState === "error" && !selfDeleteStatus ? (
            <div className="cp-stack-sm">
              <p className="cp-privacy-status is-error" role="alert">
                {selfDeleteFeedback?.text || "暂时未能读取注销状态，请确认网络后重试。"}
              </p>
              <div>
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  onClick={() => {
                    setSelfDeleteFeedback(null);
                    void loadSelfDeleteStatus();
                  }}
                >
                  重新读取状态
                </button>
              </div>
            </div>
          ) : isCoolingOff && selfDeleteStatus ? (
            <div className="cp-privacy-cooling" role="status" aria-live="polite">
              <div className="cp-stack-sm">
                <span className="cp-kicker cp-kicker-warm">账号正处于 {selfDeleteStatus.cooling_off_days || 7} 天冷静期</span>
                <p className="cp-privacy-copy">
                  你已发起自助注销申请。系统预计将于{" "}
                  <strong>{formatLocalDateTime(selfDeleteStatus.scheduled_delete_at)}</strong>{" "}
                  自动永久清除你的云端个人记录。在此之前的任意时间，你都可以点击下方按钮一键撤销，账号与记录将完整保留。
                </p>
                {selfDeleteStatus.requested_at ? (
                  <p className="cp-help">申请提交时间：{formatLocalDateTime(selfDeleteStatus.requested_at)}</p>
                ) : null}
              </div>
              <div className="cp-row">
                <button
                  type="button"
                  className="cp-btn cp-btn-primary"
                  disabled={selfDeleteBusy}
                  onClick={() => {
                    void handleCancelSelfDelete();
                  }}
                >
                  {selfDeleteBusy ? "正在撤销…" : "一键撤销注销申请"}
                </button>
              </div>
            </div>
          ) : (
            <form className="cp-stack" onSubmit={(event) => void handleRequestSelfDelete(event)}>
              {selfDeleteStatus?.status === "cancelled" && selfDeleteStatus.cancelled_at ? (
                <p className="cp-help">
                  你曾于 {formatLocalDateTime(selfDeleteStatus.cancelled_at)} 撤销过一次注销申请，当前账号正常使用中。
                </p>
              ) : null}

              <p className="cp-privacy-copy">
                提交自助注销申请后，账号将进入 7 天冷静期。冷静期内可随时返回本页一键撤销；冷静期满后，系统将自动永久清除你的云端个人记录与会话，无需人工审核。
              </p>

              <label className="cp-privacy-check">
                <input
                  type="checkbox"
                  checked={confirmDeleteChecked}
                  onChange={(event) => setConfirmDeleteChecked(event.target.checked)}
                />
                <span>
                  我已了解：提交后进入 7 天冷静期，期内可随时一键撤销；到期后云端个人记录将被永久清除
                </span>
              </label>

              <div className="cp-field">
                <label className="cp-label" htmlFor="self-delete-reason">
                  原因说明（选填）
                </label>
                <textarea
                  id="self-delete-reason"
                  className="cp-textarea cp-privacy-textarea"
                  maxLength={500}
                  value={deleteReason}
                  onChange={(event) => setDeleteReason(event.target.value)}
                  placeholder="可留空，或写下希望我们改进的地方（不超过 500 字）"
                />
              </div>

              <div className="cp-row">
                <button
                  type="submit"
                  className="cp-btn cp-btn-danger"
                  disabled={!confirmDeleteChecked || selfDeleteBusy}
                >
                  {selfDeleteBusy ? "正在提交申请…" : "发起 7 天冷静期注销"}
                </button>
              </div>
            </form>
          )}

          {selfDeleteFeedback ? (
            <p
              className={`cp-privacy-status is-${selfDeleteFeedback.tone}`}
              role={selfDeleteFeedback.tone === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              {selfDeleteFeedback.text}
            </p>
          ) : null}
        </section>

        {/* ==================== 个人数据摘要导出 & 已连接登录方式 ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-export">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-export" className="cp-card-title">个人数据摘要导出与登录方式</h2>
            <p className="cp-help">支持下载脱敏 JSON 摘要，并自主管理已连接的微信或手机号登录方式。</p>
          </div>

          <div className="cp-privacy-subblock">
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <strong className="cp-privacy-subtitle">导出我的数据摘要（JSON）</strong>
                <p className="cp-help">包含脱敏后的账户与练习汇总统计，不含联系方式或敏感私密备注。</p>
              </div>
              {isLoggedIn ? (
                <button
                  type="button"
                  className="cp-btn cp-btn-secondary"
                  disabled={exportBusy}
                  onClick={() => {
                    void handleExportMyData();
                  }}
                >
                  {exportBusy ? "正在整理…" : "下载数据摘要"}
                </button>
              ) : (
                <AppLink to="/login?next=%2Fprivacy" className="cp-btn cp-btn-secondary">
                  登录后导出
                </AppLink>
              )}
            </div>

            {exportFeedback ? (
              <p
                className={`cp-privacy-status is-${exportFeedback.tone}`}
                role={exportFeedback.tone === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {exportFeedback.text}
              </p>
            ) : null}
          </div>

          {isLoggedIn ? (
            <div className="cp-privacy-subblock">
              <div className="cp-stack-xs">
                <strong className="cp-privacy-subtitle">已连接的登录方式</strong>
                <p className="cp-help">
                  系统不会在页面上明文展示微信号或手机号；解除登录方式会退出全部设备，但不会删除你的练习记录。
                </p>
              </div>

              {identityLoadState === "loading" && !identityStatus ? (
                <p className="cp-help" aria-live="polite">正在读取已连接的登录方式…</p>
              ) : !identityStatus && (identityLoadState === "error" || identityFeedback?.tone === "error") ? (
                <div className="cp-stack-sm">
                  <p className="cp-privacy-status is-error" role="alert" aria-live="polite">
                    {identityFeedback?.text || "暂时未能获取已连接登录方式，请稍后重试。"}
                  </p>
                  <div>
                    <button
                      type="button"
                      className="cp-btn cp-btn-secondary"
                      onClick={() => {
                        setIdentityFeedback(null);
                        void loadIdentityStatus();
                      }}
                    >
                      重新获取
                    </button>
                  </div>
                </div>
              ) : identityStatus ? (
                <>
                  <div className="cp-grid-2">
                    {(["wechat", "phone"] as const).map((identityType) => {
                      const descriptor = identityStatus.identities[identityType];
                      const label = identityType === "wechat" ? "微信登录" : "手机号登录";
                      const connected = descriptor.state !== "unbound";
                      const confirming = pendingUnbind === identityType;
                      return (
                        <div key={identityType} className="cp-privacy-identity-item">
                          <div className="cp-row-between">
                            <strong className="cp-privacy-identity-label">{label}</strong>
                            <span className={`cp-privacy-identity-state${connected ? " is-connected" : ""}`}>
                              {connected ? "已连接" : "未连接"}
                            </span>
                          </div>
                          <p className="cp-help">
                            {connected ? "已绑定当前账号，页面不展示原始身份信息。" : "当前未连接此登录方式。"}
                          </p>
                          {descriptor.can_unbind ? (
                            confirming ? (
                              <div className="cp-row">
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-danger"
                                  disabled={unbindBusy}
                                  onClick={() => {
                                    void handleConfirmUnbind(identityType);
                                  }}
                                >
                                  {unbindBusy ? "处理中…" : `确认解除${label}`}
                                </button>
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-ghost"
                                  disabled={unbindBusy}
                                  onClick={() => setPendingUnbind(null)}
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <div>
                                <button
                                  type="button"
                                  className="cp-btn cp-btn-outline"
                                  onClick={() => setPendingUnbind(identityType)}
                                >
                                  解除此登录方式
                                </button>
                              </div>
                            )
                          ) : null}
                        </div>
                      );
                    })}
                  </div>

                  {identityFeedback ? (
                    <p
                      className={`cp-privacy-status is-${identityFeedback.tone}`}
                      role={identityFeedback.tone === "error" ? "alert" : "status"}
                      aria-live="polite"
                    >
                      {identityFeedback.text}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* ==================== 数据最小化与归属承诺 ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-commit">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-commit" className="cp-card-title">数据最小化与归属承诺</h2>
            <p className="cp-help">只记录你主动留下的轻练习内容，绝不索取多余个人身份信息。</p>
          </div>

          <ul className="cp-privacy-list">
            <li>
              <strong>免登录体验不采集隐私身份：</strong>
              体验 5 秒分诊、松动完美工坊与科普精读时，无需填写手机号、微信号或真实姓名。
            </li>
            <li>
              <strong>本地与云端记录边界清晰：</strong>
              未登录时的试用记录仅保存在当前设备的浏览器本地；登录账号后，练习与工坊记录才会加密同步至你的云端账户。
            </li>
            <li>
              <strong>个人数据归你所有，绝不出售：</strong>
              所有数据均采用加密传输与存储；绝不向学校、社区或任何合作方回传家长的个人记录或自评结果。
            </li>
          </ul>
        </section>

        {/* ==================== 非医疗边界与永久免费求助入口 ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-boundary">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-boundary" className="cp-card-title">非医疗边界与永久免费求助</h2>
            <p className="cp-help">清楚划定家庭自助练习与专业危机支持的分界。</p>
          </div>

          <p className="cp-privacy-copy">
            心安处仅用于家庭日常情绪稳态与亲子沟通轻练习，不构成精神心理科临床诊断、心理治疗或危机干预。如出现自伤念头、儿童伤害或家庭暴力风险，请直接联系线下专业机构或拨打 24 小时官方免费热线（12356 / 120 / 110 / 12338）。
          </p>

          <div className="cp-row">
            <AppLink to="/emergency" className="cp-btn cp-btn-danger">
              打开永久免费紧急求助
            </AppLink>
          </div>
        </section>
      </div>
    </CompanionShell>
  );
}

/* ==================== Internal-Admin 兼容视图（仅 --mode internal-admin 构建保留） ==================== */
type ConsentItem = {
  user_id: string;
  consent_type: string;
  agreed: boolean;
  verification_status: "verified_participant" | "provenance_unknown" | "not_recorded";
  consent_version: string | null;
  purpose: string | null;
  processor: string | null;
  source: string | null;
  current_record_id: string | null;
  agreed_at: string | null;
  revoked_at: string | null;
};

type ConsentStatus = {
  user_id: string;
  items: ConsentItem[];
};

const CONSENT_LABELS: Record<string, string> = {
  user_agreement: "用户协议",
  privacy_policy: "隐私政策",
  non_diagnostic_notice: "非诊断声明",
  anonymous_research: "匿名研究授权",
  research_authorization: "研究授权",
};

const REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: "待处理",
  processing: "处理中",
  completed: "已完成",
  rejected: "未通过",
  cancelled: "已取消",
};

function InternalAdminPrivacyCenter() {
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<ConsentStatus | null>(null);
  const [revokeStatus, setRevokeStatus] = useState<LoadStatus>("idle");
  const [revokeMessage, setRevokeMessage] = useState("");
  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequest[]>([]);
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus | null>(null);
  const [identityMessage, setIdentityMessage] = useState("");

  const authToken = getStoredAuthToken();
  const authUser = getStoredAuthUser();
  const userId = authUser?.id || getAnonymousUserId();
  const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};
  const apiBase = getApiBaseUrl();

  useEffect(() => {
    void loadStatus();
    void loadPrivacyRequests();
    if (authUser && ["parent", "student", "user"].includes(authUser.role)) {
      void publicAccountApi
        .getIdentityStatus()
        .then(setIdentityStatus)
        .catch(() => setIdentityMessage("登录方式状态暂时没有读取成功，请稍后刷新。"));
    }
  }, []);

  async function unbindIdentity(identityType: "wechat" | "phone") {
    if (!identityStatus) return;
    const label = identityType === "wechat" ? "微信登录" : "手机号登录";
    if (!window.confirm(`确认撤销${label}？这会退出所有设备，但不会删除日记、测评或训练记录。`)) return;
    setIdentityMessage("正在撤销登录方式...");
    try {
      await publicAccountApi.unbindIdentity(identityType, identityStatus.auth_epoch);
      clearAuthSession();
      navigate("/login");
    } catch (error) {
      setIdentityMessage(error instanceof Error ? error.message : "撤销失败，请刷新后重试。");
    }
  }

  async function loadPrivacyRequests() {
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyRequests}?page=1&page_size=20&user_id=${encodeURIComponent(userId)}`, {
        headers: authHeaders,
      });
      const body = await resp.json();
      if (body.ok) setPrivacyRequests(body.data.items ?? []);
    } catch {
      setRevokeMessage("删除申请状态暂时没有读取成功，请稍后重试。");
    }
  }

  async function loadStatus() {
    setStatus("loading");
    setMessage("正在读取授权状态...");
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyConsentStatus}?user_id=${encodeURIComponent(userId)}`, {
        headers: authHeaders,
      });
      const body = await resp.json();
      if (!body.ok) {
        setStatus("error");
        setMessage(body.error?.message ?? "读取失败");
        return;
      }
      setData(body.data);
      setStatus("success");
      setMessage("");
    } catch {
      setStatus("error");
      setMessage("网络请求失败，请确认后端已启动。");
    }
  }

  async function handleRevoke(item: ConsentItem) {
    const consentType = item.consent_type;
    if (!window.confirm(`确认撤回「${CONSENT_LABELS[consentType] ?? consentType}」？撤回后您将不再参与后续研究导出。`)) {
      return;
    }
    setRevokeStatus("loading");
    setRevokeMessage("正在处理...");
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyRevokeConsent}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          user_id: userId,
          consent_type: consentType,
          consent_version: item.consent_version,
          expected_latest_id: item.current_record_id,
          purpose: item.purpose,
          processor: item.processor,
          reason: "用户主动撤回",
        }),
      });
      const body = await resp.json();
      if (body.ok) {
        setRevokeStatus("success");
        setRevokeMessage("已撤回授权。");
        await loadStatus();
      } else {
        setRevokeStatus("error");
        setRevokeMessage(body.error?.message ?? "撤回失败");
      }
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("网络请求失败。");
    }
  }

  async function cancelPrivacyRequest(item: PrivacyRequest) {
    if (!window.confirm("确认取消这条待处理的删除申请？")) return;
    try {
      const key = `privacy-cancel-${item.id}-${Date.now()}`;
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyRequests}/${encodeURIComponent(item.id)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...authHeaders },
        body: JSON.stringify({ reason: "参与者主动取消" }),
      });
      const body = await resp.json();
      if (!body.ok) {
        setRevokeStatus("error");
        setRevokeMessage(body.error?.message ?? "取消失败");
        return;
      }
      setRevokeStatus("success");
      setRevokeMessage("删除申请已取消。");
      await loadPrivacyRequests();
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("网络请求失败，申请状态没有改变。");
    }
  }

  async function appealPrivacyRequest(item: PrivacyRequest) {
    const reason = window.prompt("请补充希望继续核对的内容（必填，不超过500字）：");
    if (!reason?.trim()) return;
    try {
      await publicAccountApi.appealPrivacyRequest(item.id, reason.trim(), `privacy-appeal-${item.id}-${Date.now()}`);
      setRevokeStatus("success");
      setRevokeMessage("申请已重新提交。");
      await loadPrivacyRequests();
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("暂时无法重新提交，请刷新后重试。");
    }
  }

  return (
    <section className="dashboardShell privacyPage" aria-label="隐私中心（内部兼容模式）">
      <PageHeader className="dashboardHeader">
        <div>
          <p className="eyebrow">心安处 · 内部研究授权兼容页</p>
          <h1>隐私中心</h1>
        </div>
        <p className="subtitle">
          {authUser ? "账号编号" : "匿名编号"}：<code>{userId}</code>
        </p>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-privacycenterpage-1", label: "隐私与授权状态" },
          { id: "web-privacycenterpage-2", label: "删除申请进度" },
          { id: "web-privacycenterpage-3", label: "边界说明" },
        ]}
      />

      <section className="guidanceBox" aria-label="隐私说明" id="web-privacycenterpage-1" tabIndex={-1}>
        <h2>关于你的隐私（内部兼容）</h2>
        <ul>
          <li>本系统不要求填写姓名、手机号等强身份信息。</li>
          <li>撤回研究授权后，数据将不再进入后续研究导出。</li>
          <li>系统反馈不构成医学或心理诊断。</li>
        </ul>
      </section>

      {identityStatus ? (
        <section className="guidanceBox" aria-labelledby="identity-status-title">
          <h2 id="identity-status-title">登录方式</h2>
          <p className="subtitle">{identityStatus.privacy_notice}</p>
          <div className="metricGrid">
            {(["wechat", "phone"] as const).map((identityType) => {
              const descriptor = identityStatus.identities[identityType];
              const label = identityType === "wechat" ? "微信登录" : "手机号登录";
              return (
                <div className="metricCard" key={identityType}>
                  <span>{label}</span>
                  <strong>{descriptor.state === "unbound" ? "未连接" : "已连接"}</strong>
                  <small>系统不会在这里显示身份值</small>
                  {descriptor.can_unbind ? (
                    <button className="pill muted" type="button" onClick={() => void unbindIdentity(identityType)}>
                      撤销此登录方式
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          {identityMessage ? <div className="status compact" role="status" aria-live="polite">{identityMessage}</div> : null}
        </section>
      ) : null}

      <div className={`status compact ${status}`}>{message}</div>

      {data ? (
        <section className="metricGrid" aria-label="授权状态">
          {data.items.map((item) => (
            <div className="metricCard" key={item.consent_type}>
              <span>{CONSENT_LABELS[item.consent_type] ?? item.consent_type}</span>
              <strong>
                {item.verification_status === "provenance_unknown" ? "待本人确认" : item.agreed ? "已同意" : "未同意"}
              </strong>
              {item.agreed_at ? <small>同意时间：{item.agreed_at.slice(0, 10)}</small> : null}
              {item.revoked_at ? <small>撤回时间：{item.revoked_at.slice(0, 10)}</small> : null}
              {(item.consent_type === "anonymous_research" || item.consent_type === "research_authorization") && item.agreed ? (
                <button
                  className="pill muted"
                  disabled={revokeStatus === "loading"}
                  onClick={() => void handleRevoke(item)}
                  style={{ marginTop: 8 }}
                >
                  撤回授权
                </button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      <div className={`status compact ${revokeStatus}`} style={{ marginTop: 16 }}>
        {revokeMessage}
      </div>

      <section className="metricGrid" aria-label="数据操作" style={{ marginTop: 24 }}>
        <div className="metricCard">
          <span>导出我的摘要数据</span>
          <strong>JSON</strong>
          <small>不含自由文本原文和联系方式</small>
          <button
            className="pill muted"
            style={{ marginTop: 8 }}
            onClick={async () => {
              try {
                const summary = await publicAccountApi.exportMyPrivacyData(userId);
                const blob = new Blob([JSON.stringify(summary, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `safehome-data-export-${userId.slice(0, 12)}.json`;
                a.click();
                URL.revokeObjectURL(url);
              } catch (error) {
                setRevokeStatus("error");
                setRevokeMessage(formatAccountError(error, "导出失败"));
              }
            }}
          >
            下载摘要
          </button>
        </div>

        <div className="metricCard">
          <span>提交删除请求</span>
          <strong>受控处理</strong>
          <small>先预览范围；正式执行必须满足保存策略、权限和审计门禁</small>
          <button
            className="pill muted"
            style={{ marginTop: 8 }}
            onClick={async () => {
              const reason = window.prompt("请简要说明删除原因（可选）：");
              if (reason === null) return;
              if (!window.confirm("确认提交删除数据请求？此操作不会立即删除数据，请求将进入后台审核队列。")) return;
              try {
                const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyDeleteMyData}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json", ...authHeaders },
                  body: JSON.stringify({ user_id: userId, reason: reason || undefined }),
                });
                const body = await resp.json();
                if (body.ok) {
                  setRevokeStatus("success");
                  setRevokeMessage(body.data.already_active ? "已有一条删除申请正在处理中。" : "删除请求已提交。");
                  await loadPrivacyRequests();
                } else {
                  setRevokeStatus("error");
                  setRevokeMessage(body.error?.message ?? "提交失败");
                }
              } catch {
                setRevokeStatus("error");
                setRevokeMessage("网络请求失败");
              }
            }}
          >
            提交删除请求
          </button>
        </div>
      </section>

      <section className="guidanceBox" aria-label="删除申请状态" style={{ marginTop: 24 }} id="web-privacycenterpage-2" tabIndex={-1}>
        <h2>删除申请进度</h2>
        {privacyRequests.length ? (
          <ul>
            {privacyRequests.map((item) => (
              <li key={item.id}>
                <strong>{REQUEST_STATUS_LABELS[item.status] ?? item.status}</strong>
                {` · 提交于 ${item.created_at.slice(0, 10)} · 更新于 ${item.updated_at.slice(0, 10)}`}
                {item.status === "pending" ? (
                  <button className="pill muted" type="button" onClick={() => void cancelPrivacyRequest(item)} style={{ marginLeft: 10 }}>
                    取消申请
                  </button>
                ) : null}
                {item.status === "rejected" ? (
                  <button className="pill muted" type="button" onClick={() => void appealPrivacyRequest(item)} style={{ marginLeft: 10 }}>
                    补充说明并重新提交
                  </button>
                ) : null}
                {item.participant_notice ? <p>{item.participant_notice}</p> : null}
                {item.execution_proof_hash ? <small className="privacyProof">执行证明：{item.execution_proof_hash}</small> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p>当前没有删除申请。</p>
        )}
      </section>

      <section className="guidanceBox" aria-label="边界说明" style={{ marginTop: 24 }} id="web-privacycenterpage-3" tabIndex={-1}>
        <h2>边界说明</h2>
        <ul>
          <li>撤回授权不影响已保存的数据，仅停止未来研究导出。</li>
          <li>导出摘要不含自由文本原文、联系方式或私密备注。</li>
          <li>如有安全风险或紧急情况，请优先联系线下专业支持。</li>
        </ul>
      </section>
    </section>
  );
}

export function PrivacyCenterPage() {
  if (IS_INTERNAL_ADMIN) {
    return <InternalAdminPrivacyCenter />;
  }
  return <PublicPrivacyCenter2C />;
}
