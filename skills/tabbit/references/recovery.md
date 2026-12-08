# Recovery

Use this reference after pending or interrupted work, an uncertain mutation,
transport loss, a missing receipt, or finish failure, and for explicit instance
selection or launcher and routing failures. Read the relevant section only.
Keep the same task name and request identity until evidence establishes the
outcome. See [connection and permissions](../SKILL.md#connect-and-discover).

## Read, do not resubmit

```text
<launcher> receipt --task NAME --request-id ID --wait-ms 60000
<launcher> diagnose --task NAME
```

Every CLI program uses `mutationState: "possible"`; this is conservative metadata,
not proof of a mutation. Base recovery on what the program could have changed.
Read-only failures can be corrected or retried as appropriate. For `queued` or
`running`, wait on the same receipt; a client-side wait ending does not establish failure.
For failed or interrupted mutations, inspect relevant application state before
retrying. Submit corrected code under a new request ID when safe to repeat its
actions. Reusing an ID returns its old receipt within the same live task; a
recreated task can execute that ID again.
Never change task names, instances, or browser backends to evade pending work.

## Deadline and transport boundaries

The program deadline defaults to 20 seconds. `--timeout-ms` accepts positive
safe-integer milliseconds, including values below 20 seconds or above three
minutes. `receipt --wait-ms` remains independently bounded to 0–200000 ms; it
does not extend, shorten, or cancel execution. A pending response after a bounded
wait is not an execution timeout.

When a hard deadline reports `taskTerminated: true`, only that task executor is
terminated; its live tabs and any explicit groups are retained. If continuation
or outcome verification needs them, reacquire the relevant `retainedTabIds` in a
new task with `--claim tab:ID` or an explicit group with `--claim group:ID`.
Inspect uncertain effects before repeating a mutation.

After a transport close in the same Browser generation, reconnect through the
stable launcher and read the original receipt. The CLI does not replay a fully
sent request on EOF. If the task or receipt is missing, or the response is
`OUTCOME_UNKNOWN`, the receipt cannot establish the mutation outcome. For a
possible mutation, inspect externally visible state, reacquiring tabs if needed;
do not replay it merely because the old receipt is unavailable.

A separate read-only view does not prove an earlier queued request has stopped.
Before retrying a mutation or finishing, establish that the original execution
has settled. If its outcome remains unknown, report that uncertainty and retain
the task's recovery evidence rather than resubmitting or deleting its receipts.

## Read large result files

Serialized results larger than 16 KiB and up to 64 MiB are saved without
truncation as UTF-8 JSON files in the task's artifact directory. The compact
response includes `result.path` (absolute), `result.mimeType` (`application/json`),
`result.byteLength`, and `result.nextAction: {type: "read_file", path, mimeType}`.
Use a local file reader to inspect the returned path; parse the JSON to recover
the original value. Prefer bounded reads or targeted extraction for large files.

`receipt` returns `{type: "file", path, mimeType, byteLength}` for the same file.
Reading the same receipt preserves the file path and does not rerun the program.
Files remain readable after idle expiry and `finish`; finish removes receipts.
A result file cannot recover text already truncated by observation or extraction.
The `resource` command has been removed.

## Finish recovery

If finish is interrupted, run `diagnose --task NAME` before deciding whether
another finish is necessary. If `forcedCleanup` is true, inspect `tabsRetained`:
tabs may remain even when `--discard` was requested. `tabsRetained` describes the
finalization policy, not a count. A confirmed-empty implicit page can be removed
before finalization without appearing in `closedTabIds`; use inventory when
exact remaining tabs matter.

## Inventory and acquisition

The CLI does not currently expose `currentTabId` or `focusedWindowId`. Use the
user’s title/URL to identify the target; per-window `active` flags alone do not
identify a globally focused tab. Ask if the target is ambiguous. Repeat `--claim tab:ID` for multiple observed
tabs in one window, or use `--claim group:ID` for an observed retained group.
Tab and group claims may be combined; duplicate tabs are removed. Group claims
select members at lookup time; the combined tab selection succeeds or fails together; it preserves the group ID,
title, and color, and the task never renames it. `page` becomes the first
requested tab or the first group member in tab-strip order. Select the intended
owned page with `usePage` when acquiring a group:

```js
const matches = pages().filter(p => p.url() === "https://app.example.test/profile");
assert.equal(matches.length, 1);
usePage(matches[0]);
return await tabbit.observe({frames: "none", maxChars: 4000});
```

Use `diagnose` for browser-wide inventory, or `diagnose --task NAME` to show
that existing task's tabs under `owned`. Groups with `partial: true` contain
only the members in that ownership section. An inventory error is not an empty
browser; resolve the error before claiming resources.

Acquisition is revalidated atomically. Failure prevents program dispatch, but
ownership persists if acquisition succeeds and attachment or code then fails.
Receipts report acquisition state and `codeDispatched`; dispatch alone does not
prove execution. Failed acquisition reports `outcome: "unchanged"` for an atomic
browser rejection, or `"unknown"` when transport loss or session abort prevents
certainty.

## Response details

Pre-submission failures may return `{ok: false, error}` without a receipt.
For submitted programs, the compact `nodejs` response contains:

| Field | Meaning |
| --- | --- |
| `status` | `queued`, `running`, `succeeded`, `failed`, or `interrupted`. |
| `result` | `requestId` plus inline `value`, file metadata, or failure details; may include `elapsedMs`. |
| `result.mutationState` | Present for non-success; inspect relevant state before repeating possible mutations. |
| `task` | Present for a new task or non-success; identifies the task and whether it was reused; `groupId` appears only when every owned tab shares one group. |
| `transition` | Optional page/document changes; `targetEpoch` and `documentGeneration` are staleness evidence, not durable IDs. |

The `receipt` command returns the durable receipt directly: `status` and
`mutationState` are top-level, and successful `result` is either
`{type: "inline", value}` or `{type: "file", path, mimeType, byteLength}`.

Script failures retain their error name and original message, including
Playwright call logs. When available, `at stdin:line:column` frames identify
user code with one-based coordinates, excluding the runtime's async wrapper.
Syntax errors also include a nearby source excerpt. An appended
`Outcome diagnostics unavailable` message describes a secondary failure;
the original script error remains primary. These diagnostics do not prove
that earlier actions were rolled back: inspect relevant application state before
repeating a possible mutation under a new request ID.

Keep JSON stdout separate from diagnostic stderr as described in the main skill.
Completed program results use exit 0 for success, 70 for failed/interrupted, and
75 while pending; a nonzero exit does not erase the receipt. Requests rejected
before a receipt exists can instead return structured `{ok: false, error}` on
stderr. Linux returns 69 for these rejections; macOS and Windows return 70.
Check `error.code` before diagnosing routing. See the
[exit-code reference](cli.md#8-exit-codes-errors-and-shell-integration).

## Keep one instance for the task

The stable launcher resolves its route on each command. Preserve the route from
initial discovery through acquisition, submission, receipt reads, recovery, and
`finish`; otherwise starting another browser can send a later command elsewhere.
Keep any caller-provided `TABBIT_PLAYWRIGHT_INSTANCE` unchanged unless the user
requested a different target.

On macOS and Windows, an unpinned `diagnose` prints
`TABBIT_PLAYWRIGHT_INSTANCE=<ID>` on stderr. Record that exact uppercase 16-hex
ID and set the override for subsequent commands. A legacy Windows launcher can
print an empty selection marker; that is not a usable pin. If no valid ID is
reported, identify the registered instance using the validation below; if no
valid registration exists, follow launcher and routing recovery before creating
a task. Do not execute stderr as shell code or parse it as one JSON document:
it can include both the selection line and JSON diagnostics. Pinning that observed ID preserves the existing selection;
it does not require product discovery or authorize switching products.

On Linux, no selection line is emitted. Use scoped read-only registry inspection
and the validation below to identify the sole matching record before the first
`diagnose`, then pin its ID. For default selection, preserve an existing
`TABBIT_PLAYWRIGHT_PRODUCT` filter, if present.
If more than one valid record fits and the user has not identified a target,
clarify the product/profile; the Linux launcher rejects ambiguous routing.
Do not guess an ID from a version, process ID, or tab ID.

Preserve the prior override and keep the chosen ID in every command's environment,
including separate shell invocations. For an observed ID (the value is illustrative):

```bash
export TABBIT_PLAYWRIGHT_INSTANCE='0123456789ABCDEF'
```

```powershell
$env:TABBIT_PLAYWRIGHT_INSTANCE = '0123456789ABCDEF'
```

Only after `finish` is confirmed, restore the previous value. If originally
unset, use `unset TABBIT_PLAYWRIGHT_INSTANCE` on POSIX or
`Remove-Item Env:TABBIT_PLAYWRIGHT_INSTANCE` in PowerShell. If cleanup or a
mutation remains uncertain, retain the task name, request IDs, and instance ID
for recovery.

## Explicit product or instance selection

When the user selects a particular product, profile, or instance, resolve that
selection **before the first `diagnose`**, which can start a browser. Registry
inspection is also appropriate for the Linux selection above and scoped
registration diagnostics. Routine macOS/Windows browsing uses the launcher's
reported ID without inspecting the registry.

On macOS, pinned nondefault-profile cold startup is unsupported. Open that
profile in Tabbit before using its instance ID. Windows registrations include
the user-data directory and support cold start for a valid offline instance.

For an explicit request, inspect only the current user's registry with
read-only OS commands and validate records as described below. Normalize only
case and surrounding space, then match exactly one canonical product:
`Tabbit Browser`, `Tabbit Browser Dev`, `Tabbit`, or `Tabbit Dev`. These are not
aliases. If none match, report the missing registration and clarify the target;
do not substitute another product. If multiple valid records match, show their
instance IDs and ask the user.
A request that only calls the browser "Tabbit" in passing is not explicit; use
the launcher's selection instead of matching it against these names.

Set the selected ID using [keep one instance](#keep-one-instance-for-the-task),
then follow the main skill's workflow with it in every command. Do not probe
with an unpinned launcher or switch the selected ID while work remains pending.

Linux applies both `TABBIT_PLAYWRIGHT_INSTANCE` and `TABBIT_PLAYWRIGHT_PRODUCT`.
For an explicitly requested different target, preserve the prior product filter,
then set it to the requested canonical product or unset it when selecting a
validated instance directly. Restore it together with the prior instance override
after confirmed finish. The product filter is not supported on macOS or Windows.

### Validate records without repairing them

On macOS, inspect only `$HOME/.local/share/tabbit-playwright/instances`.
The directory must belong to the current user, mode 0700, with no symlink path
components. `<ID>.instance` must be a regular file owned by that user, mode 0600,
with exactly these three lines (placeholders below describe absolute paths):

```text
# tabbit-playwright instance managed by Tabbit Browser
<absolute path to executable tabbit-playwright-cli>
<absolute user-data directory>/LocalAgent/endpoint.json
```

`<ID>` is 16 uppercase hexadecimal characters. The CLI must be an executable
regular file, the user-data directory must exist, and the endpoint path must
have no symlink components; the endpoint itself may be absent while offline.
For product selection, require `<ID>.product` with the same ownership/mode and
exactly two lines, for example:

```text
# tabbit-playwright product managed by Tabbit Browser
Tabbit Browser Dev
```

The second line must be one of the four canonical products above. The launcher
accepts legacy records without a sidecar, but those do not identify a product.

On Linux, use the same registry directory, ownership, permissions, instance ID
and product sidecar rules. Linux `.instance` records have a fourth line: the
absolute browser executable path used for cold startup. The ID must equal the
first 16 uppercase hex characters of SHA-256 of the UTF-8 endpoint path. Require
both recorded executables to exist, and reject relative paths or parent traversal. The managed
home launcher executes the versioned client in place so its shared libraries
remain available. When more than one instance is registered, select an explicit
instance before running commands; do not guess between products or profiles.

On Windows, inspect only `%LOCALAPPDATA%\Tabbit\LocalAgent\instances` using
`Get-ChildItem`, `Get-Item`, `Get-Acl`, and bounded
`Get-Content -Raw -Encoding UTF8` (check the file is at most 64 KiB first).
`<ID>.json` must be a regular file under that protected root, with no reparse
components. Require the current user as owner and a protected DACL granting
FullControl only to that user and `SYSTEM` (inherited by children for directories).
Its JSON contains exactly these seven fields:

```json
{
  "version": 1,
  "instanceId": "0123456789ABCDEF",
  "product": "Tabbit Browser Dev",
  "cliPath": "C:\\TabbitDev\\tabbit-playwright-cli.exe",
  "browserPath": "C:\\TabbitDev\\tabbit.exe",
  "userDataDir": "C:\\Users\\Alex\\AppData\\Local\\TabbitDev",
  "endpointPath": "C:\\Users\\Alex\\AppData\\Local\\TabbitDev\\LocalAgent\\endpoint.json"
}
```

Paths and ID above are illustrative. The ID must match the filename and first
16 uppercase hex characters of SHA-256 of the UTF-8 endpoint path. Require a
canonical product and absolute paths without `..`, device prefixes, or reparse
components. The endpoint must be `LocalAgent\endpoint.json` below `userDataDir`.
The CLI basename is `tabbit-playwright-cli.exe`; its directory is either the
browser executable’s directory or a `TabbitDance` directory one or two levels
below it. CLI and browser executables must exist as regular files.

Ignore invalid records for instance selection. Repair is limited to the Windows
fallback below. Never broaden permissions, require administrator access, disable
security controls, or relocate binaries.

## Launcher and routing failures

- **Agent sandbox denial:** use the host approval mechanism for the stable
  launcher or scoped registration diagnostics. Do not change OS ACLs to bypass
  an Agent sandbox denial.
- **OS ownership, mode, ACL, endpoint access, quarantine, or signing policy:**
  verify Agent and Browser share an OS user, then relaunch Browser once so it can
  repair its managed integration. If Windows registration still fails, use the
  fallback below; on other platforms report the remaining denial unchanged.
- **Missing or malformed launcher or registry:** invalid installation.
- **Exit 69:** capture stdout, stderr, and the exit code, then inspect the
  structured `error.code`. Linux also uses 69 for rejected runtime requests,
  such as invalid arguments or ownership conflicts; those need the reported
  correction, not registration repair. For a routing/availability error, check
  the pinned instance. `diagnose` also needs a valid route, so do not repeat it
  when routing itself fails. Older launchers can return 69 without a message.
- **Runtime unavailable:** relaunch Browser once with permission; do not launch
  the service yourself or switch browser backends.

### Windows registration repair fallback

When registration remains broken after one normal Browser relaunch, an Agent
may repair the affected current-user instance as part of the user's requested
Tabbit troubleshooting. This is a supported exception to read-only selection,
not a general permission to edit Browser or host settings. Do not repeat
reinstallation or restart loops. If several records could be the target, resolve
the intended Browser/user-data directory with the user before writing.

1. Preserve evidence: read the exact instance JSON as UTF-8, record its original
   bytes, ACL SDDL, file times, and the launcher error. Keep a uniquely named
   backup outside the `instances` directory; do not overwrite an earlier backup.
   Verify the filename/instanceId and endpoint-path hash described above. Check
   that the file is current-user-owned, is a regular single-link file, and that
   its path has no reparse components. Its effective DACL must grant FullControl
   only to that user and `SYSTEM`; protection/inheritance flags may be repaired,
   but bytes exposed to any additional principal are untrusted. Stop on another
   owner, hard links, extra or deny ACEs, a null DACL, ambiguous paths, malformed
   JSON, or access denial; do not take ownership or repair that file in place.
2. Verify the actual installed Browser executable, version, and user-data
   directory. Resolve the matching `TabbitDance` directory from that installation,
   not merely the highest version directory. Check the replacement executables
   exist and their Authenticode signatures are valid with the expected Tabbit
   publisher. The Browser executable may live in `Application`, while the CLI
   lives in `Application\<version>\TabbitDance`; do not move `browserPath` into
   the version directory by assumption.
3. Have the user save work and exit Browser normally before writing; verify the
   corresponding processes have exited. Do not force-kill them. Correct only
   the proven-stale `cliPath`; change `browserPath` only if independently verified
   wrong. Preserve `version`, `instanceId`, `product`, `endpointPath`, and
   `userDataDir`. Write valid UTF-8 without BOM and re-read to verify the fields.
   Never execute paths obtained from an invalid registration to diagnose it.
4. Only when the pre-write effective DACL already passed the user-and-`SYSTEM`
   exclusivity check may protection flags be repaired in place. Restore the exact
   product ACL on that verified file only: current Windows user SID as owner,
   protected DACL, and exactly two explicit Allow FullControl entries for that
   SID and SYSTEM (`S-1-5-18`), with no inheritance/propagation flags on the file
   ACEs. In PowerShell, construct a fresh `FileSecurity`, use
   `SetAccessRuleProtection($true, $false)`, add those two rules, and apply with
   `Set-Acl -LiteralPath`. Do not use an additive `icacls /grant`, recursive
   permission changes, or ACL repair to make exposed bytes trusted. `D:PAI` is
   acceptable when the ACEs are explicit: `P` is protection; `AI` alone is not
   protection, and `ID` on an ACE means inherited. Recheck the final owner/DACL
   and exact bytes through the same verified file object.
5. Start the verified Browser normally. Temporarily pin the repaired instance
   with `TABBIT_PLAYWRIGHT_INSTANCE`, run `<launcher> diagnose`, capture its exit code
   and result, then restore the previous override even on failure. Success is
   exit 0 with the expected Browser's inventory, not merely a changed timestamp.
   Identical registration bytes may legitimately skip rewriting. Do not perform
   page actions as part of this check.
6. If repair cannot be completed, restore only a pre-change snapshot that passed
   the exclusivity checks above, then reverify its bytes and ACL; an unsafe
   evidence copy must never be restored into the registry. Report restoration
   failures explicitly. If the verified repair completes but `diagnose` still fails,
   retain the backup and report the new error; do not expand to deleting or
   changing `LocalAgent`, Runtime, Skill, or user-data directories. Report
   exactly what changed and distinguish restored CLI access from proof that
   automatic registration now works.

For further diagnosis, capture one normal startup using the verified Browser
executable and original user-data directory with `--enable-logging
--disable-tab-log --log-level=0 --log-file="<absolute temporary log path>"`.
Inspect `Unable to install TabbitDance host integration` and Browser Runtime
errors. `config_read_failed` at the instance file can mean ACL validation failed,
not invalid JSON. `filesystem_error` needs its path and operation to attribute;
do not automatically label it Skill failure. Version 1.14.19 couples Skill
installation with route publication, so a Skill failure can prevent updates.
The current Browser publishes routing separately.

Diagnostics may inspect endpoint modification time and only the non-secret
`browserPid`/`generation` fields to correlate the actual Browser process; never
print or copy its token. An endpoint older than the diagnostic launch does not
prove that launch reached ready. A tab-strip-observer ready event is not Runtime
ready. Preserve uncertainty when logs do not identify the failing operation.
