import { useMemo, useState, useSyncExternalStore } from "react";
import { AmbientCeladonCanvas, resolveCircadianLight } from "../components/AmbientCeladonCanvas";
import { InkBrushUnderline } from "../components/CompanionMotionFx";
import { AuthIntro, PasswordInput } from "../components/WebUi";
import { AppLink, navigate, useLocationState } from "../router";

import {
  clearAuthSession,
  clearPendingLogoutForUser,
  getAuthSessionRevision,
  getStoredAuthToken,
  getStoredAuthUser,
  markPendingLogout,
  saveAuthSession,
  subscribeAuthSession,
} from "../services/authState";
import { formatAccountError as formatSafeHomeError, publicAccountApi as safeHomeApi } from "../services/domains/publicAccountApi";
import type { DataClaimPreview } from "../../../../shared/types/api";
import { DataClaimPrompt } from "../components/DataClaimPrompt";

const IS_INTERNAL_ADMIN = import.meta.env.MODE === "internal-admin";
const STAFF_ROLES = new Set(["admin", "researcher", "supervisor"]);

function resolveSafeNextParam(search?: string): string | null {
  const qs = search !== undefined ? search : typeof window !== "undefined" ? window.location.search : "";
  const raw = new URLSearchParams(qs).get("next") || "";
  if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/api/")) {
    return raw;
  }
  return null;
}

function destinationForRole(role: string, search?: string): string {
  const explicitNext = resolveSafeNextParam(search);
  if (explicitNext) return explicitNext;
  if (STAFF_ROLES.has(role)) return "/dashboard";
  if (IS_INTERNAL_ADMIN && role === "student") return "/student";
  return "/companion";
}

