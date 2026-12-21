'use client';

import { useEffect } from 'react';
import type { RuntimePresenceRequest } from '@/packages/contracts/runtime-service';

const CLIENT_ID_KEY = 'sanmao.lan-presence-client-id.v1';
const HEARTBEAT_INTERVAL_MS = 20_000;

function createClientId() {
  if (typeof window.crypto?.randomUUID === 'function') return window.crypto.randomUUID().replaceAll('-', '');
  if (typeof window.crypto?.getRandomValues === 'function') {
    const bytes = window.crypto.getRandomValues(new Uint8Array(24));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

function readClientId() {
  try {
    const stored = window.localStorage.getItem(CLIENT_ID_KEY);
    if (stored && /^[A-Za-z0-9_-]{16,96}$/.test(stored)) return stored;
    const next = createClientId();
    window.localStorage.setItem(CLIENT_ID_KEY, next);
    return next;
  } catch {
    return createClientId();
  }
}

export default function LanPresenceTracker() {
  useEffect(() => {
    const clientId = readClientId();
    let stopped = false;
    let sending = false;
    const heartbeat = async () => {
      if (stopped || sending) return;
      sending = true;
      try {
        const body: RuntimePresenceRequest = { clientId };
        await fetch('/api/runtime/presence', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      } catch {
        // A temporary disconnect expires from the count without blocking the app.
      } finally {
        sending = false;
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void heartbeat();
    };
    void heartbeat();
    const timer = window.setInterval(() => void heartbeat(), HEARTBEAT_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return null;
}