import { workspaceSymbols } from '@/components/WorkspaceIcon';

const ink = {
  image: 'warm', video: 'blue', music: 'violet', microphone: 'teal', audio: 'violet',
  transcript: 'teal', cube: 'blue', logs: 'blue', history: 'violet', canvas: 'violet',
} as const;

type EmptyKind = keyof typeof ink;

/** Large, non-interactive guidance artwork. Keep the small toolbar pictogram recognizable. */
export default function WorkspaceEmptyArt({ kind }: { kind: EmptyKind }) {
  return (
    <svg className="workspace-empty-art" data-art={kind} data-tone={ink[kind]}
      viewBox="0 0 128 88" width="128" height="88" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <ellipse cx="64" cy="79" rx="33" ry="3.5" stroke="none" fill="currentColor" opacity=".09" />
      {kind === 'canvas' ? (
        <>
          <path d="M35 29h13q13 0 13 13t13 13h14M51 62h2q8 0 8-13v-7" strokeWidth="2.5" />
          <path d="M61 42q0-19 14-19h10" strokeDasharray="3 5" strokeWidth="2" />
          <rect className="art-sheet" x="12" y="15" width="33" height="29" rx="8" />
          <rect className="art-sheet" x="79" y="39" width="36" height="32" rx="8" />
          <rect className="art-sheet" x="31" y="52" width="23" height="20" rx="6" />
          <g transform="translate(18 19) scale(.86)">{workspaceSymbols.image}</g>
          <g transform="translate(86 44) scale(.93)">{workspaceSymbols.video}</g>
          <g transform="translate(35.5 55) scale(.58)">{workspaceSymbols.audio}</g>
          <circle cx="61" cy="43" r="3.5" fill="currentColor" />
          <path d="M93 11v16m-8-8h16" strokeWidth="2.5" />
        </>
      ) : (
        <>
          {kind === 'video' ? (
            <>
              <rect className="art-sheet" x="24" y="12" width="80" height="54" rx="8" />
              <path d="M24 54h80M41 54v12m42-12v12" opacity=".55" />
              <path d="M30 60h5m13 0h22m19 0h7" strokeWidth="2.5" />
              <path d="M77 50v20" strokeWidth="2" />
              <g transform="translate(44 13) scale(1.65)" strokeWidth="1.3">{workspaceSymbols.video}</g>
            </>
          ) : kind === 'audio' || kind === 'music' || kind === 'microphone' || kind === 'transcript' ? (
            <>
              <path d="M10 39v5m6-10v15m6-21v27m6-21v15m6-11v7m60-8v9m6-14v19m6-26v33m6-25v17m6-12v7" strokeWidth="2.5" opacity=".54" />
              <circle className="art-sheet" cx="64" cy="41.5" r="25" />
              <g transform="translate(46 23.5) scale(1.5)" strokeWidth="1.4">{workspaceSymbols[kind]}</g>
            </>
          ) : (
            <>
              <rect x="26" y="14" width="66" height="54" rx="9" transform="rotate(-10 59 41)" fill="currentColor" fillOpacity=".08" strokeOpacity=".4" />
              <rect className="art-sheet" x="35" y="16" width="67" height="54" rx="9" />
              <g transform="translate(47 21.5) scale(1.8)" strokeWidth="1.3">{workspaceSymbols[kind]}</g>
              {kind === 'image' && <path d="M92 9h17v15M28 59v16h16" strokeWidth="2" />}
            </>
          )}
        </>
      )}
    </svg>
  );
}
