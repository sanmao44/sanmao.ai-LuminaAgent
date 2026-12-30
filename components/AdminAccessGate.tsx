"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import type { ReactNode } from "react";
import { WorkspaceLogin } from "./WorkspaceLogin";
import { useEffect, useState } from "react";
import { readCachedAdminSession, requestAdminSession } from "@/lib/admin-session";

type AdminAccessGateProps = {
  children: ReactNode;
  initialRequired?: boolean;
};

export default function AdminAccessGate({ children, initialRequired = true }: AdminAccessGateProps) {
  const [loading, setLoading] = useState(initialRequired);
  const [required, setRequired] = useState(initialRequired);
  const [authenticated, setAuthenticated] = useState(false);
  const [sessionError, setSessionError] = useState("");

  useEffect(() => {
    let active = true;
    const cached = readCachedAdminSession();
    if (cached && !initialRequired) {
      setRequired(cached.required);
      setAuthenticated(cached.authenticated);
      setLoading(false);
    }
    void requestAdminSession()
      .then((session) => {
        if (!active) return;
        setRequired(session.required);
        setAuthenticated(session.authenticated);
      })
      .catch((reason: unknown) => {
        if (active && initialRequired) setSessionError(reason instanceof Error ? reason.message : "访问权限检查失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialRequired]);

  if (loading) {
    return (
      <main className="canvas-access-page">
        <section className="canvas-access-card" aria-live="polite">
          <span className="canvas-access-mark"><WorkspaceIcon name="user" size={24} /></span>
          <strong>正在检查访问权限</strong>
          <small>请稍候…</small>
        </section>
      </main>
    );
  }

  if (sessionError) {
    return (
      <main className="canvas-access-page">
        <section className="canvas-access-card">
          <span className="canvas-access-mark"><WorkspaceIcon name="failed" size={24} /></span>
          <strong>无法检查访问权限</strong>
          <p>{sessionError}</p>
          <button type="button" onClick={() => {
            setLoading(true);
            setSessionError("");
            void requestAdminSession()
              .then((session) => {
                setRequired(session.required);
                setAuthenticated(session.authenticated);
              })
              .catch((reason: unknown) => setSessionError(reason instanceof Error ? reason.message : "访问权限检查失败"))
              .finally(() => setLoading(false));
          }}>
            重新检查
          </button>
        </section>
      </main>
    );
  }

  if (!required || authenticated) return <>{children}</>;

  return (
    <main className="canvas-access-page">
      <WorkspaceLogin onAuthenticated={session => {
        setRequired(session.required);
        setAuthenticated(session.authenticated);
      }} />
    </main>
  );
}
