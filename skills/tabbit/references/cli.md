# tabbit-cli usage guide

This guide describes the current source and rebuilt runtime: six commands,
a **20-second default program deadline**, configurable positive deadlines, and
large results returned as **local file paths**.

The normal workflow is:

1. Select any explicitly requested browser before `diagnose`; otherwise discover
   the launcher-selected instance and keep it fixed for the task.
2. Run JavaScript with `nodejs`, claiming an existing tab when needed.
3. Read and verify the result; use `receipt` only for pending or uncertain work.
4. Release the task with `finish`.

Commands and JavaScript examples below use the same selected browser instance.
Replace example URLs, task names, and inventory IDs with the intended values.
## 1. Launcher and help

On macOS, use the installed launcher:

```bash
tabbit_cli="$HOME/.local/bin/tabbit-cli"
"$tabbit_cli" --help
"$tabbit_cli" --version
"$tabbit_cli" --version --json
```

If its directory is on `PATH`, `tabbit-cli` is equivalent. The examples below
assume `tabbit_cli` has been set in the current shell.

`help` also displays help. `nodejs --help` displays the shared command
reference; `nodejs --version` displays the CLI version. Help and version
do not read JavaScript from stdin or require a running runtime.
`--version --json` returns `name` and `version`; it is not an instance ID.

Invalid arguments to a recognized command return command-specific usage, an
example, and correction guidance. This is separate from the launcher's shared
help; an older installed launcher may still show outdated argument requirements.

Use the installed launcher for ordinary work. Its routing selects a registered
browser and can start it when necessary. Application-bundle binaries have an
internal invocation format and are not interchangeable with the installed command.

