---
name: tabbit
description: Navigate, inspect, and interact with websites in Tabbit through its installed CLI. Use for Tabbit browser tasks; honor requests that explicitly select another browser.
---

# Tabbit

Control Tabbit, a Chromium browser, through its installed CLI and run Playwright
in its tabs. Read [references](#references) only as needed.

## Connect and discover

Start with `diagnose`. If the user requests a particular product, profile, or
instance, follow [instance selection](references/recovery.md#explicit-product-or-instance-selection)
first. On Linux, resolve the instance before starting using
[instance pinning](references/recovery.md#keep-one-instance-for-the-task).

```bash
tabbit_cli="$HOME/.local/bin/tabbit-cli"
"$tabbit_cli" diagnose
```

Use the installed launcher for every command:

| Platform | Launcher |
| --- | --- |
| macOS / Linux | `"$HOME/.local/bin/tabbit-cli"` |
| Windows PowerShell | `& "$env:LOCALAPPDATA\Tabbit\LocalAgent\bin\tabbit-cli.exe"` |
| Windows CMD | `"%LOCALAPPDATA%\Tabbit\LocalAgent\bin\tabbit-cli.exe"` |

Results use stdout; diagnostics use stderr. On macOS and Windows, pin the
uppercase 16-hex `TABBIT_PLAYWRIGHT_INSTANCE` ID printed on stderr:

```bash
export TABBIT_PLAYWRIGHT_INSTANCE="<observed ID>"
```

Preserve any prior override, use the selected ID in every shell through `finish`,
then restore it. See [instance pinning](references/recovery.md#keep-one-instance-for-the-task)
for platform details. Shell variables such as `tabbit_cli` must also be set in
each new shell. Use the installed launcher, not bundle binaries or direct runtime access.

`diagnose` shows browser status, tasks, tabs, and groups. Example excerpt
(some fields omitted):

```json
{
  "ok": true,
  "controller": "running",
  "available": {
    "tabs": [{"tabId": 17, "title": "Example", "url": "https://example.com/"}],
    "groups": [{"groupId": 7, "title": "Reference", "tabs": [
      {"tabId": 18, "title": "Docs", "url": "https://example.com/docs"}
    ]}]
  },
  "claimed": [{"taskName": "Research", "tabs": [], "groups": []}]
}
```

- `available`: unowned tabs and groups you can acquire.
- `claimed`: tabs and groups owned by other tasks.
- `owned`: your task's tabs, shown with `diagnose --task NAME`.

Ungrouped tabs are in `tabs`; grouped tabs are in `groups[].tabs`.
`partial: true` means some group members belong to another ownership section.
For “this tab,” match the user’s title or URL against the inventory. `active`
means selected within one window, not globally focused. If multiple tabs could
match, ask which one before acquiring or changing it.

The agent environment may block CLI execution, files, or local connections;
use its approval flow when needed. If `diagnose` fails, follow
[launcher and routing recovery](references/recovery.md#launcher-and-routing-failures).

## Start, continue, and finish a task

Choose a clear task name and reuse it. `nodejs` executes the JavaScript you provide,
creating the task and an initial blank page if needed. See the
[command reference](references/cli.md#2-complete-command-reference) for syntax and options:

```bash
"$tabbit_cli" nodejs --task "Update profile" <<'JS'
await page.goto("https://example.com/", {waitUntil: "domcontentloaded"});
return {title: await page.title(), url: page.url()};
JS
```

**When working across multiple related tabs, group them when it helps organize
the task**, such as researching sources, comparing products, or reviewing pages.
Use `--group` on the first `nodejs` call to automatically group task-created tabs,
including popups, even if you will open them later. The setting persists when
later calls omit the flag.

For later work, if a tab group would help, use `tabbit.evaluate` with
`chrome.tabs.group` and `chrome.tabGroups.update` to group task-owned tabs.

Get existing tab IDs from `diagnose`. **Add tabs anytime with `--claim` and the
same task name**, preserving owned tabs and task variables. `nodejs --claim tab:ID`
selects that tab as `page`. You can modify only task-owned tabs:

Honor an explicitly requested tab/tabgroup by claiming and reusing them for the task from prompt. Continue and resume the relevant previous live task owned tabs and tab group.
Create a page when no suitable tab exists or the task needs an additional one.

```bash
"$tabbit_cli" nodejs --task "Update profile" --claim tab:17 <<'JS'
return await tabbit.observe({frames: "none", maxChars: 4000});
JS
```

Standalone `claim` acquires without running code; use `usePage(p)` to select a tab.

Replace example IDs with observed values. For multiple tabs or groups, see
[acquisition options](references/cli.md#4-existing-tabs-groups-and-ownership).
If acquisition fails or a page disconnects, follow
[acquisition recovery](references/recovery.md#inventory-and-acquisition).
Continue a live task directly with `nodejs` using the same name, browser, and
caller scope. Optionally check it with `resume`, then reuse its current page:

```bash
"$tabbit_cli" resume --task "Update profile"
"$tabbit_cli" nodejs --task "Update profile" <<'JS'
return await tabbit.observe({frames: "none", maxChars: 4000});
JS
```

Tasks expire after 90 seconds with no queued or running work. After expiry,
finish, or restart, reacquire retained tabs and restore saved progress.

When work is complete, verify and save the results. Close only unneeded scratch
tabs; keep user tabs, drafts, login pages, and requested output pages:

```bash
"$tabbit_cli" finish --task "Update profile"
```

`finish` releases the tabs and clears task variables and receipts; saved files
remain. Use `--discard` only when closing all task-owned tabs was requested.
Confirm finish before restoring the previous instance override. For interrupted
cleanup, follow [finish recovery](references/recovery.md#finish-recovery).

## Open, observe, and act

Reuse the task's current `page`, or select another owned tab with `usePage(p)`.
Use `context.newPage()` only for an additional page. If the site is not open,
navigate to its URL and inspect it:

```bash
"$tabbit_cli" nodejs --task "Update profile" <<'JS'
await page.goto("https://example.com/", {waitUntil: "domcontentloaded"});
return await tabbit.observe({frames: "none", maxChars: 4000});
JS
```

Batch known actions, waits, and checks when intermediate results need no new
decision. Return control when the next action depends on interpreting a result.

Choose the method that gives you the information you need:

| Method | Use | Example program body |
| --- | --- | --- |
| ARIA snapshot | Read page structure and accessible names. | `return await page.ariaSnapshot({mode: "ai"});` |
| `tabbit.observe()` | Inspect controls, frames, and focus. | `return await tabbit.observe({frames: "none", maxChars: 4000});` |
| JavaScript: page | Read specific page data. | `return await page.evaluate(() => document.title);` |
| JavaScript: elements | Extract data from matching elements. | `return await page.getByRole("heading").evaluateAll(nodes => nodes.map(n => n.textContent));` |
| JavaScript: fetch | Retrieve data from an API or export URL. | See [browser requests](#browser-requests-and-screenshots). |
| Screenshot | Inspect layout or canvas; open the returned `result.nextAction.path`. | `return await page.screenshot({fullPage: false});` |

If snapshots are truncated, narrow the inspection or increase its limits. Read
[frames and observation](references/advanced-operations.md#frames-and-observation)
for limit options or controls inside an iframe. If DOM extraction misses content,
consider a data or export endpoint.

Use observed roles, names, or fresh snapshot refs. If a ref must survive a
rerender, read [locator normalization](references/advanced-operations.md#snapshot-references-across-a-rerender)
for when to normalize or observe again. Playwright's `expect` waits for the
expected state. After inspecting these controls and when saving is authorized:

```bash
"$tabbit_cli" nodejs --task "Update profile" --request-id save-profile <<'JS'
const name = page.getByRole("textbox", {name: "Display name", exact: true});
await name.fill("Alex");
await expect(name).toHaveValue("Alex");
await page.getByRole("button", {name: "Save", exact: true}).click();
await expect(page.getByRole("status")).toHaveText("Saved");
return {saved: true};
JS
```

Adapt the check to the application; a click alone does not prove a save. Keep
changes to the same item in order and preserve drafts and unsaved tabs.
Owned tabs disable the back/forward cache: Back or Forward may reload the page
and lose unsaved state.

If a control will not respond, inspect what blocks it:

```js
return await tabbit.actionability(page.getByRole("button", {name: "Save", exact: true}));
```

Use `tabbit.focusInfo()` to inspect keyboard focus and
`tabbit.hitTest(locatorOrPoint)` to check what receives a click.
For rate limits or failed network requests, read
[diagnostics](references/advanced-operations.md#rate-limits-and-interaction-diagnostics)
for issue fields and retry timing.

For a login page that needs user action, call
`reportIssue("AUTHENTICATION_REQUIRED")`, return its URL, and retain the tab.
Login, CAPTCHA, payment, or sensitive values require user action or an authorized
protected flow. Also report observed `SITE_ACCESS_BLOCKED` or `BROWSER_ERROR_PAGE`.

### Popups and transitions

Tabbit offers [`tabbit.triggerAndWait`](references/advanced-operations.md#popups)
for known events and [`tabbit.triggerAndObserve`](references/advanced-operations.md#an-action-whose-transition-is-unknown)
for uncertain transitions. Native Playwright waits are also available; the linked
sections contain helper examples and options.
Register waits before the action. Selecting a new page does not mean its content
has loaded; verify the expected destination or inspect it first.

For coordinated dialog and file-chooser handlers, see the
[dialog](references/advanced-operations.md#dialogs) or
[file-chooser](references/advanced-operations.md#uploads) examples. Register and
clean up handlers; dialog handling must run while the triggering action is pending.

### Uploads and paste

For an authorized upload, use an absolute path to a file on the runtime machine.
Selecting it may upload immediately; verify the application's result. Read
[uploads](references/advanced-operations.md#uploads) for file-input and file-chooser programs.

Use `fill` for ordinary text, or `pressSequentially` when key events matter.
Before `tabbit.pasteText`, focus the intended editor or grid; check the resulting
value or cells and confirm the save. Read [paste](references/advanced-operations.md#paste)
for the TSV program, format options, and limits.

### Browser requests and screenshots

`page.fetch` uses browser cookies and page network restrictions. Task-relevant
URLs may come from the user, the page or network, or established API knowledge.
Verify that the response contains the intended content and covers the requested
scope; HTTP success alone is insufficient.

```js
const response = await page.fetch("/api/orders?limit=20", {as: "json"});
assert(response.ok, `HTTP ${response.status}`);
return response.json;
```

`ok`, `json`, `text`, and `path` are result properties, not Playwright
`APIResponse` methods. Playwright download events are unavailable in this
connection. Normal request observation and `page.fetch` remain available; use
them as appropriate for the task. For file output, credentials, headers, or limits, read
[browser-network requests](references/advanced-operations.md#browser-network-requests).

Page screenshots return PNG artifact receipts. Open the exact
`result.nextAction.path` before interpreting the image or choosing coordinates.
Check `capturedFullPage` against `requestedFullPage` before claiming full-page
coverage. Mouse coordinates use CSS pixels; account for device scale and image
resizing. After a canvas action, capture and inspect the result again. Read
[screenshots](references/advanced-operations.md#screenshots-and-visual-input)
for canvas input examples and duplicate-capture metadata.

### Complete extraction

Decide what to collect, wait for the relevant data, and remove duplicates where
needed. Verify coverage using evidence appropriate to the source, such as document
structure, a validated export, an end marker, or a total count. Disclose omissions.

For batching, saved progress, and parallel reads, see
[extraction examples](references/advanced-operations.md#extract-complete-evidence).
Close temporary tabs you created in `finally`; keep user and output tabs.

## Runtime state and receipts

Programs support `await` and `return` directly. Return JSON-compatible data,
not page objects, locators, or binary buffers. `console.log()` output is
discarded; use `return` for results.

| Object | Use |
| --- | --- |
| `page`, `context`, `browser` | Playwright objects; `page` is the current owned tab. |
| `pages()`, `context.pages()` | List only task-owned tabs; `usePage(p)` selects the current tab. |
| **`expect`**, `assert` | Verify results; use `expect(value).toEqual(expected)` for returned objects. |
| **`globalThis`** | Keep values between programs while the task is active. Ordinary variables do not carry over. |
| `tabbit` | Observation, transitions, paste, and browser API helpers. |
| `artifactPath`, `reportIssue` | Choose artifact paths and report observed issues. |

`tabbit.evaluate(fn, arg)` supports selected methods from these Chrome APIs:

- Tabs and groups: `chrome.tabs`, `chrome.windows`, `chrome.tabGroups`.
- Browsing data: `chrome.bookmarks`, `chrome.history`, `chrome.sessions`,
  `chrome.readingList`, `chrome.topSites`.
- Frames: `chrome.webNavigation`.
- System information: `chrome.idle`, `chrome.system.cpu`, `chrome.system.memory`,
  `chrome.system.display`.

See [browser APIs](references/advanced-operations.md#browser-data-through-tabbitevaluate)
for the supported methods. **Group related tabs when it helps organize the work.**

For example, create and name a group using owned tab IDs and their window ID
from `diagnose --task`:

```js
return await tabbit.evaluate(async ({tabIds, windowId}) => {
  const groupId = await chrome.tabs.group({tabIds, createProperties: {windowId}});
  return await chrome.tabGroups.update(groupId, {title: "Research", color: "blue"});
}, {tabIds: [17, 18], windowId: 1});
```

Every affected tab must be task-owned; joining or updating an existing group
requires ownership of all its tabs. Grouping does not acquire ownership.

For performance measurements, emulation,
or protocol events, read [CDP](references/advanced-operations.md#page-scoped-cdp-sessions)
for page-scoped sessions and cleanup.

Save important progress outside the task; its variables disappear after finish,
expiry, or restart. For multiline code on Windows, use the
[Windows instructions](references/cli.md#10-windows).

Ordinary read-only calls do not need an explicit `--request-id`; the CLI generates
one and returns it as `result.requestId`. Choose and record an explicit ID before
an external change, such as saving or submitting a form, so a lost response does
not leave you unable to look up the original run before retrying. The reason is
unsafe repetition, not whether the call is likely to fail. Use a new ID for new
code; reusing one retrieves the old run within the same live task. A new task
after finish, expiry, or restart can execute that ID again.

When `nodejs` succeeds, read `result.value` or the returned result file. If work
is pending or its response was lost, check the same task and request ID:

```bash
"$tabbit_cli" receipt --task "Update profile" \
  --request-id save-profile --wait-ms 60000
```

Read `result.value`, or `result.path` when `type` is `file`. This example waits
up to 60 seconds without rerunning or extending the program; repeat while pending.
For full status and result formats, see
[receipts](references/cli.md#6-receipts-and-recovery) and
[outputs](references/cli.md#7-output-screenshots-and-large-files).

Programs default to 20 seconds. Set `--timeout-ms` before submission for the
expected work; it accepts positive safe-integer milliseconds. Receipt waits accept
0–200000 ms. See [CLI timing details](references/cli.md#5-deadlines-and-waiting).

For a returned terminal failure, inspect its error and any relevant effects
before retrying; another receipt read is not routinely needed. If execution status or its outcome
is unclear, follow [recovery](references/recovery.md#read-do-not-resubmit). A failed
response does not mean earlier actions were undone.

## References

| File | When to read |
| --- | --- |
| [CLI documentation](references/cli.md) | Command syntax, options, and result formats. |
| [Advanced operations](references/advanced-operations.md) | Detailed APIs and specialized interaction examples. |
| [Recovery](references/recovery.md) | Connection failures, uncertain results, or cleanup problems. |
| `playbooks/<site>/` | When advertised in a receipt, read the listed notes or `webmcp.md` and verify the supported host and route before executing a recipe. |
