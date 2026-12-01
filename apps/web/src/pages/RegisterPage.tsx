import { useState } from "react";
import { AuthIntro } from "../components/WebUi";
import { navigate } from "../router";

import { saveAuthSession } from "../services/authState";
import { formatAccountError as formatSafeHomeError, publicAccountApi as safeHomeApi } from "../services/domains/publicAccountApi";
import { DataClaimPrompt } from "../components/DataClaimPrompt";
import type { DataClaimPreview } from "../../../../shared/types/api";

function destinationForRole(role: string): string {
  if (typeof window !== "undefined") {
    const raw = new URLSearchParams(window.location.search).get("next") || "";
    if (raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/api/")) {
      return raw;
    }
  }
  return role === "student" && import.meta.env.MODE === "internal-admin" ? "/student" : "/companion/topic";
}

const ROLES = [
  { value: "parent", label: "家长" },
  { value: "student", label: "学生" },
];

export function RegisterPage() {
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
        role,
        nickname: nickname.trim() || undefined,
      });
      saveAuthSession(data.token, data.user);
      const nextDestination = destinationForRole(data.user.role);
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
    if (!claimPreview?.claim_id) return;
    setStatus("loading");
    setMessage("正在合并本机试用记录...");
    try {
      const result = await safeHomeApi.claimAnonymousData(claimPreview.claim_id);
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
          <p className="eyebrow">SafeHome</p>
          <h1>注册</h1>
        </div>
        <p className="subtitle">
          注册后可使用正式账号登录。匿名试用无需注册，直接访问首页即可。
        </p>
      </div>

      {claimPreview ? (
        <DataClaimPrompt
          preview={claimPreview}
          status={status}
          message={message}
          onConfirm={() => { void confirmClaim(); }}
          onSkip={() => { window.location.href = destination; }}
        />
      ) : <form className="authForm" onSubmit={(e) => { void handleSubmit(e); }}>
        <label className="tokenField">
          用户名
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="至少3个字符" autoComplete="username" />
        </label>
        <label className="tokenField">
          密码
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少8个字符" autoComplete="new-password" />
        </label>
        <label className="tokenField">
          角色
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </label>
        <p className="subtitle authHint">
          研究者、督导和管理员账号由项目负责人单独开通。
        </p>
        <label className="tokenField">
          昵称（可选）
          <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="选填" />
        </label>
        {message ? <div className={`status compact ${status}`} role={status === "error" ? "alert" : "status"} aria-live="polite">{message}</div> : null}
        <button className="primaryButton authSubmit" type="submit" disabled={status === "loading"}>
          注册
        </button>
      </form>}

      <p className="authLinks">
        已有账号？<a href="/login">登录</a> ｜ <a href="/privacy">隐私中心</a>
      </p>
    </section>
  );
}
