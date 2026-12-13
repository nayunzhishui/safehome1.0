// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// Web 隐私中心（Stage 13 · W13-11）：公网 2C 与统一构建均采用青瓷米纸编辑部外壳（CompanionShell），
// 聚焦数据最小化前置、账号安全与主动改密、个人数据摘要导出、已连接登录方式轻列表、底部默认折叠危险操作区（7 天冷静期自助注销）与非医疗热线条；
// 全量统一构建均向已登录用户保留默认折叠的研究授权撤回、受控删除申请记录与家庭绑定直达入口（零原生弹窗，隐藏原始 UUID）。
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CompanionShell } from "../components/CompanionShell";
import { PasswordInput } from "../components/WebUi";
import { AppLink, navigate } from "../router";
import {
  clearAuthSession,
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  saveAuthSession,
  subscribeAuthSession,
} from "../services/authState";
import { getApiBaseUrl } from "../services/domains/httpClient";
import {
  formatAccountError,
  PUBLIC_ACCOUNT_ENDPOINTS as API_ENDPOINTS,
  publicAccountApi,
  type SelfDeleteStatus,
} from "../services/domains/publicAccountApi";
import type { IdentityStatus, PrivacyRequest } from "../../../../shared/types/api";

type LoadStatus = "idle" | "loading" | "success" | "error";

interface PrivacySessionCache {
  key: string;
  selfDeleteData?: SelfDeleteStatus;
  selfDeletePromise?: Promise<SelfDeleteStatus>;
  identityData?: IdentityStatus;
  identityPromise?: Promise<IdentityStatus>;
}

let privacySessionCache: PrivacySessionCache | null = null;

function ensureSessionCache(sessionKey: string): PrivacySessionCache {
  if (!privacySessionCache || privacySessionCache.key !== sessionKey) {
    privacySessionCache = { key: sessionKey };
  }
  return privacySessionCache;
}

function clearSessionCache() {
  privacySessionCache = null;
}

function fetchSelfDeleteOnce(sessionKey: string, force = false): Promise<SelfDeleteStatus> {
  const cache = ensureSessionCache(sessionKey);
  if (!force && cache.selfDeleteData) {
    return Promise.resolve(cache.selfDeleteData);
  }
  if (!force && cache.selfDeletePromise) {
    return cache.selfDeletePromise;
  }
  const req = publicAccountApi
    .getSelfDeleteStatus()
    .then((result) => {
      if (privacySessionCache?.key === sessionKey) {
        privacySessionCache.selfDeleteData = result;
        privacySessionCache.selfDeletePromise = undefined;
      }
      return result;
    })
    .catch((err) => {
      if (privacySessionCache?.key === sessionKey) {
        privacySessionCache.selfDeletePromise = undefined;
      }
      throw err;
    });
  cache.selfDeletePromise = req;
  return req;
}

function fetchIdentityOnce(sessionKey: string, force = false): Promise<IdentityStatus> {
  const cache = ensureSessionCache(sessionKey);
  if (!force && cache.identityData) {
    return Promise.resolve(cache.identityData);
  }
  if (!force && cache.identityPromise) {
    return cache.identityPromise;
  }
  const req = publicAccountApi
    .getIdentityStatus()
    .then((result) => {
      if (privacySessionCache?.key === sessionKey) {
        privacySessionCache.identityData = result;
        privacySessionCache.identityPromise = undefined;
      }
      return result;
    })
    .catch((err) => {
      if (privacySessionCache?.key === sessionKey) {
        privacySessionCache.identityPromise = undefined;
      }
      throw err;
    });
  cache.identityPromise = req;
  return req;
}

function formatRoleLabel(role?: string | null): string {
  if (role === "parent" || role === "user") return "家长账号";
  if (role === "student") return "学生账号";
  if (role === "researcher") return "研究者";
  if (role === "supervisor") return "督导";
  if (role === "admin") return "管理员";
  return "已登录账号";
}

