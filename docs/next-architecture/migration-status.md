# Migration Status

Last reviewed: 2026-11-23

Architecture Migration: **complete**. Final Architecture Lock: **complete**.

## Status vocabulary

- **cutover completed** — the new owner is the only authoritative production
  path for that domain.
- **legacy removed** — the superseded legacy path was deleted; no compatibility
  copy of it remains.
- **compatibility only** — legacy code remains, but it carries no domain
  ownership. It is a migration or rollback input with a recorded deletion
  condition, and no new authority may be added to it.

An area is normally `cutover completed`; it may additionally carry
`compatibility only` leftovers. Removed paths are recorded as `legacy removed`
in the compatibility column.

## Domain status

| Area | State | Authoritative owner | Compatibility / legacy remaining and deletion condition |
| --- | --- | --- | --- |
| Storage | cutover completed, compatibility only | Repository ports and the SQLite adapter | Legacy JSON, IndexedDB, localStorage and filesystem adapters are read-only compatibility or migration input; delete after callers reach zero |
| Media files | durable filesystem adapter | Image, video and audio storage adapters | Source, installed and portable runs share the user-level media root unless `SANMAO_MEDIA_ROOT` explicitly overrides it. Data-profile changes do not move media. Reads retain previous profile folders and checkout-local `.data` / `data` media folders as lookup-only fallbacks, plus legacy per-type folders and roots recorded in a user-level registry independent of checkout, data profile and media-root overrides. Registry reads include the installed data profile when launched from another profile. Canvas uploads register their exact write directory before returning a URL, and startup records discovered checkout folders without bulk-copying them; remove compatibility roots only after active workspace references resolve and no generated files depend on them |
| Backup / Restore | cutover completed, compatibility only | Backup application service and canonical `client/client.json` | The legacy v1 importer remains for old archives only; delete after v1 files are out of circulation |
| Database | cutover completed, compatibility only | SQLite; `lib/database/sqlite.ts` is the only opener | Legacy JSON is read-only migration/rollback input; delete after compatibility and reverse-migration callers reach zero |
| Agent | cutover completed, compatibility only | Thin HTTP transport, Agent Application and injected composition/runtime ports | Bounded legacy helpers remain behind composition; delete after every injected port has a production caller and behavior coverage |
| Provider | cutover completed, compatibility only | Provider Coordinator and Model Runtime | SDK, HTTP and media adapters remain; delete after the corresponding ports replace their calls. Former `lib/provider-runtime/chat.ts`, the root `packages/model-runtime.ts` bridge and a zero-caller session wrapper are **legacy removed** |
| Tool / MCP | cutover completed, compatibility only | Tool Runtime and capability ports | `packages/tool-runtime/adapter.ts` is the single compatibility bridge; delete after direct capability registration covers all production callers |
| Task / Worker | cutover completed, compatibility only | Worker task entry, control and lifecycle | Video, Upscale and Clone family services remain Worker-only execution/provider/persistence adapters; delete after task ports replace them |
| Canvas | cutover completed, compatibility only | CanvasCore (Document, Selection, History) plus the Canvas browser persistence adapter | UI projection remains; Canvas documents, project indexes, deletion tombstones and creative-project snapshots are authoritative in the existing `sanmao-ai` IndexedDB `canvas-state` store. localStorage is a one-time migration/rollback input and may be removed only after the IndexedDB transaction commits and a read-back validation succeeds. The old generated-image reference fallback remains read-only and can be removed after active pre-fix documents are migrated or regenerated; delete the temporary Core action adapters after call sites use explicit Canvas commands |
| Observability | cutover completed | `RuntimeObserver` port plus the redacted JSONL sink | No legacy ownership; broader export is product hardening, not an ownership blocker |
| Architecture enforcement | locked | `tests/architecture-enforcement.test.mjs` | Machine-checks contract purity, core dependency direction, transport boundary, worker task boundary and the single SQLite opener |
| Physical boundary | settled | Modular Next Monolith with in-process worker dispatch | Separate Web/API/Worker deployables are intentionally deferred until deployment needs justify them |

### MiniMax saved voice compatibility

Before the Cangyuan official directory import, saved speech drafts used MiniMax
native voice IDs. `findMiniMaxSystemVoice` / `resolveMiniMaxSystemVoiceId` in
`packages/contracts/minimax-system-voices.ts` resolve those IDs against the
Cangyuan directory by exact original name and normalized language, only when
there is one match. The 327 entries match individually; beta and non-beta names
are separate. This is a directory alias mapping, not a provider-published ID
crosswalk. Display translations and list order never participate.