export function LoginPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const { search } = useLocationState();
  const safeNext = resolveSafeNextParam(search);
  const loginHref = safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login";
  const registerHref = safeNext ? `/register?next=${encodeURIComponent(safeNext)}` : "/register";
  const currentUser = getStoredAuthToken() ? getStoredAuthUser() : null;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);
  const [claimPreview, setClaimPreview] = useState<DataClaimPreview | null>(null);
  const [destination, setDestination] = useState("/companion");
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const circadian = useMemo(() => resolveCircadianLight(), []);

  const mustLenOk = newPassword.length >= 12;
  const mustClassesCount =
    Number(/[A-Z]/.test(newPassword)) +
    Number(/[a-z]/.test(newPassword)) +
    Number(/[0-9]/.test(newPassword)) +
    Number(/[^A-Za-z0-9]/.test(newPassword));
  const mustClassesOk = mustClassesCount >= 3;
  const mustMatchOk = confirmPassword.length > 0 && newPassword === confirmPassword;
  const mustMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const showAlreadyLoggedIn = Boolean(currentUser && !mustChangePassword && !claimPreview);
  const currentDisplayName = currentUser?.nickname || currentUser?.username || "当前账号";
  const isCurrentStaff = Boolean(currentUser && STAFF_ROLES.has(currentUser.role));
  const currentEntryHref = currentUser ? destinationForRole(currentUser.role, search) : "/companion";
  const currentEntryLabel = isCurrentStaff ? "进入研究者工作台" : "进入今日工作台";

  async function handleSwitchAccount() {
    if (!currentUser || switchBusy) return;
    setSwitchBusy(true);
    try {
      await safeHomeApi.logout();
      clearPendingLogoutForUser(currentUser.id);
    } catch {
      markPendingLogout(currentUser);
    } finally {
      clearAuthSession();
      setSwitchBusy(false);
      setStatus("idle");
      setMessage("");
      setFieldErrors({});
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === "loading") return;
    const nextErrors: { username?: string; password?: string } = {};
    if (!username.trim()) nextErrors.username = "请填写用户名";
    if (!password) nextErrors.password = "请填写密码";
    if (nextErrors.username || nextErrors.password) {
      setFieldErrors(nextErrors);
      setStatus("error");
      setMessage("请填写用户名和密码");
      return;
    }
    setFieldErrors({});
    setStatus("loading");
    setMessage("正在登录…");
    try {
      const data = await safeHomeApi.login({ username: username.trim(), password });
      saveAuthSession(data.token, data.user);
      const nextDestination = destinationForRole(data.user.role, search);
      if (data.user.must_change_password) {
        setDestination(nextDestination);
        setMustChangePassword(true);
        setStatus("idle");
        setMessage(
          IS_INTERNAL_ADMIN
            ? "首次登录，请先设置新密码。完成后才可进入研究工作台。"
            : "首次登录，请先设置新密码。完成后即可继续使用。",
        );
        return;
      }
      const allowedClaimRoles = IS_INTERNAL_ADMIN ? ["parent", "student", "user"] : ["parent", "user"];
      const preview = allowedClaimRoles.includes(data.user.role)
        ? await safeHomeApi.getDataClaimPreview().catch(() => null)
        : null;
      if (preview?.available) {
        setClaimPreview(preview);
        setDestination(nextDestination);
        setStatus("idle");
        setMessage("登录成功。你可以先决定是否合并本机试用记录。");
        return;
      }
      navigate(nextDestination);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "登录失败，请确认账号密码。"));
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    if (status === "loading") return;
    if (newPassword !== confirmPassword) {
      setStatus("error");
      setMessage("两次输入的新密码不一致。");
      return;
    }
    setStatus("loading");
    setMessage("正在更新密码…");
    try {
      const data = await safeHomeApi.changePassword({
        current_password: password,
        new_password: newPassword,
      });
      saveAuthSession(data.token, data.user);
      navigate(destination);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "密码更新失败，请检查后重试。"));
    }
  }

  async function confirmClaim() {
    if (status === "loading") return;
    if (!claimPreview?.claim_id) return;
    setStatus("loading");
    setMessage("正在合并本机试用记录…");
    try {
      const result = await safeHomeApi.claimAnonymousData(claimPreview.claim_id, claimPreview.version);
      setMessage(`已合并 ${result.total_records} 条记录。`);
      navigate(destination);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "合并失败，请稍后重试。"));
    }
  }

  return (
    <div className="authStageWrap">
      <AmbientCeladonCanvas moodTone="calm" circadian={circadian} className="authAmbientBg" />
      <section className="dashboardShell authPage" aria-label="登录">
        <AuthIntro />
        <div className="dashboardHeader authFormHeader">
          <nav className="authModeSwitch" aria-label="登录与注册切换">
            <AppLink to={loginHref} className="authModeTab is-active" aria-current="page">
              登录
            </AppLink>
            <AppLink to={registerHref} className="authModeTab">
              注册
            </AppLink>
          </nav>
          <div className="cp-thermo-title-wrap">
            <h1>登录</h1>
            <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
          </div>
        <p className="subtitle">
          {IS_INTERNAL_ADMIN
            ? "家长、学生使用已注册账号；研究者、督导和管理员使用项目负责人开通的账号。"
            : (
              <>
                登录后可实现网页与小程序互通，持续保存工坊与练习记录；暂不登录也可先{" "}
                <AppLink className="authInlineLink" to="/h5/triage">免登录体验 5 秒分诊</AppLink>
                。
              </>
            )}
        </p>
      </div>

      {showAlreadyLoggedIn ? (
        <div className="authLoggedInCard" role="region" aria-label="当前已登录账号">
          <p className="authLoggedInLabel">当前已登录</p>
          <p className="authLoggedInName">{currentDisplayName}</p>
          <p className="subtitle">会话保持有效，可直接继续使用，或退出后切换其他账号。</p>
          <div className="authLoggedInActions">
            <AppLink to={currentEntryHref} className="primaryButton authSubmit">
              {currentEntryLabel}
            </AppLink>
            <button
              type="button"
              className="secondaryButton authSwitchBtn"
              disabled={switchBusy}
              onClick={() => { void handleSwitchAccount(); }}
            >
              {switchBusy ? "正在退出…" : "切换其他账号"}
            </button>
          </div>
        </div>
      ) : mustChangePassword ? (
        <form className="authForm" onSubmit={(e) => { void handlePasswordChange(e); }}>
          <h2>首次登录，请先设置新密码</h2>
          <p className="subtitle">新密码至少 12 位，并包含大写字母、小写字母、数字、符号中的至少三类。更新后临时密码和旧会话立即失效。</p>
          <div className="tokenField">
            <label htmlFor="login-new-password">新密码</label>
            <PasswordInput
              id="login-new-password"
              value={newPassword}
              onChange={setNewPassword}
              placeholder="请输入新密码"
              autoComplete="new-password"
              disabled={status === "loading"}
            />
          </div>
          <div className="tokenField">
            <label htmlFor="login-confirm-password">再次输入新密码</label>
            <PasswordInput
              id="login-confirm-password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              placeholder="请再次输入新密码"
              autoComplete="new-password"
              disabled={status === "loading"}
              ariaDescribedBy="login-new-password-checklist"
            />
            <ul id="login-new-password-checklist" className="authChecklist" aria-live="polite">
              <li className={mustLenOk ? "is-met" : ""}>
                <span className="authCheckDot" aria-hidden="true">{mustLenOk ? "✓" : "○"}</span>
                <span>密码长度至少 12 位</span>
              </li>
              <li className={mustClassesOk ? "is-met" : ""}>
                <span className="authCheckDot" aria-hidden="true">{mustClassesOk ? "✓" : "○"}</span>
                <span>包含大写字母、小写字母、数字、符号中的至少三类</span>
              </li>
              <li className={mustMatchOk ? "is-met" : mustMismatch ? "is-warn" : ""}>
                <span className="authCheckDot" aria-hidden="true">{mustMatchOk ? "✓" : mustMismatch ? "!" : "○"}</span>
                <span>{mustMismatch ? "两次输入的新密码不一致" : "两次输入的新密码一致"}</span>
              </li>
            </ul>
          </div>
          {message ? <div className={`status compact ${status}`} role={status === "error" ? "alert" : "status"}>{message}</div> : null}
          <button className="primaryButton authSubmit" type="submit" disabled={status === "loading"}>更新密码并继续</button>
        </form>
      ) : claimPreview ? (
        <DataClaimPrompt
          preview={claimPreview}
          status={status}
          message={message}
          onConfirm={() => { void confirmClaim(); }}
          onSkip={() => navigate(destination)}
        />
      ) : (
        <form className="authForm" onSubmit={(e) => { void handleSubmit(e); }} noValidate>
          <div className="tokenField">
            <label htmlFor="login-username">用户名</label>
            <input
              id="login-username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (fieldErrors.username) setFieldErrors((prev) => ({ ...prev, username: undefined }));
              }}
              placeholder="请输入用户名"
              autoComplete="username"
              aria-invalid={Boolean(fieldErrors.username)}
            />
            {fieldErrors.username ? <span className="authFieldError" role="alert">{fieldErrors.username}</span> : null}
          </div>
          <div className="tokenField">
            <label htmlFor="login-password">密码</label>
            <PasswordInput
              id="login-password"
              value={password}
              onChange={(nextValue) => {
                setPassword(nextValue);
                if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              placeholder="请输入密码"
              autoComplete="current-password"
              disabled={status === "loading"}
            />
            {fieldErrors.password ? <span className="authFieldError" role="alert">{fieldErrors.password}</span> : null}
          </div>
          {message && !fieldErrors.username && !fieldErrors.password ? (
            <div className={`status compact ${status}`} role={status === "error" ? "alert" : "status"} aria-live="polite">{message}</div>
          ) : null}
          <button className="primaryButton authSubmit" type="submit" disabled={status === "loading"}>
            {status === "loading" ? "登录中…" : "登录"}
          </button>
        </form>
      )}

      {IS_INTERNAL_ADMIN ? (
        <details className="authHelp">
          <summary>
            <span>忘记密码，或需要后台账号？</span>
            <svg className="authHelpChevron" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </summary>
          <p>请联系项目负责人核对研究者或管理员账号并安排密码重置。普通注册账号默认无研究工作台访问权限。</p>
          <p>如收到临时密码，请在首次登录时按提示设置新密码；微信一键登录与手机号快捷登录仅在小程序端发起，网页端不会申请或读取手机号。</p>
        </details>
      ) : (
        <details className="authHelp">
          <summary>
            <span>登录遇到问题？</span>
            <svg className="authHelpChevron" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </summary>
          <p>微信一键登录和手机号快捷登录仅在小程序端发起，网页端不会申请或读取手机号。</p>
          <p>日常 5 秒分诊与记录也可通过小程序「心安处」快捷使用；如忘记网页端账号密码，可通过「心安处」官方公众号留言协助处理。请勿在任何练习或记录文本框中填写你的登录密码。</p>
        </details>
      )}

      <p className="authLinks">
        还没有账号？<AppLink to={registerHref}>注册新账号</AppLink>
        <span aria-hidden="true"> ｜ </span>
        <AppLink to="/privacy">隐私中心</AppLink>
      </p>
      </section>
    </div>
  );
}
