"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import WorkspaceIcon from "./WorkspaceIcon";
import { requestAdminSession, type AdminSession } from "@/lib/admin-session";
import styles from "./WorkspaceLogin.module.css";

type Props = { onAuthenticated: (session: AdminSession) => void; onCancel?: () => void };

export function WorkspaceLogin({ onAuthenticated, onCancel }: Props) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!error || busy) return;
    input.current?.focus();
    input.current?.select();
  }, [error, busy]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password.trim() || busy) return;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || "登录失败，请重试。");
      }
      setPassword("");
      const session = await requestAdminSession();
      if (session.required && !session.authenticated) throw new Error("未能保持登录，请允许此网站使用 Cookie 后重试。");
      onAuthenticated(session);
    } catch (reason) {
      setError(reason instanceof TypeError || (reason instanceof Error && reason.name === "AbortError")
        ? "无法连接主机，请检查网络后重试。" : reason instanceof Error ? reason.message : "登录失败，请重试。");
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
    }
  }

  return (
    <section className="canvas-access-card">
      <span className="canvas-access-mark"><WorkspaceIcon name="user" size={24} /></span>
      {onCancel ? <h2>重新登录</h2> : <h1>登录共享工作区</h1>}
      <span className="canvas-access-host">SANMAO.AI · {typeof window !== "undefined" && window.location.host}</span>
      <p>{onCancel ? "登录后会继续同步当前工作区，不会自动发送草稿。" : "登录后可以查看和编辑主机上的画布与对话。请使用主机开启局域网共享时设置的密码。"}</p>
      <form onSubmit={login}>
        <label>
          <span>管理员密码</span>
          <input
            ref={input}
            type="password"
            value={password}
            onChange={(event) => { setPassword(event.target.value); setError(""); }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            autoComplete="current-password"
            disabled={busy}
            autoFocus
            placeholder="请输入管理员密码"
          />
        </label>
        {error && <div id={errorId} className="canvas-access-error" role="alert">{error}</div>}
        <button type="submit" disabled={busy || !password.trim()}>
          {busy ? "验证中…" : onCancel ? "登录并恢复同步" : "进入共享工作区"}
        </button>
        {onCancel && <button type="button" className={styles.cancel} disabled={busy} onClick={onCancel}>取消</button>}
      </form>
      {!onCancel && <small className="canvas-access-note">仅在可信的家庭或办公网络登录，请勿向他人转发密码。</small>}
    </section>
  );
}

/** Keep the editor mounted, including attachments that cannot be restored by reloading. */
export function WorkspaceReauthButton({ className, onRetry }: { className: string; onRetry: () => void }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return <>
    <button type="button" className={className} aria-haspopup="dialog" onClick={event => {
      event.stopPropagation();
      setOpen(true);
    }}>重新登录</button>
    {open && <dialog ref={dialog} className={styles.dialog} aria-label="重新登录共享工作区" data-canvas-interaction-isolate
      onClose={() => setOpen(false)} onKeyDown={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
      <WorkspaceLogin onCancel={() => dialog.current?.close()} onAuthenticated={() => {
        dialog.current?.close();
        onRetry();
      }} />
    </dialog>}
  </>;
}