Consumers are the shared voice picker, main audio panel, Canvas audio editor,
sample lookup and speech provider adapter. They use the same canonical provider
ID for selection, official preview and synthesis. The picker writes resolved
IDs through existing draft callbacks. Unknown/custom IDs and other providers
remain untouched; no additional storage authority is introduced. Remove the
alias reader only after supported saved drafts, imported backups and recent
voice preferences no longer contain native IDs, with regression coverage.

### Cangyuan video configuration compatibility

Earlier discovery could persist `openai-videos` and the generic
`/v1/tasks/{id}` query path for an official Cangyuan connection. Reading those
values literally drops model-specific reference fields and queries the wrong
task endpoint. Existing saved providers and imported backups therefore retain
a bounded read-normalization adapter:

| Item | Compatibility scope |
| --- | --- |
| Identity | Exact official hosts `ai.cangyuansuanli.cn` / `direct-api.cangyuansuanli.cn`, the explicit Cangyuan platform, or explicit `cangyuan-videos` transport |
| Adapters | `usesCangyuanVideoProtocol` in `lib/cangyuan-provider.ts`; discovery inference in `lib/providers.ts`; public provider projection in `lib/store.ts`; transport resolution and task-query path normalization in `lib/video-providers.ts` |
| Consumers | Saved/imported provider configurations, model discovery, main creation UI, Canvas capability/input selection, and the video task service polling persisted provider task IDs |
| Normalization | Historical `auto` / `openai-videos` configurations on official connections use Cangyuan payloads and `/v1/videos/{id}`. Only inherited `/v1/tasks/{id}`, `{taskId}` and `{task_id}` templates are repaired; explicit custom query paths remain intact. Explicit native-task, Agnes and Jimeng transport dispatch remains separate. |
| Authority | Existing Provider/Model Runtime and Task Repository remain the only owners; these adapters project configuration and do not create another provider or task store. |
| Deletion condition | All supported saved/imported configurations write explicit `cangyuan-videos` with the documented query path; old persisted tasks have been recovered or retired; discovery no longer creates generic Cangyuan video settings; supported backup compatibility and protocol regression tests establish that no legacy consumers remain. Until then retain read normalization. |

The dated parameter/protocol audit and verification limits are recorded in
`docs/cangyuan-video-integration-audit.md`.

Canvas image recovery uses existing immutable library filenames. On opening a
canvas, the browser can re-upload cached original bytes for missing files through
the normal upload adapter. Scheduled local snapshots can restore a still-referenced
missing image from a verified v2 blob without replacing existing files. Neither
cache nor snapshot owns the live document. Retire these recovery reads only once
a replacement protects referenced images across library loss and snapshot rotation.

Canvas browser storage migration keeps a full Nova rollback snapshot in the
`canvas-state` IndexedDB store before it attempts the optional
`sanmao.canvas.nova-backup` localStorage compatibility projection. It may
remove only the matching `nova.v1` source index and documents after both the
migration marker and backup validate and the source values still match the
snapshot. Preserve changed, incomplete, or unbacked legacy values; retire the
snapshot only with an explicit recovery path.

The Canvas IndexedDB migration is idempotent and guarded against a concurrent
first writer. Document, project identity, creative-project metadata, active
canvas and deletion tombstones are committed together; a transaction abort or
quota error leaves the last committed projection available. The in-memory
projection is only updated after `oncomplete`, and cross-tab refresh uses a
best-effort `BroadcastChannel`. The adapter's legacy localStorage fallback can
be deleted after all supported browser profiles have completed migration and a
verified Nova/workspace recovery path remains.

Canvas document loading, media creation and reference reads normalize old
absolute loopback and same-origin storage links so images, video and audio
survive local server port changes. Retain this normalization until supported
documents and importable snapshots all use relative storage URLs.

### Imported plugin provenance compatibility

New plugin-installed Skills and MCP records carry the same validated [PluginOrigin] metadata key and a component-specific identity. This is descriptive provenance stored on the existing Skill and MCP records; it does not introduce a plugin registry or change either domain's ownership. Reinstalling an identical plugin MCP reuses its matching record and preserves credentials, enabled state, tool allowlist, and write authorization. A changed endpoint for the same plugin component is surfaced for review instead of silently replacing it.

