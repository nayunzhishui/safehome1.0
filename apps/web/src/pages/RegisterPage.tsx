import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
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
import { DataClaimPrompt } from "../components/DataClaimPrompt";
import type { DataClaimPreview } from "../../../../shared/types/api";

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
  return role === "student" ? "/student" : "/companion";
}

const INTERNAL_ROLES = [
  { value: "parent", label: "家长" },
  { value: "student", label: "学生" },
];

export function RegisterPage() {
  useSyncExternalStore(subscribeAuthSession, getAuthSessionRevision, getAuthSessionRevision);
  const { search } = useLocationState();
  const safeNext = resolveSafeNextParam(search);
  const loginHref = safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login";
  const registerHref = safeNext ? `/register?next=${encodeURIComponent(safeNext)}` : "/register";
  const currentUser = getStoredAuthToken() ? getStoredAuthUser() : null;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [role, setRole] = useState("parent");
  const [studentEntryEnabled, setStudentEntryEnabled] = useState(true);
  const [nickname, setNickname] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string; confirmPassword?: string }>({});
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);
  const [claimPreview, setClaimPreview] = useState<DataClaimPreview | null>(null);
  const [destination, setDestination] = useState("/companion");
  const circadian = useMemo(() => resolveCircadianLight(), []);

  useEffect(() => {
    let active = true;
    safeHomeApi
      .getAuthCapabilities()
      .then((caps) => {
        if (!active) return;
        if (caps && caps.student_entry_enabled === false) {
          setStudentEntryEnabled(false);
          setRole("parent");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const showAlreadyLoggedIn = Boolean(currentUser && !claimPreview);
  const currentDisplayName = currentUser?.nickname || currentUser?.username || "当前账号";
  const isCurrentStaff = Boolean(currentUser && STAFF_ROLES.has(currentUser.role));
  const currentEntryHref = currentUser ? destinationForRole(currentUser.role, search) : "/companion";
  const currentEntryLabel = isCurrentStaff ? "进入研究者工作台" : "进入今日工作台";

  const passwordLengthOk = password.length >= 8;
  const passwordMatchOk = confirmPassword.length > 0 && password === confirmPassword;
  const passwordMismatch = confirmPassword.length > 0 && password !== confirmPassword;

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
    const nextErrors: { username?: string; password?: string; confirmPassword?: string } = {};
    if (username.trim().length < 3) {
      nextErrors.username = "用户名至少需要 3 个字符";
    }
    if (password.length < 8) {
      nextErrors.password = "密码至少需要 8 个字符";
    }
    if (!confirmPassword) {
      nextErrors.confirmPassword = "请再次输入密码以确认";
    } else if (password !== confirmPassword) {
      nextErrors.confirmPassword = "两次输入的密码不一致";
    }
    if (nextErrors.username || nextErrors.password || nextErrors.confirmPassword) {
      setFieldErrors(nextErrors);
      setStatus("error");
      setMessage(nextErrors.username || nextErrors.password || nextErrors.confirmPassword || "请检查填写信息");
      return;
    }
    setFieldErrors({});
    setStatus("loading");
    setMessage("正在注册…");
    try {
      const data = await safeHomeApi.register({
        username: username.trim(),
        password,
        role: studentEntryEnabled ? role : "parent",
        nickname: nickname.trim() || undefined,
      });
      saveAuthSession(data.token, data.user);
      const nextDestination = destinationForRole(data.user.role, search);
      const preview = await safeHomeApi.getDataClaimPreview().catch(() => null);
      if (preview?.available) {
        setClaimPreview(preview);
        setDestination(nextDestination);
        setStatus("idle");
        setMessage("注册成功。你可以先决定是否合并本机试用记录。");
        return;
      }
      navigate(nextDestination);
    } catch (error) {
      setStatus("error");
      setMessage(formatSafeHomeError(error, "注册失败，请稍后重试。"));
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
      setMessage(formatSafeHomeError(error, "合并失败，请稍后重新登录处理。"));
    }
  }

  return (
    <div className="authStageWrap">
      <AmbientCeladonCanvas moodTone="calm" circadian={circadian} className="authAmbientBg" />
      <section className="dashboardShell authPage" aria-label="注册">
        <AuthIntro registering />
        <div className="dashboardHeader authFormHeader">
          <nav className="authModeSwitch" aria-label="登录与注册切换">
            <AppLink to={loginHref} className="authModeTab">
              登录
            </AppLink>
            <AppLink to={registerHref} className="authModeTab is-active" aria-current="page">
              注册
            </AppLink>
          </nav>
          <div className="cp-thermo-title-wrap">
            <h1>注册</h1>
            <InkBrushUnderline tone="celadon" className="cp-thermo-underline" />
          </div>
        <p className="subtitle">
          注册后可在网页与小程序间互通你的练习记录。暂不想注册，也可以直接{" "}
          <AppLink className="authInlineLink" to="/h5/triage">免登录体验 5 秒分诊</AppLink>
          {" "}或{" "}
          <AppLink className="authInlineLink" to="/">回到首页</AppLink>
          。
        </p>
      </div>

      {showAlreadyLoggedIn ? (
        <div className="authLoggedInCard" role="region" aria-label="当前已登录账号">
          <p className="authLoggedInLabel">当前已登录</p>
          <p className="authLoggedInName">{currentDisplayName}</p>
          <p className="subtitle">你已有在线账号，可直接进入使用，或退出后再注册新账号。</p>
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
            <label htmlFor="register-username">用户名</label>
            <input
              id="register-username"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (fieldErrors.username) setFieldErrors((prev) => ({ ...prev, username: undefined }));
              }}
              placeholder="至少 3 个字符"
              autoComplete="username"
              aria-invalid={Boolean(fieldErrors.username)}
            />
            {fieldErrors.username ? <span className="authFieldError" role="alert">{fieldErrors.username}</span> : null}
          </div>
          <div className="tokenField">
            <label htmlFor="register-password">密码</label>
            <PasswordInput
              id="register-password"
              value={password}
              onChange={(nextValue) => {
                setPassword(nextValue);
                if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }}
              placeholder="至少 8 个字符"
              autoComplete="new-password"
              disabled={status === "loading"}
              ariaDescribedBy="register-password-checklist"
            />
            {fieldErrors.password ? <span className="authFieldError" role="alert">{fieldErrors.password}</span> : null}
          </div>
          <div className="tokenField">
            <label htmlFor="register-confirm-password">确认密码</label>
            <PasswordInput
              id="register-confirm-password"
              value={confirmPassword}
              onChange={(nextValue) => {
                setConfirmPassword(nextValue);
                if (fieldErrors.confirmPassword) setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }}
              placeholder="请再次输入密码"
              autoComplete="new-password"
              disabled={status === "loading"}
              ariaDescribedBy="register-password-checklist"
            />
            {fieldErrors.confirmPassword ? <span className="authFieldError" role="alert">{fieldErrors.confirmPassword}</span> : null}
            <ul id="register-password-checklist" className="authChecklist" aria-live="polite">
              <li className={passwordLengthOk ? "is-met" : ""}>
                <span className="authCheckDot" aria-hidden="true">{passwordLengthOk ? "✓" : "○"}</span>
                <span>密码长度至少 8 个字符</span>
              </li>
              <li className={passwordMatchOk ? "is-met" : passwordMismatch ? "is-warn" : ""}>
                <span className="authCheckDot" aria-hidden="true">{passwordMatchOk ? "✓" : passwordMismatch ? "!" : "○"}</span>
                <span>{passwordMismatch ? "两次输入的密码不一致" : "两次输入的密码一致"}</span>
              </li>
            </ul>
          </div>
          {studentEntryEnabled ? (
            <div className="tokenField">
              <span className="authRoleLabel">使用身份</span>
              <div className="authRolePills" role="radiogroup" aria-label="选择注册身份">
                {INTERNAL_ROLES.map((r) => {
                  const active = role === r.value;
                  return (
                    <button
                      key={r.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`authRoleBtn${active ? " is-active" : ""}`}
                      onClick={() => setRole(r.value)}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
              <p className="subtitle authHint">
                家长与学生均可自助使用支持性测评与关系探索成长仪表盘；研究者、督导和管理员账号由项目负责人单独开通。
              </p>
            </div>
          ) : null}
          <div className="tokenField">
            <label htmlFor="register-nickname">昵称（可选）</label>
            <input
              id="register-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="选填，方便在页面上称呼你"
            />
          </div>
          {message && !fieldErrors.username && !fieldErrors.password && !fieldErrors.confirmPassword ? (
            <div className={`status compact ${status}`} role={status === "error" ? "alert" : "status"} aria-live="polite">{message}</div>
          ) : null}
          <button className="primaryButton authSubmit" type="submit" disabled={status === "loading"}>
            {status === "loading" ? "注册中…" : "注册"}
          </button>
          <p className="authPrivacyNote">
            不强制采集手机号或真实姓名，练习记录归你本人管理，可随时在隐私中心导出或自助注销。
          </p>
        </form>
      )}

      <p className="authLinks">
        已有账号？<AppLink to={loginHref}>登录</AppLink>
        <span aria-hidden="true"> ｜ </span>
        <AppLink to="/privacy">隐私中心</AppLink>
      </p>
      </section>
    </div>
  );
}
