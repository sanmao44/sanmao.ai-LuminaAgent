import type { ReactNode } from 'react';

export type AgentCreativeFlowKind = 'film' | 'visual' | 'character' | 'iterate';

const illustrations: Record<AgentCreativeFlowKind, ReactNode> = {
  film: (
    <>
      <rect x="5" y="9" width="46" height="32" rx="7" fill="currentColor" opacity=".08" />
      <rect x="5" y="9" width="46" height="32" rx="7" />
      <path d="M12 9v32M44 9v32" />
      <path d="M5 16h46M5 34h46" opacity=".5" />
      <rect x="16" y="19" width="12" height="12" rx="2.5" fill="currentColor" opacity=".18" />
      <path d="m20 22 5 3-5 3v-6Z" fill="currentColor" stroke="none" />
      <rect x="32" y="19" width="8" height="5" rx="1.5" fill="currentColor" opacity=".18" />
      <rect x="32" y="26" width="8" height="5" rx="1.5" fill="currentColor" opacity=".1" />
    </>
  ),
  visual: (
    <>
      <rect x="9" y="7" width="34" height="39" rx="6" fill="currentColor" opacity=".08" />
      <rect x="9" y="7" width="34" height="39" rx="6" />
      <circle cx="19" cy="17" r="3" fill="currentColor" opacity=".58" stroke="none" />
      <path d="m13 38 10-11 6 6 4-4 6 7" />
      <path d="M48 15v26a9 9 0 0 1-9 9H18" opacity=".6" />
      <rect x="15" y="42" width="18" height="2" rx="1" fill="currentColor" opacity=".45" stroke="none" />
    </>
  ),
  character: (
    <>
      <path d="M8 45c.5-7 4.5-11 9-11s8.5 4 9 11M30 45c.5-7 4.5-11 9-11s8.5 4 9 11" />
      <circle cx="17" cy="22" r="8" fill="currentColor" opacity=".1" />
      <circle cx="39" cy="22" r="8" fill="currentColor" opacity=".18" />
      <circle cx="17" cy="22" r="8" />
      <circle cx="39" cy="22" r="8" />
      <path d="M10 20q5 0 8-5 2 5 7 5m6 0q5 0 8-5 2 5 7 5" opacity=".8" />
      <path d="M28 15v22" strokeDasharray="2 3" opacity=".38" />
      <circle cx="28" cy="11" r="2" fill="currentColor" opacity=".48" stroke="none" />
    </>
  ),
  iterate: (
    <>
      <rect x="17" y="16" width="24" height="25" rx="5" fill="currentColor" opacity=".1" />
      <path d="m20 35 6-7 4 4 3-3 5 6" />
      <circle cx="25" cy="23" r="2" fill="currentColor" opacity=".55" stroke="none" />
      <path d="M13 20a17 17 0 0 1 29-4l3 3M45 13v6h-6" />
      <path d="M43 38a17 17 0 0 1-29 4l-3-3M11 45v-6h6" opacity=".72" />
    </>
  ),
};

/** Desktop creative-route illustration; decorative so its action label stays authoritative. */
export default function AgentCreativeFlowIcon({ kind }: { kind: AgentCreativeFlowKind }) {
  return (
    <span className={`creative-flow-art creative-flow-art-${kind}`} aria-hidden="true">
      <svg
        viewBox="0 0 56 56"
        data-icon={kind}
        focusable="false"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.1"
      >
        {illustrations[kind]}
      </svg>
    </span>
  );
}