Older imported Skills without that metadata remain standalone because their source URL and installer label cannot distinguish multiple plugin subdirectories in one repository. The display-only fallback was removed; old records are not rewritten or merged by display name. Older MCP records likewise remain separate without trustworthy source identity. Any migration of legacy entries must require exact source evidence and preserve per-entry credentials and authorization.

## Data safety

Canvas outpaint result composition is a browser media adapter in
`lib/canvas/outpaint-result.ts`; it does not own document or task state. New
outpaint metadata records the actual source rectangle and immutable padded
canvas URL. A bounded read fallback accepts legacy margin coordinates and the
generation parent canvas, so saved outpaint nodes can retain original pixels.
Normal completion and task recovery share this adapter before committing image
URLs through the existing CanvasCore path. Remove the legacy coordinate/parent
fallback once supported saved/imported canvases all have explicit source
rectangles and padded canvas URLs; missing or invalid source data fails closed.

SQLite activation requires write drain, migration, validation and application
restart. Repository instances reject silent store changes. Ordinary rollback is
rejected after any post-cutover authoritative write. Restore stages and
validates before commit.

## Final Architecture Lock

Complete. See `ARCHITECTURE.md` for the final layers, ownership matrix, domain
call chains and machine-enforced rules. Non-blocking deferred work is recorded
in `docs/next-architecture/post-lock-improvements.md`.

### PS2AE export script invocation

The local Photoshop bridge reads bundled script parts at execution time. A
running desktop build may still pass just the folders and desktop flag while
the workbench is being updated. The existing export entry accepts that call
without loading the optional inspection module. Both invocations use the same
layer planner and save checks. Retire the two-argument fallback once all
supported desktop launchers pass a validated plan and the preview resources.

Earlier local importers may omit the optional PSD type-layer list and read
the navigator without the motion modules. In that case the same navigator
still supports search and selection, without edits or automatic type copies.
Remove these guards and the short receipt form when all supported desktop
builds bundle the geometry and motion modules and send the type-layer list.

A browser tab opened before the mask update can omit `splitMasks`. The plan
parser defaults it to false so existing sessions never export additional
unmasked artwork. The preview reader accepts the original 15 fields and the
17-field pixel-mask rows. Only an explicitly eligible mask offers separation.
The AE receipt reader also accepts imports without an Alpha count. Retire
the missing flag, old mask rows and optional count when all supported tabs
and desktop scripts supply those fields on applicable jobs.

### Packaged native desktop runtime discovery adapter

The curated Computer Use catalog recognizes the `ComputerUseRuntime` bundle
inside the installed macOS app and launches its fixed, packaged executable.
This lookup is limited to the supported architecture directories and required
provider files; an absent or partial bundle remains unavailable. The app
launcher passes the sibling Resources path into the existing MCP adapter so
runtime discovery continues to work after application updates replace
`AppRoot`. Remove the bundled-runtime lookup only after macOS desktop control
is no longer shipped in the app package or is replaced by another registered
runtime source.

### Linux desktop dependency repair adapter

`lib/mcp/linux-desktop-dependencies.ts` owns Linux host prerequisite checks and
the bounded Debian/Ubuntu, Fedora, and Arch package-manager adapters used
by the Computer Use MCP. It runs only when starting the local desktop runtime,
uses fixed package names and argument arrays without a
shell, obtains system authorization through `pkexec` or reuses existing
non-interactive `sudo` authorization,
and verifies the dependencies again after installation. Keep this host
integration in the MCP infrastructure adapter; do not move package-manager or
filesystem probing into Agent Core, Application, or HTTP transport.


### Private .NET SDK provisioning adapter

The Project Terminal infrastructure adapter can provision only a Microsoft SDK archive recorded in the official release index and channel manifest. The host RID, exact SDK version (including an authorized project's stable global.json pin), HTTPS source and SHA-512 digest must all match before extraction. Installation is scoped to the SANMAO per-user data directory, protected by a cross-process lock, verified with dotnet --version and exposed read-only inside the existing command sandbox. It never mutates system PATH or requests elevation. The Agent Application remains the owner of the run and retry lifecycle; the terminal adapter owns SDK acquisition. NuGet package restoration remains a separate fixed-command policy with its existing lock-file, source and cache checks. Retire this provisioning path only if Project Terminal no longer supports automatic SDK recovery or another registered runtime source replaces it with equivalent provenance and behavior coverage.