function formatLocalDateTime(iso?: string | null): string {
  const raw = String(iso || "").trim();
  if (!raw) return "待系统确认";
  const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)
    ? `${raw.replace(" ", "T")}Z`
    : raw;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 16).replace("T", " ");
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
  const authToken = getStoredAuthToken();
  const isLoggedIn = Boolean(authUser && authToken);
  const authUserId = authUser?.id || "";
  const sessionKey = isLoggedIn ? `${authUserId}:${authToken.slice(-10)}` : "";

  // 7 天冷静期自助注销状态
  const [selfDeleteStatus, setSelfDeleteStatus] = useState<SelfDeleteStatus | null>(null);
  const [selfDeleteLoadState, setSelfDeleteLoadState] = useState<LoadStatus>("idle");
  const [selfDeleteBusy, setSelfDeleteBusy] = useState(false);
  const [selfDeleteFeedback, setSelfDeleteFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [dangerZoneOpen, setDangerZoneOpen] = useState(false);

  // 未登录态：清空本机匿名试用记录
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [localClearNotice, setLocalClearNotice] = useState("");

  // 主动修改密码折叠入口
  const [passwordPanelOpen, setPasswordPanelOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);

  // 数据摘要导出
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);

  // 已连接登录方式（微信 / 手机号）
  const [identityStatus, setIdentityStatus] = useState<IdentityStatus | null>(null);
  const [identityLoadState, setIdentityLoadState] = useState<LoadStatus>("idle");
  const [identityFeedback, setIdentityFeedback] = useState<{ tone: "info" | "error" | "success"; text: string } | null>(null);
  const [pendingUnbind, setPendingUnbind] = useState<"wechat" | "phone" | null>(null);
  const [unbindBusy, setUnbindBusy] = useState(false);

  const loadSelfDeleteStatus = useCallback(
    async (force = false) => {
      if (!sessionKey) {
        clearSessionCache();
        setSelfDeleteStatus(null);
        setSelfDeleteLoadState("idle");
        return;
      }
      setSelfDeleteLoadState("loading");
      try {
        const result = await fetchSelfDeleteOnce(sessionKey, force);
        setSelfDeleteStatus(result);
        setSelfDeleteLoadState("success");
      } catch (error) {
        setSelfDeleteLoadState("error");
        setSelfDeleteFeedback({
          tone: "error",
          text: formatAccountError(error, "暂时未能读取当前账号的注销状态，请稍后重试。"),
        });
      }
    },
    [sessionKey],
  );

  const loadIdentityStatus = useCallback(
    async (force = false) => {
      if (!sessionKey) {
        setIdentityStatus(null);
        setIdentityLoadState("idle");
        setIdentityFeedback(null);
        return;
      }
      setIdentityLoadState("loading");
      try {
        const res = await fetchIdentityOnce(sessionKey, force);
        setIdentityStatus(res);
        setIdentityLoadState("success");
        setIdentityFeedback(null);
      } catch (error) {
        setIdentityStatus(null);
        setIdentityLoadState("error");
        setIdentityFeedback({
          tone: "error",
          text: formatAccountError(error, "暂时未能获取已连接登录方式，不影响正常使用，请稍后重试。"),
        });
      }
    },
    [sessionKey],
  );

  useEffect(() => {
    let active = true;
    if (!sessionKey) {
      clearSessionCache();
      setSelfDeleteStatus(null);
      setSelfDeleteLoadState("idle");
      setIdentityStatus(null);
      setIdentityLoadState("idle");
      return;
    }

    setSelfDeleteLoadState("loading");
    void fetchSelfDeleteOnce(sessionKey)
      .then((result) => {
        if (!active) return;
        setSelfDeleteStatus(result);
        setSelfDeleteLoadState("success");
      })
      .catch((error) => {
        if (!active) return;
        setSelfDeleteLoadState("error");
        setSelfDeleteFeedback({
          tone: "error",
          text: formatAccountError(error, "暂时未能读取当前账号的注销状态，请稍后重试。"),
        });
      });

    setIdentityLoadState("loading");
    void fetchIdentityOnce(sessionKey)
      .then((res) => {
        if (!active) return;
        setIdentityStatus(res);
        setIdentityLoadState("success");
        setIdentityFeedback(null);
      })
      .catch((error) => {
        if (!active) return;
        setIdentityStatus(null);
        setIdentityLoadState("error");
        setIdentityFeedback({
          tone: "error",
          text: formatAccountError(error, "暂时未能获取已连接登录方式，不影响正常使用，请稍后重试。"),
        });
      });

    return () => {
      active = false;
    };
  }, [sessionKey]);

  const isCoolingOff = Boolean(
    selfDeleteStatus &&
      (selfDeleteStatus.status === "cooling_off" ||
        selfDeleteStatus.status === "scheduled" ||
        selfDeleteStatus.can_cancel),
  );

  async function handleChangePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!isLoggedIn || passwordBusy) return;
    if (!currentPassword) {
      setPasswordFeedback({ tone: "error", text: "请输入当前密码。" });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordFeedback({ tone: "error", text: "新密码至少需要 8 个字符。" });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({ tone: "error", text: "两次输入的新密码不一致。" });
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordFeedback({ tone: "error", text: "新密码不能与当前密码相同。" });
      return;
    }
    setPasswordBusy(true);
    setPasswordFeedback(null);
    try {
      const updated = await publicAccountApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      saveAuthSession(updated.token, updated.user);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPasswordPanelOpen(false);
      setPasswordFeedback({
        tone: "success",
        text: "密码已更新。其他设备的旧会话已自动失效，当前页面继续保持登录。",
      });
    } catch (error) {
      setPasswordFeedback({
        tone: "error",
        text: formatAccountError(error, "密码修改未能完成，请检查当前密码或新密码强度后重试。"),
      });
    } finally {
      setPasswordBusy(false);
    }
  }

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
      if (privacySessionCache && privacySessionCache.key === sessionKey) {
        privacySessionCache.selfDeleteData = next;
      }
      setSelfDeleteStatus(next);
      setSelfDeleteLoadState("success");
      setConfirmDeleteChecked(false);
      setDeleteReason("");
      setDangerZoneOpen(false);
      setSelfDeleteFeedback({
        tone: "success",
        text: next.already_scheduled
          ? "当前账号已处于 7 天冷静期，期内可随时在页面顶部撤销。"
          : "已提交注销申请并进入 7 天冷静期。期内如改变主意，可随时在页面顶部一键撤销。",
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
      if (privacySessionCache && privacySessionCache.key === sessionKey) {
        privacySessionCache.selfDeleteData = next;
      }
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
        text: "个人数据摘要（JSON）已开始下载。",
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
      clearSessionCache();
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

  const displayName = authUser?.nickname || authUser?.username || "心安家长";

  return (
    <CompanionShell
      title="隐私中心"
      subtitle="数据最小化、归属透明，所有个人记录由你自主查看、导出与管理。"
    >
      <div className="cp-privacy-column">
        {/* ==================== 仅在 7 天冷静期内才置顶的撤销条 ==================== */}
        {isLoggedIn && isCoolingOff && selfDeleteStatus ? (
          <section className="cp-privacy-cooling" role="status" aria-live="polite" aria-label="账号处于注销冷静期">
            <div className="cp-stack-sm">
              <span className="cp-kicker cp-kicker-warm">
                账号正处于 {selfDeleteStatus.cooling_off_days || 7} 天注销冷静期
              </span>
              <p className="cp-privacy-copy">
                系统预计将于{" "}
                <strong className="cp-tabular">{formatLocalDateTime(selfDeleteStatus.scheduled_delete_at)}</strong>{" "}
                自动永久清除你的云端记录与会话。在此之前的任意时间，你都可以点击下方按钮一键撤销，保留全部记录。
              </p>
              {selfDeleteStatus.requested_at ? (
                <p className="cp-help cp-tabular">申请提交时间：{formatLocalDateTime(selfDeleteStatus.requested_at)}</p>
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
          </section>
        ) : null}

        {selfDeleteFeedback ? (
          <p
            className={`cp-privacy-status is-${selfDeleteFeedback.tone}`}
            role={selfDeleteFeedback.tone === "error" ? "alert" : "status"}
            aria-live="polite"
          >
            {selfDeleteFeedback.text}
          </p>
        ) : null}

        {/* ==================== ① 数据最小化与归属承诺（前置） ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-commit">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-commit" className="cp-card-title">数据最小化与归属承诺</h2>
          </div>

          <ul className="cp-privacy-list">
            <li>
              <strong>免登录体验不采集强身份</strong>
              <p>体验 5 秒分诊、松动完美工坊与科普精读时，无需填写手机号、微信号或真实姓名。</p>
            </li>
            <li>
              <strong>本地与云端记录分界清晰</strong>
              <p>未登录时的试用记录仅保存在当前设备的浏览器本地；登录账号后，练习与工坊记录才会加密保存至你的云端账户。</p>
            </li>
            <li>
              <strong>个人数据归你所有，绝不出售或回传</strong>
              <p>所有记录均采用加密传输与存储；绝不向学校、社区或任何第三方回传家长的个人记录或自评结果。</p>
            </li>
          </ul>
        </section>

        {/* ==================== ② 账号安全、修改密码与数据摘要导出 ==================== */}
        <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-account">
          <div className="cp-privacy-head">
            <h2 id="privacy-sec-account" className="cp-card-title">账号安全与个人数据摘要</h2>
          </div>

          {/* 账号概览 */}
          <div className="cp-privacy-subblock">
            <div className="cp-row-between cp-privacy-account-row">
              <div className="cp-stack-xs">
                <strong className="cp-privacy-subtitle">
                  {isLoggedIn ? displayName : "当前处于免登录试用状态"}
                </strong>
                <p className="cp-help">
                  {isLoggedIn
                    ? `${formatRoleLabel(authUser?.role)}，记录已按账号隔离保存。`
                    : "当前试用记录仅保存在本机浏览器中；登录账号后可管理密码与导出摘要。"}
                </p>
              </div>
              {isLoggedIn ? (
                <span className="cp-privacy-identity-state is-connected">已登录</span>
              ) : (
                <AppLink to="/login?next=%2Fprivacy" className="cp-btn cp-btn-secondary">
                  登录账号
                </AppLink>
              )}
            </div>
          </div>

          {/* 主动修改密码折叠入口 */}
          {isLoggedIn ? (
            <div className="cp-privacy-subblock">
              <div className="cp-row-between">
                <div className="cp-stack-xs">
                  <strong className="cp-privacy-subtitle">修改登录密码</strong>
                  <p className="cp-help">建议定期更换高强度密码；更新后其他设备会话将自动退出。</p>
                </div>
                <button
                  type="button"
                  className="cp-btn cp-btn-outline"
                  aria-expanded={passwordPanelOpen}
                  onClick={() => {
                    setPasswordPanelOpen((open) => !open);
                    setPasswordFeedback(null);
                  }}
                >
                  {passwordPanelOpen ? "收起" : "修改密码"}
                </button>
              </div>

              {passwordPanelOpen ? (
                <form className="cp-privacy-password-form" onSubmit={(event) => void handleChangePassword(event)}>
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="privacy-current-password">当前密码</label>
                    <PasswordInput
                      id="privacy-current-password"
                      value={currentPassword}
                      onChange={setCurrentPassword}
                      placeholder="请输入当前密码"
                      autoComplete="current-password"
                      disabled={passwordBusy}
                    />
                  </div>
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="privacy-new-password">新密码</label>
                    <PasswordInput
                      id="privacy-new-password"
                      value={newPassword}
                      onChange={setNewPassword}
                      placeholder="至少 8 个字符"
                      autoComplete="new-password"
                      disabled={passwordBusy}
                    />
                  </div>
                  <div className="cp-field">
                    <label className="cp-label" htmlFor="privacy-confirm-password">确认新密码</label>
                    <PasswordInput
                      id="privacy-confirm-password"
                      value={confirmNewPassword}
                      onChange={setConfirmNewPassword}
                      placeholder="请再次输入新密码"
                      autoComplete="new-password"
                      disabled={passwordBusy}
                    />
                  </div>
                  <div className="cp-row">
                    <button type="submit" className="cp-btn cp-btn-primary" disabled={passwordBusy}>
                      {passwordBusy ? "正在更新…" : "确认修改密码"}
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost"
                      disabled={passwordBusy}
                      onClick={() => {
                        setPasswordPanelOpen(false);
                        setCurrentPassword("");
                        setNewPassword("");
                        setConfirmNewPassword("");
                        setPasswordFeedback(null);
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              ) : null}

              {passwordFeedback ? (
                <p
                  className={`cp-privacy-status is-${passwordFeedback.tone}`}
                  role={passwordFeedback.tone === "error" ? "alert" : "status"}
                  aria-live="polite"
                >
                  {passwordFeedback.text}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* 下载个人数据摘要（JSON） */}
          <div className="cp-privacy-subblock">
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <strong className="cp-privacy-subtitle">下载个人数据摘要（JSON）</strong>
                <p className="cp-help">包含账户与练习汇总统计，不含联系方式或敏感私密备注。</p>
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
                  登录后下载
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

          {isLoggedIn && (authUser?.role === "parent" || authUser?.role === "student") ? (
            <div className="cp-privacy-subblock">
              <div className="cp-row-between">
                <div className="cp-stack-xs">
                  <strong className="cp-privacy-subtitle">家庭关联与 10 位绑定码</strong>
                  <p className="cp-help">生成或输入一次性 10 位数字绑定码，随时可由任一方撤销关联。</p>
                </div>
                <AppLink to="/family" className="cp-btn cp-btn-outline">
                  管理家庭绑定 →
                </AppLink>
              </div>
            </div>
          ) : null}
        </section>

        {/* ==================== ③ 已连接的登录方式（2 行轻列表，去双灰盒套娃） ==================== */}
        {isLoggedIn ? (
          <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-identities">
            <div className="cp-privacy-head">
              <h2 id="privacy-sec-identities" className="cp-card-title">已连接的登录方式</h2>
              <p className="cp-help">
                页面不展示微信号或手机号原文；解除登录方式会退出全部设备，不会删除你的练习记录。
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
                      void loadIdentityStatus(true);
                    }}
                  >
                    重新获取
                  </button>
                </div>
              </div>
            ) : identityStatus ? (
              <>
                <ul className="cp-privacy-identity-list">
                  {(["wechat", "phone"] as const).map((identityType) => {
                    const descriptor = identityStatus.identities[identityType];
                    const label = identityType === "wechat" ? "微信登录" : "手机号登录";
                    const connected = descriptor.state !== "unbound";
                    const confirming = pendingUnbind === identityType;
                    const unboundHint =
                      identityType === "wechat"
                        ? "未连接；微信快捷登录可在小程序端绑定。"
                        : "未连接；手机号快捷登录可在小程序端绑定。";
                    return (
                      <li key={identityType} className="cp-privacy-identity-row">
                        <div className="cp-privacy-identity-meta">
                          <div className="cp-privacy-identity-title">
                            <strong className="cp-privacy-identity-label">{label}</strong>
                            <span className={`cp-privacy-identity-state${connected ? " is-connected" : ""}`}>
                              {connected ? "已连接" : "未连接"}
                            </span>
                          </div>
                          <p className="cp-help">
                            {connected ? "已绑定当前账号，页面不展示原始身份信息。" : unboundHint}
                          </p>
                        </div>

                        {descriptor.can_unbind ? (
                          <div className="cp-privacy-identity-action">
                            {confirming ? (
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
                              <button
                                type="button"
                                className="cp-btn cp-btn-outline"
                                onClick={() => setPendingUnbind(identityType)}
                              >
                                解除连接
                              </button>
                            )}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>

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
          </section>
        ) : null}

        {/* ==================== 已登录可见：默认折叠「研究授权与受控删除申请记录」 ==================== */}
        {isLoggedIn && authUserId ? (
          <InternalResearchPrivacyPanel userId={authUserId} authToken={authToken} />
        ) : null}

        {/* ==================== ④ 底部默认折叠「危险操作区」 ==================== */}
        <section className="cp-card cp-privacy-section cp-privacy-danger-zone" aria-labelledby="privacy-sec-danger">
          <div className="cp-row-between cp-privacy-danger-head">
            <div className="cp-stack-xs">
              <h2 id="privacy-sec-danger" className="cp-card-title">危险操作区</h2>
              <p className="cp-help">
                {isLoggedIn
                  ? "账号自助注销（提交后保留 7 天冷静期，期满自动清除云端记录）。"
                  : "清空当前浏览器本地保存的匿名试用记录与草稿。"}
              </p>
            </div>
            <button
              type="button"
              className="cp-btn cp-btn-outline cp-privacy-danger-toggle"
              aria-expanded={dangerZoneOpen}
              onClick={() => setDangerZoneOpen((open) => !open)}
            >
              {dangerZoneOpen ? "收起" : "展开操作"}
            </button>
          </div>

          {dangerZoneOpen ? (
            <div className="cp-privacy-danger-body">
              {!isLoggedIn ? (
                <div className="cp-stack">
                  <p className="cp-privacy-copy">
                    你当前处于免登录试用状态，本机记录不会同步至云端。清空后当前浏览器中的分诊记录、工坊草稿与收藏无法恢复。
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
                        void loadSelfDeleteStatus(true);
                      }}
                    >
                      重新读取状态
                    </button>
                  </div>
                </div>
              ) : isCoolingOff && selfDeleteStatus ? (
                <p className="cp-privacy-copy">
                  当前账号已提交注销申请，冷静期撤销入口已置顶在页面最上方，随时可一键撤销。
                </p>
              ) : (
                <form className="cp-stack" onSubmit={(event) => void handleRequestSelfDelete(event)}>
                  {selfDeleteStatus?.status === "cancelled" && selfDeleteStatus.cancelled_at ? (
                    <p className="cp-help cp-tabular">
                      你曾于 {formatLocalDateTime(selfDeleteStatus.cancelled_at)} 撤销过一次注销申请，当前账号正常使用中。
                    </p>
                  ) : null}

                  <p className="cp-privacy-copy">
                    自助注销无需人工审批。提交申请满 7 天后，系统将自动永久清除你的云端个人记录与登录会话。
                  </p>

                  <label className={`cp-privacy-check${confirmDeleteChecked ? " is-checked" : ""}`}>
                    <input
                      type="checkbox"
                      checked={confirmDeleteChecked}
                      onChange={(event) => setConfirmDeleteChecked(event.target.checked)}
                    />
                    <span className="cp-privacy-check-box" aria-hidden="true">
                      {confirmDeleteChecked ? (
                        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 8.5 6.5 12 13 4.5" />
                        </svg>
                      ) : null}
                    </span>
                    <span>我已了解上述后果，确认发起账号注销（7 天内随时可回本页撤销）</span>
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
                      className="cp-btn cp-btn-danger cp-privacy-danger-submit"
                      disabled={!confirmDeleteChecked || selfDeleteBusy}
                    >
                      {selfDeleteBusy ? "正在提交申请…" : "发起账号注销"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
        </section>

        {/* ==================== ⑤ 轻量底栏非医疗边界、隐私联系邮箱与官方求助热线条 ==================== */}
        <footer className="cp-privacy-boundary-strip" aria-label="非医疗边界与紧急求助">
          <div className="cp-stack-xs">
            <p className="cp-privacy-boundary-text">
              心安处仅用于家庭日常情绪稳态与亲子沟通轻练习，不构成临床诊断、心理治疗或危机干预；遇紧急危险请拨打 24 小时官方求助热线 12356 / 120 / 110 / 12338。
            </p>
            <p className="cp-help cp-copy-flush">
              隐私咨询、研究授权与数据权利联系邮箱：{" "}
              <a className="cp-text-link" href="mailto:3225740550@qq.com">
                3225740550@qq.com
              </a>
            </p>
          </div>
          <AppLink to="/emergency" className="cp-privacy-boundary-link">
            紧急求助指南
          </AppLink>
        </footer>
      </div>
    </CompanionShell>
  );
}

/* ==================== Internal-Admin 折叠子卡（仅 --mode internal-admin 构建保留） ==================== */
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

function InternalResearchPrivacyPanel({
  userId,
  authToken,
}: {
  userId: string;
  authToken: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [status, setStatus] = useState<LoadStatus>("idle");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<ConsentStatus | null>(null);
  const [revokeStatus, setRevokeStatus] = useState<LoadStatus>("idle");
  const [revokeMessage, setRevokeMessage] = useState("");
  const [privacyRequests, setPrivacyRequests] = useState<PrivacyRequest[]>([]);

  const [pendingRevokeType, setPendingRevokeType] = useState<string | null>(null);
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [appealingId, setAppealingId] = useState<string | null>(null);
  const [appealReason, setAppealReason] = useState("");
  const [deleteFormOpen, setDeleteFormOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmStep, setDeleteConfirmStep] = useState(false);

  const apiBase = getApiBaseUrl();
  const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};

  const loadPrivacyRequests = useCallback(async () => {
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyRequests}?page=1&page_size=20&user_id=${encodeURIComponent(userId)}`, {
        headers: authHeaders,
      });
      const body = await resp.json();
      if (body.ok) setPrivacyRequests(body.data.items ?? []);
    } catch {
      setRevokeMessage("删除申请状态暂时没有读取成功，请稍后重试。");
    }
  }, [apiBase, userId, authToken]);

  const loadStatus = useCallback(async () => {
    setStatus("loading");
    setMessage("正在读取研究授权状态…");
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
  }, [apiBase, userId, authToken]);

  useEffect(() => {
    setLoadedOnce(false);
    setData(null);
    setPrivacyRequests([]);
  }, [userId]);

  useEffect(() => {
    if (!expanded || loadedOnce) return;
    setLoadedOnce(true);
    void loadStatus();
    void loadPrivacyRequests();
  }, [expanded, loadedOnce, loadStatus, loadPrivacyRequests]);

  async function confirmRevoke(item: ConsentItem) {
    setRevokeStatus("loading");
    setRevokeMessage("正在处理…");
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyRevokeConsent}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          user_id: userId,
          consent_type: item.consent_type,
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
        setRevokeMessage("已撤回研究授权，今后将不再进入研究导出。");
        setPendingRevokeType(null);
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

  async function confirmCancelPrivacyRequest(item: PrivacyRequest) {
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
      setRevokeMessage("受控删除申请已取消。");
      setPendingCancelId(null);
      await loadPrivacyRequests();
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("网络请求失败，申请状态没有改变。");
    }
  }

  async function submitAppealPrivacyRequest(item: PrivacyRequest) {
    const trimmed = appealReason.trim();
    if (!trimmed) {
      setRevokeStatus("error");
      setRevokeMessage("请填写希望继续核对的内容。");
      return;
    }
    try {
      await publicAccountApi.appealPrivacyRequest(item.id, trimmed.slice(0, 500), `privacy-appeal-${item.id}-${Date.now()}`);
      setRevokeStatus("success");
      setRevokeMessage("补充说明已重新提交。");
      setAppealingId(null);
      setAppealReason("");
      await loadPrivacyRequests();
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("暂时无法重新提交，请刷新后重试。");
    }
  }

  async function submitDeleteRequest() {
    try {
      const resp = await fetch(`${apiBase}${API_ENDPOINTS.privacyDeleteMyData}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ user_id: userId, reason: deleteReason.trim() || undefined }),
      });
      const body = await resp.json();
      if (body.ok) {
        setRevokeStatus("success");
        setRevokeMessage(body.data.already_active ? "已有一条删除申请正在处理中。" : "受控删除申请已提交。");
        setDeleteFormOpen(false);
        setDeleteConfirmStep(false);
        setDeleteReason("");
        await loadPrivacyRequests();
      } else {
        setRevokeStatus("error");
        setRevokeMessage(body.error?.message ?? "提交失败");
      }
    } catch {
      setRevokeStatus("error");
      setRevokeMessage("网络请求失败");
    }
  }

  return (
    <section className="cp-card cp-privacy-section" aria-labelledby="privacy-sec-research">
      <div className="cp-row-between cp-privacy-danger-head">
        <div className="cp-stack-xs">
          <h2 id="privacy-sec-research" className="cp-card-title">研究授权与受控删除记录（可选）</h2>
          <p className="cp-help">查看或撤回研究授权，以及追踪经由研究队列处理的受控删除申请。</p>
        </div>
        <button
          type="button"
          className="cp-btn cp-btn-outline"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? "收起" : "展开查看"}
        </button>
      </div>

      {expanded ? (
        <div className="cp-stack cp-privacy-research-body">
          {message ? (
            <p className={`cp-privacy-status is-${status === "error" ? "error" : "info"}`} role={status === "error" ? "alert" : "status"}>
              {message}
            </p>
          ) : null}

          {revokeMessage ? (
            <p
              className={`cp-privacy-status is-${revokeStatus === "error" ? "error" : revokeStatus === "success" ? "success" : "info"}`}
              role={revokeStatus === "error" ? "alert" : "status"}
            >
              {revokeMessage}
            </p>
          ) : null}

          {data?.items?.length ? (
            <div className="cp-stack-sm">
              <strong className="cp-privacy-subtitle">各项协议与研究授权状态</strong>
              <ul className="cp-privacy-consent-list">
                {data.items.map((item) => {
                  const label = CONSENT_LABELS[item.consent_type] ?? item.consent_type;
                  const canRevoke =
                    (item.consent_type === "anonymous_research" || item.consent_type === "research_authorization") &&
                    item.agreed;
                  const confirming = pendingRevokeType === item.consent_type;
                  return (
                    <li key={item.consent_type} className="cp-privacy-consent-row">
                      <div className="cp-stack-xs">
                        <div className="cp-privacy-identity-title">
                          <strong>{label}</strong>
                          <span className={`cp-privacy-identity-state${item.agreed ? " is-connected" : ""}`}>
                            {item.verification_status === "provenance_unknown" ? "待本人确认" : item.agreed ? "已同意" : "未同意"}
                          </span>
                        </div>
                        {item.agreed_at ? (
                          <span className="cp-help cp-tabular">同意时间：{formatLocalDateTime(item.agreed_at)}</span>
                        ) : null}
                        {item.revoked_at ? (
                          <span className="cp-help cp-tabular">撤回时间：{formatLocalDateTime(item.revoked_at)}</span>
                        ) : null}
                      </div>
                      {canRevoke ? (
                        confirming ? (
                          <div className="cp-row">
                            <button
                              type="button"
                              className="cp-btn cp-btn-danger cp-btn-sm"
                              disabled={revokeStatus === "loading"}
                              onClick={() => void confirmRevoke(item)}
                            >
                              确认撤回
                            </button>
                            <button
                              type="button"
                              className="cp-btn cp-btn-ghost cp-btn-sm"
                              onClick={() => setPendingRevokeType(null)}
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="cp-btn cp-btn-outline cp-btn-sm"
                            disabled={revokeStatus === "loading"}
                            onClick={() => setPendingRevokeType(item.consent_type)}
                          >
                            撤回授权
                          </button>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="cp-privacy-subblock">
            <div className="cp-row-between">
              <div className="cp-stack-xs">
                <strong className="cp-privacy-subtitle">研究数据受控删除申请</strong>
                <p className="cp-help">若曾参与课题研究并希望单独申请从研究库中清理数据，可在此提交或查看进度。</p>
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                aria-expanded={deleteFormOpen}
                onClick={() => {
                  setDeleteFormOpen((open) => !open);
                  setDeleteConfirmStep(false);
                }}
              >
                {deleteFormOpen ? "收起申请" : "提交研究删除申请"}
              </button>
            </div>

            {deleteFormOpen ? (
              <div className="cp-stack-sm">
                <div className="cp-field">
                  <label className="cp-label" htmlFor="research-delete-reason">原因说明（可选）</label>
                  <input
                    id="research-delete-reason"
                    className="cp-input"
                    value={deleteReason}
                    maxLength={500}
                    onChange={(event) => setDeleteReason(event.target.value)}
                    placeholder="可简要说明原因或留空"
                  />
                </div>
                {!deleteConfirmStep ? (
                  <div className="cp-row">
                    <button type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={() => setDeleteConfirmStep(true)}>
                      下一步确认
                    </button>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost cp-btn-sm"
                      onClick={() => {
                        setDeleteFormOpen(false);
                        setDeleteReason("");
                      }}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <div className="cp-privacy-confirm-box cp-stack-sm">
                    <p className="cp-privacy-copy">确认提交受控删除申请？提交后将由管理员复核范围并保留处理存证。</p>
                    <div className="cp-row">
                      <button type="button" className="cp-btn cp-btn-danger cp-btn-sm" onClick={() => void submitDeleteRequest()}>
                        确认提交申请
                      </button>
                      <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={() => setDeleteConfirmStep(false)}>
                        返回修改
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {privacyRequests.length > 0 ? (
              <ul className="cp-privacy-consent-list">
                {privacyRequests.map((item) => (
                  <li key={item.id} className="cp-privacy-consent-row">
                    <div className="cp-stack-xs">
                      <div className="cp-privacy-identity-title">
                        <strong>{REQUEST_STATUS_LABELS[item.status] ?? item.status}</strong>
                        <span className="cp-help cp-tabular">
                          提交于 {formatLocalDateTime(item.created_at)}
                        </span>
                      </div>
                      {item.participant_notice ? <p className="cp-help">{item.participant_notice}</p> : null}
                      {item.execution_proof_hash ? <span className="cp-help">已生成执行存证记录</span> : null}
                      {appealingId === item.id ? (
                        <div className="cp-stack-xs">
                          <textarea
                            className="cp-textarea cp-privacy-textarea"
                            value={appealReason}
                            maxLength={500}
                            onChange={(event) => setAppealReason(event.target.value)}
                            placeholder="请补充希望继续核对的内容（不超过 500 字）"
                          />
                          <div className="cp-row">
                            <button type="button" className="cp-btn cp-btn-primary cp-btn-sm" onClick={() => void submitAppealPrivacyRequest(item)}>
                              提交补充说明
                            </button>
                            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={() => { setAppealingId(null); setAppealReason(""); }}>
                              取消
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                    <div className="cp-row">
                      {item.status === "pending" ? (
                        pendingCancelId === item.id ? (
                          <>
                            <button type="button" className="cp-btn cp-btn-danger cp-btn-sm" onClick={() => void confirmCancelPrivacyRequest(item)}>
                              确认取消
                            </button>
                            <button type="button" className="cp-btn cp-btn-ghost cp-btn-sm" onClick={() => setPendingCancelId(null)}>
                              保留
                            </button>
                          </>
                        ) : (
                          <button type="button" className="cp-btn cp-btn-outline cp-btn-sm" onClick={() => setPendingCancelId(item.id)}>
                            取消申请
                          </button>
                        )
                      ) : null}
                      {item.status === "rejected" ? (
                        <button
                          type="button"
                          className="cp-btn cp-btn-outline cp-btn-sm"
                          onClick={() => {
                            setAppealingId(appealingId === item.id ? null : item.id);
                            setAppealReason("");
                          }}
                        >
                          {appealingId === item.id ? "收起申诉" : "补充说明重提"}
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cp-help">当前没有研究受控删除申请记录。</p>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function PrivacyCenterPage() {
  return <PublicPrivacyCenter2C />;
}
