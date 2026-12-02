import { useState } from "react";
import { AuthIntro } from "../components/WebUi";
import { AppLink, navigate, useLocationState } from "../router";

import { saveAuthSession } from "../services/authState";
import { formatAccountError as formatSafeHomeError, publicAccountApi as safeHomeApi } from "../services/domains/publicAccountApi";
import { DataClaimPrompt } from "../components/DataClaimPrompt";
import type { DataClaimPreview } from "../../../../shared/types/api";

const IS_INTERNAL_ADMIN = import.meta.env.MODE === "internal-admin";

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
  return role === "student" && IS_INTERNAL_ADMIN ? "/student" : "/companion/topic";
}

const INTERNAL_ROLES = [
  { value: "parent", label: "家长" },
  { value: "student", label: "学生" },
];

export function RegisterPage() {
  const { search } = useLocationState();
  const safeNext = resolveSafeNextParam(search);
  const loginHref = safeNext ? `/login?next=${encodeURIComponent(safeNext)}` : "/login";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("parent");
  const [nickname, setNickname] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [claimPreview, setClaimPreview] = useState<DataClaimPreview | null>(null);
  const [destination, setDestination] = useState("/");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (status === "loading") return;
    if (username.trim().length < 3) {
      setStatus("error");
      setMessage("用户名至少需要 3 个字符");
      return;
    }
    if (password.length < 8) {
      setStatus("error");
      setMessage("密码至少需要 8 个字符");
      return;
    }
    setStatus("loading");
    setMessage("正在注册...");
    try {
      const data = await safeHomeApi.register({
        username: username.trim(),
        password,
        role: IS_INTERNAL_ADMIN ? role : "parent",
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
    setMessage("正在合并本机试用记录...");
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
    <section className="dashboardShell authPage" aria-label="注册">
      <AuthIntro registering />
      <div className="dashboardHeader">
        <div>
          <p className="eyebrow">心安处</p>
          <h1>注册</h1>
        </div>
        <p className="subtitle">
          注册后可在网页端与微信小程序间同步你的练习记录。暂不想注册，也可以直接回首页免登录体验。
        </p>
      </div>

      {claimPreview ? (
        <DataClaimPrompt
          preview={claimPreview}
          status={status}
          message={message}
          onConfirm={() => { void confirmClaim(); }}
          onSkip={() => navigate(destination)}
        />
      ) : (
        <form className="authForm" onSubmit={(e) => { void handleSubmit(e); }}>
          <label className="tokenField">
            用户名
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="至少 3 个字符" autoComplete="username" />
          </label>
          <label className="tokenField">
            密码
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 个字符" autoComplete="new-password" />
          </label>
          {IS_INTERNAL_ADMIN ? (
            <>
              <label className="tokenField">
                角色
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  {INTERNAL_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>
              </label>
              <p className="subtitle authHint">
                研究者、督导和管理员账号由项目负责人单独开通。
              </p>
            </>
          ) : null}
          <label className="tokenField">
            昵称（可选）
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="选填，方便在页面上称呼你" />
          </label>
          {message ? <div className={`status compact ${status}`} role={status === "error" ? "alert" : "status"} aria-live="polite">{message}</div> : null}
          <button className="primaryButton authSubmit" type="submit" disabled={status === "loading"}>
            注册
          </button>
        </form>
      )}

      <p className="authLinks">
        已有账号？<AppLink to={loginHref}>登录</AppLink>
        <span aria-hidden="true"> ｜ </span>
        <AppLink to="/privacy">隐私中心</AppLink>
      </p>
    </section>
  );
}