For Windows invocation, see [Windows](#10-windows).

Read the packaged references for detailed documentation. `help cli` and
`help recovery` are not document-access commands; use this file or
[recovery.md](recovery.md).

## 2. Complete command reference

Square brackets indicate optional arguments. Repeat `--claim` to select
multiple tabs or groups. Options use separate arguments, such as
`--timeout-ms 5000`, rather than `--timeout-ms=5000`.

```text
tabbit-cli nodejs --task NAME [--request-id ID] [--group]
                 [--claim tab:ID|group:ID]... [--timeout-ms MS]

tabbit-cli claim --task NAME --claim tab:ID|group:ID [--claim ...]

tabbit-cli resume --task NAME

tabbit-cli receipt --task NAME --request-id ID [--wait-ms MS]

tabbit-cli diagnose [--task NAME]

tabbit-cli finish --task NAME [--discard]
```

| Command | Purpose | Creates a task? |
| --- | --- | --- |
| `nodejs` | Execute JavaScript supplied on stdin. | Yes, if needed. |
| `claim` | Acquire existing tabs or groups without submitting a program. | Yes, if needed. |
| `resume` | Reconnect to an existing live task by name and inspect its state. | No; fails if unavailable. |
| `receipt` | Read the original program's status/result without executing again. | No. |
| `diagnose` | Inspect connection, inventory, ownership, and task diagnostics. | No. |
| `finish` | End a task and release its tabs. | No. |

### Task names and request IDs

- `--task` is a non-empty, human-readable name. Quote names containing spaces.
- Use the same task name for related programs and receipt reads.
- `--request-id` is optional for `nodejs`. If omitted, the CLI generates a UUID
  and returns it as `result.requestId`; use that ID for subsequent receipt reads.
  Ordinary read-only calls can use this default without choosing an ID in advance.
- Request IDs contain 1–128 ASCII letters, digits, dots, underscores, or hyphens;
  the first character must be a letter or digit.
- Before an external mutation, choose and record an explicit ID with the task
  name and selected instance. A generated ID is unavailable if its response is
  lost; using a new ID may repeat an action that already completed.
- Use a new ID for each new program, including corrected code.
- While the original task and receipt exist, reusing an ID returns the original
  operation; it does not execute changed code or repeat acquisition.
- A request ID is scoped to its task, not a permanent global idempotency key.
  A new task after finish, expiry, or restart is a new execution context.
- Tabbit-integrated local tasks have their own caller scope. Keep the same host
  task and selected browser when resuming a task or recovering a receipt.

Use `--group` on the first `nodejs` call when the task will create several related
tabs. It groups task-created tabs, including popups, under the task name; acquired
user tabs retain their existing grouping. The setting persists when later calls
omit the flag. It cannot be enabled on an existing ungrouped task; use
`tabbit.evaluate` for explicit grouping instead. An open Tabbit project group
still takes precedence for a browser-hosted local task.

For tasks started without `--group`, a program that opens a tab and leaves at least
three owned tabs receives a grouping suggestion: `result.suggestions` in the
compact response, or `outcome.suggestions` in the full receipt. It recommends
`tabbit.evaluate` without grouping tabs automatically.

### Reconnect to a previous task

```bash
"$tabbit_cli" resume --task "Research"
```

Use the name of a live task shown by `diagnose`, in the same selected browser
and caller scope. `resume` preserves its pages, selected `page`, `globalThis`
values, and receipts. It refreshes the 90-second idle window without submitting
JavaScript, claiming tabs, waiting for a running program, or changing its deadline.
It needs neither stdin nor a request ID. Continue with `nodejs --task "Research"`,
optionally supplying a new request ID; use `receipt` with the original ID for pending work.

The response is the same inventory and runtime diagnostics as
`diagnose --task "Research"`, plus a compact `task` object:

```json
{"task": {"taskId": "task-example", "taskName": "Research", "reused": true}}
```

This excerpt shows only the added field. The full response also includes `ok`,
`connection`, `owned`, `available`, `claimed`, and `tasks`. The selected task's
entry in `tasks` includes `idle`, `activeRequestId`, and `queuedCount`; inspect
reported errors if `ok` is false. No new execution receipt is produced.

`resume` is an optional check before continuing with the same task name. Unlike
`nodejs` and `claim`, it never creates a replacement task. Missing, finished,
idle-expired, or terminated tasks return `CLI_INVALID_ARGUMENT` with recovery
guidance. A browser/runtime restart also loses live tasks. To continue from
retained tabs, use `diagnose`, claim their observed IDs in a new task, and rebuild
JavaScript state from saved results. `resume` cannot restore destroyed globals.

## 3. Quick start: a new page

```bash
"$tabbit_cli" diagnose

"$tabbit_cli" nodejs --task "Read example" --request-id open-1 <<'JS'
await page.goto("https://example.com/", {waitUntil: "domcontentloaded"});
return await tabbit.observe({frames: "none", maxChars: 4000});
JS

"$tabbit_cli" finish --task "Read example"
```

The first `nodejs` call creates the task and supplies an initial `page`.
Reuse that page for the first target. `context.newPage()` is for additional
pages. Later calls reuse the task's pages and current page selection.

The quoted heredoc delimiter, `<<'JS'`, prevents the shell from expanding
JavaScript variables or command substitutions.

To run a saved UTF-8 JavaScript file:

```bash
"$tabbit_cli" nodejs --task "Read example" --request-id script-1 < script.js
```

The file is the program body; top-level `await` and `return` are supported.
Do not wrap it in a separate Node process.

## 4. Existing tabs, groups, and ownership

### Discover first

```bash
"$tabbit_cli" diagnose
"$tabbit_cli" diagnose --task "Research"
```

Use the second command only after that task exists.

### Example `diagnose` response

This illustrative excerpt follows captured live responses. IDs, titles, and
URLs are simplified; task diagnostics and some tab fields are omitted.

```json
{
  "ok": true,
  "browser": "Tabbit Browser",
  "controller": "running",
  "connection": {
    "cli": "connected",
    "browser": "connected"
  },
  "available": {
    "tabs": [
      {
        "tabId": 17,
        "title": "Example Domain",
        "url": "https://example.com/",
        "windowId": 1,
        "active": true,
        "index": 0
      }
    ],
    "groups": [
      {
        "groupId": 7,
        "title": "Reference pages",
        "windowId": 1,
        "tabs": [
          {
            "tabId": 18,
            "title": "Reference",
            "url": "https://example.com/reference",
            "windowId": 1,
            "active": false,
            "index": 1
          }
        ]
      }
    ]
  },
  "claimed": [
    {
      "taskName": "Research",
      "tabs": [
        {
          "tabId": 23,
          "title": "Research notes",
          "url": "https://example.com/notes",
          "windowId": 1,
          "active": false,
          "index": 2
        }
      ],
      "groups": []
    }
  ]
}
```

In this example:

- `--claim tab:17` acquires the available ungrouped tab.
- `--claim group:7` acquires the group, currently containing tab `18`.
- Tab `23` already belongs to `Research`; continue with that task to use it.
  Another task cannot take it while that ownership remains.

For `diagnose --task "Research"`, the same inventory's ownership portion becomes:

```json
{
  "owned": {
    "tabs": [
      {
        "tabId": 23,
        "title": "Research notes",
        "url": "https://example.com/notes",
        "windowId": 1,
        "active": false,
        "index": 2
      }
    ],
    "groups": []
  },
  "claimed": []
}
```

This second excerpt omits the unchanged `available`, connection, and diagnostic
fields. The selected task moves from `claimed` to `owned`; any other tasks stay
in `claimed`. The `owned` object has no `taskName` field because the command
already identifies the task.

### Inventory field reference


| Inventory field | Meaning |
| --- | --- |
| `available` | Tabs not owned by a task. |
| `claimed` | Tabs grouped by the task that owns them. |
| `owned` | The requested task's inventory when `--task` is supplied. |
| `tabs` within a section | Ungrouped tabs. |
| `groups[].tabs` within a section | Tabs in that group and ownership section. |
| `tabId`, `groupId` | Numeric IDs accepted by `--claim`. |
| `active` on a tab | Selected tab within its window; several windows can each have an active tab. |
| `partial: true` on a group | Only part of the group belongs to that section. |

`diagnose --task` identifies ownership without filtering away the other
sections. Discovery does not acquire tabs. A group title is not its ID;
runtime labels such as `p1` are not numeric inventory IDs.

For “this tab,” match the user's title/URL against the inventory. The CLI does
not currently expose `currentTabId` or `focusedWindowId`. `active` identifies the
selected tab within each window, not the globally focused tab. If the intended
tab cannot be identified uniquely, ask before claiming or changing it.

### Claim and execute in one call

Replace `17` with an observed tab ID:

```bash
"$tabbit_cli" nodejs --task "Research" --request-id inspect-1 --claim tab:17 <<'JS'
return {title: await page.title(), url: page.url()};
JS
```

An existing group uses the same option:

```bash
"$tabbit_cli" nodejs --task "Research" --request-id inspect-group-2 --claim group:7 <<'JS'
return await Promise.all(pages().map(async p => ({
  title: await p.title(),
  url: p.url()
})));
JS
```

### Claim without running a program

```bash
"$tabbit_cli" claim --task "Research" --claim tab:17
"$tabbit_cli" claim --task "Research" --claim tab:17 --claim tab:18
"$tabbit_cli" claim --task "Research" --claim group:7
"$tabbit_cli" claim --task "Research" --claim tab:17 --claim group:7
```

These are alternative acquisition examples. Select only the tabs needed.

Groups expand to their current members; duplicate tabs are removed. The combined
selection is acquired atomically. Missing tabs/groups, ownership conflicts, or
cross-window selections can reject the operation. Existing groups retain their
title and color. Standalone CLI tasks group their created tabs only when started
with `--group`.

For `nodejs --claim`, acquisition and execution share the request's receipt.
The first explicit tab, or the first selected group member in tab-strip order,
becomes `page`. Failed acquisition prevents code dispatch. If acquisition
succeeds but the program fails, ownership can remain with the task.

Receipts expose `acquisition.status` and `codeDispatched`. Dispatch is evidence
that code was sent, not evidence that every action completed.

## 5. Deadlines and waiting

### Set the program deadline

The default is **20,000 ms**. `--timeout-ms` accepts any positive safe integer
from **1 through 9,007,199,254,740,991 milliseconds**. There is no separate
20-second minimum or three-minute maximum. Zero, negative numbers, fractions,
infinity, and values above the safe-integer limit are rejected.

```bash
# A short probe: stop execution after five seconds.
"$tabbit_cli" nodejs --task "Quick check" --request-id title-1 --timeout-ms 5000 <<'JS'
return await page.title();
JS

# Allow up to five minutes for a deliberately longer program.
"$tabbit_cli" nodejs --task "Long job" --request-id job-1 --timeout-ms 300000 < long-job.js
```

The duration starts when the queued evaluation starts, including acquisition.
It bounds the whole program. At expiry, the runtime interrupts the program,
terminates that task executor, and retains its tabs. The terminal result uses
`status: "interrupted"` and `errorCode: "EVALUATION_TIMEOUT"`.

The timeout is enforced by the task runtime; accepting a larger value does not
silently clamp it to three minutes. Durations above Node's timer limit are
scheduled in bounded chunks so they do not overflow into a one-millisecond timer.
Timer scheduling and task cleanup can add time before the response arrives.

Playwright operation timeouts still apply independently. A native operation
can fail before the whole-program deadline. To allow a slow navigation, configure
both levels deliberately:

```bash
"$tabbit_cli" nodejs --task "Slow page" --request-id open-1 --timeout-ms 90000 <<'JS'
await page.goto("https://example.com/", {
  waitUntil: "domcontentloaded",
  timeout: 60000
});
return {title: await page.title()};
JS
```

### Program deadline versus CLI wait

| Setting | Default / limit | Effect |
| --- | --- | --- |
| `nodejs --timeout-ms` | Default 20,000 ms; any positive safe integer. | Limits execution of the whole submitted program. |
| Initial `nodejs` receipt wait | `min(timeoutMs + 20000, 200000)` ms. | Limits how long this call waits for a terminal receipt. |
| `receipt --wait-ms` | Default 0; accepted range 0–200,000 ms. | Waits for the existing operation without executing it again. |
| Task idle expiry | 90 seconds after queued/running work drains. | Releases an unused task; does not expire a running program. |

A call returns as soon as its result is ready; the wait budget is not an
unconditional delay. Connection startup is separate from these execution and
receipt waits.

For a five-minute program, the first `nodejs` call can return `running` after
200 seconds. The program continues toward its original five-minute deadline.
Read its receipt to follow progress. A receipt wait ending neither cancels nor
extends the program.

## 6. Receipts and recovery

### Read the existing operation

```bash
"$tabbit_cli" receipt --task "Long job" --request-id job-1
"$tabbit_cli" receipt --task "Long job" --request-id job-1 --wait-ms 20000
```

Without `--wait-ms`, the read is immediate. A positive wait returns when the
operation becomes terminal or the wait ends. Repeat the receipt read if it is
still pending. `--wait-ms 0` also means an immediate read.

| Status | Meaning | Next action |
| --- | --- | --- |
| `queued` | Accepted and waiting behind work in the same task. | Read the same receipt. |
| `running` | Execution has started. | Read the same receipt. |
| `succeeded` | The program returned a result. | Read the value/file and verify the application outcome. |
| `failed` | The program or result processing failed. | Inspect the error and any effects before correcting the program. |
| `interrupted` | Execution was interrupted, including a hard deadline. | Follow recovery fields and inspect retained application state. |

### When the caller loses the response

1. Keep the original browser instance, task name, and request ID.
2. Read `receipt` for that operation.
3. If pending, continue reading that receipt.
4. If a mutation's outcome remains uncertain, inspect application state;
   reacquire retained tabs in a new task if the original task is unavailable.
5. Submit corrected or replacement code under a new ID only after establishing
   whether repeating its actions is appropriate.

A failed command may have completed earlier actions. Timeouts and transport
loss do not roll them back. A new task or new request ID does not establish that
the old operation was never executed.

### Receipt lifetime

Receipts belong to the runtime. Plain `finish` removes that live task's receipts.
Idle expiry keeps recent expired-task receipts available by name in the current
runtime, but that cache is bounded and is not an archival guarantee. A subsequent
expiry under the same name can replace it. Browser/runtime restart does not
restore the old live receipt lookup.

Save needed results and request identities outside the task. JSON result files
and screenshot artifacts survive ordinary task finish and idle expiry.

## 7. Output, screenshots, and large files

### Small results

A compact `nodejs` response resembles this excerpt:

```json
{
  "status": "succeeded",
  "result": {
    "requestId": "open-1",
    "elapsedMs": 842,
    "value": {"title": "Example Domain"}
  }
}
```

The `receipt` command returns the receipt itself, with a different result shape:

```json
{
  "requestId": "open-1",
  "status": "succeeded",
  "result": {
    "type": "inline",
    "value": {"title": "Example Domain"}
  }
}
```

These are illustrative excerpts; additional task, transition, acquisition,
issue, screenshot, and playbook metadata may appear. Read inline values from
`result.value`. A successful result does not require another receipt read.

### Screenshots

```bash
"$tabbit_cli" nodejs --task "Research" --request-id screenshot-6 <<'JS'
return await page.screenshot({fullPage: false});
JS
```

Page screenshots produce managed PNG artifacts. The compact response provides
`result.nextAction.type: "load_image"` and `result.nextAction.path`. Open that
exact path with the caller's image viewer. The returned value is an artifact
receipt, not a Buffer. Locator screenshots retain their native Buffer behavior,
so do not return a locator screenshot Buffer as a JSON result.

### Large JSON results

Serialized JSON up to **16 KiB** is inline. Results larger than 16 KiB and up to
**64 MiB** are written to UTF-8 JSON files without result-level truncation.
Larger results fail with `RESULT_TOO_LARGE`.

For a plain large result, the compact response resembles:

```json
{
  "status": "succeeded",
  "result": {
    "requestId": "extract-7",
    "path": "/absolute/path/to/result-unique-id.json",
    "mimeType": "application/json",
    "byteLength": 36002,
    "nextAction": {
      "type": "read_file",
      "path": "/absolute/path/to/result-unique-id.json",
      "mimeType": "application/json"
    }
  }
}
```

A receipt identifies the same file as
`{type: "file", path, mimeType, byteLength}`. Read the file directly with a local
file tool, or parse it with a local script. For example, after saving a compact
response to `result.json`:

```bash
python3 - <<'PY'
import json
from pathlib import Path
response = json.loads(Path("result.json").read_text(encoding="utf-8"))
value = json.loads(Path(response["result"]["path"]).read_text(encoding="utf-8"))
print(type(value).__name__)
PY
```

The path belongs to the machine running Tabbit. If the caller runs elsewhere,
it needs file access to that machine or an explicit transfer mechanism.
The CLI does not turn the path into a public URL.

There is **no `resource` command** and no resource pagination step. Files survive
task cleanup, so retain the returned path before finishing. Re-reading an
existing receipt returns the same file path.

## 8. Exit codes, errors, and shell integration

| Exit code | Meaning |
| --- | --- |
| 0 | Success, including help/version and successful program results. |
| 64 | Native CLI usage or invocation error. |
| 69 | Routing/availability failure; Linux also uses it for rejected runtime requests. |
| 70 | Failed/interrupted program; macOS/Windows also use it for rejected runtime requests. |
| 75 | Program is queued or running after the call's wait ended. |

Capture stdout and stderr separately:

```bash
tabbit_exit_code=0
"$tabbit_cli" nodejs --task "Research" --request-id extract-8 < script.js \
  > result.json 2> diagnostic.log || tabbit_exit_code=$?
printf 'CLI exit: %s\n' "$tabbit_exit_code"
```

Successful and pending runtime values are JSON on stdout. Submitted program
failures also return their result/receipt on stdout. Native routing errors and
rejected requests can instead produce `{ok: false, error}` on stderr, with no
stdout result. Inspect structured `error.code` before choosing recovery; Linux
exit 69 alone does not imply a broken route. Do not merge stderr into a stream
you expect to parse as JSON: unpinned macOS/Windows routing also prints a plain
instance-selection line there.

For submitted failures, inspect `result.errorName`, `result.errorCode`,
`result.error`, and `result.nextAction`. Direct receipt reads put error fields
at the top level. Error details can retain Playwright call logs and
`stdin:line:column` locations. Syntax failures can include nearby source text.

| Situation | Response |
| --- | --- |
| `CLI_INVALID_ARGUMENT` | Follow the command-specific syntax and correction in the error. |
| `EVALUATION_TIMEOUT` / `taskTerminated` | Reacquire retained tabs if continuation or outcome verification requires them. Resolve uncertain mutations before retrying. |
| Ownership/acquisition failure | Inspect `diagnose` and acquisition details; correct the selection. |
| `TAB_DETACHED` | If the tab still exists, reacquire its observed ID. |
| `OUTCOME_UNKNOWN` or missing receipt | Inspect externally visible state before repeating a possible mutation. |
| `RESULT_TOO_LARGE` | Return a bounded selection or smaller summary. |
| `SITE_RATE_LIMITED` in issue metadata | Respect the reported origin and retry timing; issue reporting does not retry automatically. |

For detailed recovery procedures, see [recovery](recovery.md).

## 9. Finish, retain, or discard

Normal completion retains the remaining tabs and their groups:

```bash
"$tabbit_cli" finish --task "Research"
```

Close only scratch pages you created before finishing:

```javascript
await scratchPage.close();
return {closed: true};
```

Use `--discard` when all task-owned tabs should close:

```bash
"$tabbit_cli" finish --task "Scratch work" --discard
```

Discard includes acquired user tabs, not just pages created by the task.
A still-running evaluation can force cleanup that retains tabs despite
`--discard`. Check `forcedCleanup`, `tabsRetained`, and inventory when exact
remaining tabs matter. A confirmed-empty implicit startup page can be removed
even during normal retained cleanup.

After finish, reclaim retained pages with `nodejs --claim tab:ID` or
`nodejs --claim group:ID`. This starts a new task; old JavaScript globals and
live receipts are not restored.

## 10. Windows

PowerShell launcher:

```powershell
$tabbitCli = "$env:LOCALAPPDATA\Tabbit\LocalAgent\bin\tabbit-cli.exe"
& $tabbitCli --help
& $tabbitCli diagnose
& $tabbitCli receipt --task "Research" --request-id inspect-1 --wait-ms 20000
& $tabbitCli finish --task "Research"
```

For multiline code, save a UTF-8 file and use CMD input redirection to avoid
PowerShell pipeline encoding differences.

Create `inspect.js` in PowerShell:

```powershell
$code = @'
return {title: await page.title(), url: page.url()};
'@
[System.IO.File]::WriteAllText(
  (Join-Path $PWD "inspect.js"),
  $code,
  [System.Text.UTF8Encoding]::new($false)
)
```

Then run from a CMD terminal in that directory:

```bat
"%LOCALAPPDATA%\Tabbit\LocalAgent\bin\tabbit-cli.exe" nodejs --task "Research" --request-id inspect-1 < inspect.js
```

These Windows examples are source-based; the live verification for this guide
was performed on macOS.

## 11. Instance selection and build activation

For a requested product/profile/instance, select it before the first `diagnose`.
Otherwise use the launcher's choice and pin that same instance for the task.
macOS and Windows report it as `TABBIT_PLAYWRIGHT_INSTANCE=<ID>` on stderr;
Linux does not and needs the sole matching registry record identified first.

Follow [keep one instance](recovery.md#keep-one-instance-for-the-task) for
recording the selected ID, carrying it into separate shell calls, and restoring
any prior override only after confirmed finish. For a requested different
product or profile, follow
[instance selection](recovery.md#explicit-product-or-instance-selection).
The version string is not an instance ID.

Rebuilding the application does not reload modules already held by a running
browser. Restart the intended rebuilt browser to activate runtime changes.
If installed help or skills still show an older command set, refresh that
browser's CLI/skill integration. Stable and Dev share installation locations;
the most recently published integration can come from a different build.

Useful checks:

```bash
"$tabbit_cli" --help
"$tabbit_cli" --version --json
"$tabbit_cli" diagnose
```

A binary version by itself does not prove that the connected runtime has loaded
the latest source changes.

## 12. Migration from older syntax

| Old syntax or assumption | Current usage |
| --- | --- |
| `create --task NAME` | Run `nodejs` or `claim`; task creation is automatic. |
| `tabs` | `diagnose`. |
| `resume --task NAME --group ID` | `claim --task NAME --claim group:ID`, or the same claim on `nodejs`. |
| `nodejs --tab ID` | `nodejs --claim tab:ID`. |
| `nodejs --group ID` | `nodejs --claim group:ID`. |
| `nodejs --request ID` | `nodejs --request-id ID`. |
| `resource --resource ID ...` | Read the returned absolute `result.path`. |
| Execution timeout restricted to 60–180 seconds | Default 20 seconds; any positive safe-integer duration is accepted. |
| Waiting again extends execution | Receipt waits never change the execution deadline. |

`receipt --request ID` remains a compatibility alias; use `--request-id`
for new scripts. Do not pass both forms together.

The current `resume --task NAME` reconnects to a live named task. It does not
accept `--group` or `--claim`; acquiring retained tabs remains a separate operation.
