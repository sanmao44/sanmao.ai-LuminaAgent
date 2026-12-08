# Advanced browser operations

The everyday examples are in [Open, observe, and act](../SKILL.md#open-observe-and-act).
The main skill links to relevant sections beside each topic; read only
the section needed for detailed options or a specialized workflow.
Run examples through `nodejs` on the intended owned page, with the same task name
and task-relevant values. Request IDs are optional; if supplying an explicit ID,
use a new one for each new execution. Record an explicit ID before consequential
changes.

## Frames and observation

`tabbit.observe(options)` discovers controls and frames on `page`.
It returns `{page, pages, frames, framesTruncated, revision, snapshot,
snapshotTruncated, focus?, hitTest?}`; `pages` lists the task-owned pages.

| Option | Default | Allowed values |
| --- | --- | --- |
| `frames` | `"visible"` | `"none"`, `"visible"`, `"all"` |
| `depth` | 20 | 1–30 |
| `maxChars` | 6000 | 256–20000 |
| `frameMaxChars` | `min(2000, maxChars)` | 256–6000 |
| `maxFrames` | 8 | 1–32, including the main frame |
| `boxes`, `focus` | `true` | `false` omits boxes or focus details |
| `hitTest` | absent | Locator or `{x, y}` |

Discover frames, then act inside an observed `iframe[title="Profile"]`:

```js
return await tabbit.observe({frames: "all", maxFrames: 16, frameMaxChars: 3000});
```

```js
const profile = page.frameLocator('iframe[title="Profile"]');
await profile.getByLabel("Display name", {exact: true}).fill("Alex");
await profile.getByRole("button", {name: "Save", exact: true}).click();
await expect(profile.getByRole("status")).toHaveText("Saved");
return {status: await profile.getByRole("status").textContent()};
```

Check `framesTruncated` and each `snapshotTruncated`. Increase the
relevant limit or inspect a specific frame; result files cannot recover text
already truncated by `observe`. Characters bound snapshots, not total response
bytes. Frame IDs are observational labels; select through observed markup,
`page.frame({name})`, or a unique frame URL. Re-resolve detached frames.

## Popups

`triggerAndWait(event, trigger, options)` supports `page`, `popup`, `navigation`,
and `url`. All accept `timeoutMs`; URL waits require `url`, and navigation/URL
waits also accept `waitUntil`. It returns the native event value; return only
JSON-compatible data from the program.

For a link known to open a popup, register the waiter before clicking, then
select and verify the new page:

```js
const popup = await tabbit.triggerAndWait("popup", () =>
  page.getByRole("link", {name: "Open details", exact: true}).click());
usePage(popup);
await expect(page.getByRole("heading", {name: "Details", exact: true})).toBeVisible();
return {url: page.url(), title: await page.title()};
```

## Dialogs

Handle a dialog while its triggering action is pending. The runtime
records `BLOCKING_DIALOG` but does not accept or dismiss it.

The user authorized Apply changes and its known confirmation:

```js
const stop = new AbortController();
const handled = page.waitForEvent("dialog", {
  timeout: 10000, signal: stop.signal,
}).then(async dialog => {
  const expected = dialog.type() === "confirm" && dialog.message() === "Apply changes?";
  if (expected) await dialog.accept();
  else await dialog.dismiss();
  assert(expected, "Unexpected dialog dismissed");
});
try {
  await Promise.all([
    handled,
    page.getByRole("button", {name: "Apply changes", exact: true}).click(),
  ]);
  await expect(page.getByRole("status")).toHaveText("Saved");
  return {saved: true};
} finally {
  stop.abort();
}
```

Handle prompts with `accept(authorizedText)`; dismiss cancellation.
Do not await `triggerAndWait("dialog", click)` before handling the dialog: the
click may wait for dismissal. Unexpected dialogs require inspection before retry.

## Uploads

For an authorized upload through an observed file input:

```js
await page.getByLabel("Attachment", {exact: true}).setInputFiles("/absolute/report.pdf");
await expect(page.getByRole("status")).toHaveText("Uploaded report.pdf");
return {uploaded: "report.pdf"};
```

When a control opens a file chooser instead of exposing a file input, register
the waiter before clicking and clean it up afterward:

```js
const stop = new AbortController();
try {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", {timeout: 10000, signal: stop.signal}),
    page.getByRole("button", {name: "Attach file", exact: true}).click(),
  ]);
  await chooser.setFiles("/absolute/report.pdf");
  await expect(page.getByRole("status")).toHaveText("Uploaded report.pdf");
  return {uploaded: "report.pdf"};
} finally {
  stop.abort();
}
```

Adapt the application's upload/save confirmation; file selection alone does
not prove persistence. After failure, inspect attachments before retrying.

## Paste

To replace Items with the requested TSV, focus the editable control and verify
the resulting value. For a grid, check the affected cells and save state instead:

```js
const box = page.getByRole("textbox", {name: "Items", exact: true});
const text = "alpha\tbeta\ngamma\tdelta";
await box.fill("");
await box.focus();
await tabbit.pasteText(text, {format: "tsv", requireEditableFocus: true});
await expect(box).toHaveValue(text);
return {value: await box.inputValue()};
```

`tabbit.pasteText(text, options)` accepts nonempty text up to 1 MiB.
Defaults are `format: "text"` and `requireEditableFocus: false`; use
`format: "tsv"` for tabular text and `requireEditableFocus: true` to require an
editable target. If paste is rejected, inspect focus with `tabbit.focusInfo()`.
Paste is task-local and synthetic (`trusted: false`); the system clipboard is
unchanged. A reported strategy does not prove the editor accepted or saved it.

## Snapshot references across a rerender

Prefer semantic locators. Normalize a fresh snapshot ref before
a known DOM replacement.

Observed Save ref `e3` must survive the checkbox's action-bar rerender;
the user requested enabling updates and saving:

```js
const save = await page.locator("aria-ref=e3").normalize();
await page.getByRole("checkbox", {name: "Email me updates", exact: true}).check();
await save.click();
await expect(page.getByRole("status")).toHaveText("Saved");
return {status: await page.getByRole("status").textContent()};
```

Normalized locators re-resolve test IDs, roles, and user-facing attributes, not
permanent identity. Re-observe after navigation or changed attributes; never
invent refs. Store the locator on `globalThis` if it must survive another call.

## An action whose transition is unknown

`triggerAndObserve` detects page, URL, navigation, frame, or render
changes in that priority order.

When Continue could update this page or open another:

```js
const transition = await tabbit.triggerAndObserve(() =>
  page.getByRole("button", {name: "Continue", exact: true}).click(),
  {timeoutMs: 10000, activatePage: true});
await expect(page.getByRole("heading", {name: "Confirmation preview", exact: true})).toBeVisible();
return {transition};
```

`activatePage` selects a new page without waiting for its content. Verify the
expected destination; if it is unknown, inspect it before acting.

Transition shape: `{kind, url, pageId?, activated?, frame?}`.
For frame transitions, locate the child frame by its returned name/URL before acting.

Defaults: `timeoutMs: 30000`, `activatePage: false`, `settleMs: 120` (0–2000),
`pollMs: 25` (10–500). Signals accumulate through `settleMs`.
For known events, use [`triggerAndWait`](#popups).

## Browser-network requests

`page.fetch` uses browser CORS, CSP, and cookies. Task-relevant URLs may be
supplied by the user, observed on the page or network, or derived from established
API knowledge. Validate the response's content and scope, not just its HTTP status.

Results contain HTTP metadata and `text`, `json`, or `path`, not
`APIResponse`. Key fields are `{ok, status, url, redirected, bytes, contentType,
headers, text?, json?, path?}`. HTTP errors return `ok: false`; network, parsing,
timeout, and size failures reject. Defaults: `method: "GET"`, `timeoutMs: 20000` including body;
`timeoutMs` accepts positive 32-bit integers.

Relative URLs resolve against `document.baseURI`; only HTTP(S) is supported.
Credentials default to `"same-origin"`; `"omit"`/`"include"` are also accepted.
Options are `{method, headers, body, as, savePath, maxBytes, timeoutMs, credentials}`;
`body` must be a string and `as` is `"text"`, `"json"`, or `"file"`.
Without `as`, textual responses up to 256 KiB return inline text; other responses
require `savePath`. `as: "file"` forces file output; `maxBytes` can lower the
8 MiB limit. The 256 KiB threshold applies only when `as` is omitted; explicit
`text` or `json` can return up to `maxBytes`.
`artifactPath(name)` requires a plain filename ≤128 characters;
same name means same path, and fetch never overwrites files. Use a fresh name
for a new export:

```js
return await page.fetch("/exports/report.csv", {
  as: "file", savePath: artifactPath("report-1.csv"),
});
```

The file path belongs to the browser's machine.

Native `page.request` / `context.request` use Node HTTP. Playwright download
events are unavailable in this connection; do not wait for `download`/`downloadsDelta`.
Normal request observation, including `page.waitForRequest`, and `page.fetch`
remain available. The agent can combine these capabilities as appropriate for
the task; an export control need not expose an `href` for its request to be observed.

## Rate limits and interaction diagnostics

`result.issuesDelta` reports `SITE_RATE_LIMITED` for every owned-page HTTP 429,
with or without `Retry-After`. HTTP 503 requires a valid `Retry-After`. This
includes fetch/XHR/subresources and excludes native
`page.request`/`context.request`. Reporting does not wait or retry. Defer the
reported `origin` until Unix-millisecond `timestamp + details.retryAfterMs`;
null means no usable delay. `details.status` contains the HTTP status.

For fetch/XHR failures, `result.issuesDelta` reports:

- `REQUEST_FAILED`: network failure; `details` contains `method`, `path`, and `networkError`.
- `REQUEST_HTTP_ERROR`: HTTP error response, except rate limits above; `details` contains `method`, `path`, and `status`.

Paths exclude query parameters. A failure that arrives after a program returns
appears once in the next receipt. For a failed write, inspect the resulting
state before retrying: the request may have reached the server.

## Screenshots and visual input

Page screenshots do not support JPEG; locator screenshots keep Playwright's
native Buffer return value. Full-page requests can fall back to the viewport.
Reuse the earlier artifact when `duplicateOf` reports an identical capture.
A supplied `page.screenshot({path})` path is a basename hint; use the returned
artifact path as the actual location.

For a canvas without useful DOM controls, use mouse and keyboard input after
image inspection establishes the target position in CSS pixels:

```js
await page.mouse.click(420, 260);
await page.keyboard.insertText("Quarterly plan");
return await page.screenshot({fullPage: false});
```

Open the resulting screenshot and verify the edit. Prefer semantic locators when
available. See [uploads](#uploads), [refs across rerenders](#snapshot-references-across-a-rerender),
and [ambiguous transitions](#an-action-whose-transition-is-unknown).

## Page-scoped CDP sessions

Native Playwright APIs are often simpler; raw CDP is also available for
page-scoped protocol work such as performance counters, emulation, or events.

`context.newCDPSession(page)` works for **owned pages only** and opens a separate
attachment scoped to that page: enabling a domain there does not affect the
task's Playwright session. `Browser.*` and `Target.*` commands are rejected in
it. The session ends when its page closes; detach it when finished.

Read counters that Playwright does not report:

```js
const cdp = await context.newCDPSession(page);
try {
  await cdp.send("Performance.enable");
  const {metrics} = await cdp.send("Performance.getMetrics");
  const wanted = new Set(["JSHeapUsedSize", "Nodes", "LayoutCount", "TaskDuration"]);
  return Object.fromEntries(metrics.filter((metric) => wanted.has(metric.name))
    .map((metric) => [metric.name, metric.value]));
} finally {
  await cdp.detach();
}
```

Collect protocol events around one action. Register the listener before the
trigger and bound what you keep:

```js
const cdp = await context.newCDPSession(page);
const failures = [];
cdp.on("Network.loadingFailed", (event) => {
  if (failures.length < 20) {
    failures.push({type: event.type, error: event.errorText, blocked: event.blockedReason});
  }
});
try {
  await cdp.send("Network.enable");
  await page.getByRole("button", {name: "Load more", exact: true}).click();
  await page.waitForLoadState("networkidle");
  return {failures};
} finally {
  await cdp.detach();
}
```

Emulation changes the page for later programs too; always restore it:

```js
const cdp = await context.newCDPSession(page);
try {
  await cdp.send("Emulation.setCPUThrottlingRate", {rate: 4});
  const started = Date.now();
  await page.reload({waitUntil: "load"});
  return {throttledLoadMs: Date.now() - started};
} finally {
  await cdp.send("Emulation.setCPUThrottlingRate", {rate: 1});
  await cdp.detach();
}
```

A rejected command fails with `Command rejected by TabbitDance` or
`Browser and Target commands are unavailable in raw CDP sessions`. Use the
task's Playwright objects (`context`, `page`, `usePage`) for tab and page
management instead.

## Browser data through tabbit.evaluate

`tabbit.evaluate(fn, arg)` reads browser-wide data (tabs and windows outside the
task, bookmarks, history, synced sessions, and system information) through an
allowlisted subset of Chrome extension APIs. Reads are browser-wide; explicit
group mutations require task-owned tabs. It works like `page.evaluate`:

- `fn` is ordinary JavaScript. Its globals are ECMAScript built-ins, `URL`,
  `URLSearchParams`, and `chrome`; Node globals, `page`, `tabbit`, timers, and
  `fetch` are absent.
- `fn` cannot use variables from the surrounding program. Pass inputs as `arg`
  and return JSON-safe data; both are structured-cloned.
- `chrome.*` methods return promises. A trailing callback also works, with
  `chrome.runtime.lastError` set during it on failure; `chrome.*.on*` events
  are unsupported. A method outside the subset is `undefined`.
- Incognito tabs, windows, and history are never visible.

| Namespace | Methods |
| --- | --- |
| `chrome.tabs` | `query`, `get`, `getZoom`, `getZoomSettings`, `detectLanguage`, `group`, `ungroup` |
| `chrome.windows` | `getAll`, `get`, `getLastFocused` |
| `chrome.tabGroups` | `query`, `get`, `update` |
| `chrome.bookmarks` | `getTree`, `getSubTree`, `getChildren`, `get`, `getRecent`, `search` |
| `chrome.history` | `search`, `getVisits` |
| `chrome.sessions` | `getRecentlyClosed`, `getDevices` |
| `chrome.readingList` | `query` |
| `chrome.topSites` | `get` |
| `chrome.webNavigation` | `getFrame`, `getAllFrames` |
| `chrome.idle` | `queryState` |
| `chrome.system.cpu`, `.memory`, `.display` | `getInfo` |

To mutate a tab found this way, acquire it with `--claim tab:ID`; `chrome.tabs` IDs
are the inventory tab IDs. `tabs.group` and `tabs.ungroup` require ownership of
every listed tab. Joining or updating an existing group requires ownership of
every tab in that group. Grouping never acquires or releases ownership.

A task started with `nodejs --group` groups its created tabs automatically;
acquired user tabs keep their existing grouping. Other tasks may leave tabs
ungrouped or organize them explicitly with these APIs.
Without `--group`, pages from `context.newPage()` normally open at the end of the
window, outside any group. When the CLI runs inside a Tabbit local task, new pages open
at the end of that task's project group while the group is open, in whichever
window holds it. A closed project group is never reopened; pages then follow the
task's `--group` setting. This placement does not grant ownership of the group's
other tabs or permission to mutate that group.

Get owned tab IDs and their `windowId` from `diagnose --task NAME` under `owned`;
inventory window IDs are `chrome.windows` IDs. Extension API group IDs are
integers, matching the IDs returned by `diagnose`. Supply the intended
window ID when creating a group. For observed owned tab IDs 17 and 18 in window 1:

```js
return await tabbit.evaluate(async ({tabIds, windowId}) => {
  const id = await chrome.tabs.group({tabIds, createProperties: {windowId}});
  return await chrome.tabGroups.update(id, {title: "Research", color: "blue"});
}, {tabIds: [17, 18], windowId: 1});
```

To add owned tab 19 to the group containing owned tab 17, reuse that tab's
`groupId`:

```js
return await tabbit.evaluate(async ({tabId, memberTabId}) => {
  const {groupId} = await chrome.tabs.get(memberTabId);
  return await chrome.tabs.group({tabIds: [tabId], groupId});
}, {tabId: 19, memberTabId: 17});
```

To ungroup those owned tabs while retaining task ownership:

```js
await tabbit.evaluate(async (tabIds) => {
  await chrome.tabs.ungroup(tabIds);
}, [17, 18]);
return {ungrouped: true};
```

List the user's tabs in the focused window, including tabs this task does not own:

```js
return await tabbit.evaluate(async () => {
  const tabs = await chrome.tabs.query({lastFocusedWindow: true});
  return tabs.map(({id, title, url, active, groupId}) => ({id, title, url, active, groupId}));
});
```

Summarize recent history with an input and ordinary JavaScript:

```js
return await tabbit.evaluate(async ({days, top}) => {
  const items = await chrome.history.search({
    text: "", startTime: Date.now() - days * 86_400_000, maxResults: 1000,
  });
  const visits = new Map();
  for (const item of items) {
    const host = new URL(item.url).host;
    visits.set(host, (visits.get(host) ?? 0) + (item.visitCount ?? 0));
  }
  return [...visits].sort((a, b) => b[1] - a[1]).slice(0, top)
    .map(([host, count]) => ({host, count}));
}, {days: 7, top: 10});
```

Find bookmarks and recently closed tabs:

```js
return await tabbit.evaluate(async ({query}) => {
  const bookmarks = (await chrome.bookmarks.search(query))
    .filter((node) => node.url).slice(0, 20)
    .map(({id, title, url}) => ({id, title, url}));
  const closed = (await chrome.sessions.getRecentlyClosed({maxResults: 10}))
    .flatMap((entry) => entry.tab ? [entry.tab] : entry.window?.tabs ?? [])
    .map(({title, url}) => ({title, url}));
  return {bookmarks, closed};
}, {query: "quarterly report"});
```

Check machine state before heavy work:

```js
return await tabbit.evaluate(async () => {
  const [cpu, memory, idle] = await Promise.all([
    chrome.system.cpu.getInfo(), chrome.system.memory.getInfo(),
    chrome.idle.queryState(60),
  ]);
  return {processors: cpu.numOfProcessors,
    availableMemoryGb: +(memory.availableCapacity / 2 ** 30).toFixed(1), idle};
});
```

Failures reject with a code: `EXTENSION_API_NOT_ALLOWED` for a method outside
the subset, `INVALID_ARGUMENT` for arguments the API cannot parse or that
exceed its limits (for example, `chrome.sessions` `maxResults` above 25), and
`EXTENSION_API_ERROR` with the API's own message (for example, an unknown tab
ID). Check `typeof chrome.tabs.remove === "undefined"` rather than probing.

## Extract complete evidence

Use these examples when extraction needs multiple programs or independent
scratch tabs. The pagination example collects all issues under the current Open
filter, deduplicating by absolute issue URL.

### Collect a paginated list across calls

Inspection established a server-rendered “Open issues” page, issue links matching
`main a.issue-link[href]`, and at most one `a[rel="next"]` link, absent only on the
last page. These are this site's completion signals; do not assume them elsewhere.
Navigate to the first page and initialize once in the current task:

```js
await expect(page.getByRole("heading", {name: "Open issues", exact: true})).toBeVisible();
globalThis.issueScan = {items: new Map(), visited: new Set(), nextUrl: page.url()};
return {startUrl: globalThis.issueScan.nextUrl};
```

Omit `--request-id` or supply a new ID for each execution. This example processes
two pages per call; choose a batch size appropriate to the source and deadline.
`globalThis.issueScan` preserves the accumulated items and continuation:

```js
const scan = globalThis.issueScan;
assert(scan, "Initialize the scan on the first page");
for (let i = 0; scan.nextUrl && i < 2; i++) {
  const url = scan.nextUrl;
  assert(!scan.visited.has(url), "Pagination returned to a visited page");
  await page.goto(url, {waitUntil: "domcontentloaded"});
  await expect(page.getByRole("heading", {name: "Open issues", exact: true})).toBeVisible();
  const rows = await page.locator("main a.issue-link[href]").evaluateAll(links =>
    links.map(a => ({title: (a.textContent || "").trim(), url: a.href})));
  const nextUrl = await page.locator('a[rel="next"]').evaluateAll(links => {
    if (links.length > 1) throw new Error("Ambiguous next page");
    return links[0]?.href ?? null;
  });
  for (const row of rows) scan.items.set(row.url, row);
  scan.visited.add(url);
  scan.nextUrl = nextUrl;
}
return {items: [...scan.items.values()], unique: scan.items.size,
  pagesRead: scan.visited.size, complete: scan.nextUrl === null, nextUrl: scan.nextUrl};
```

A partial result might report `pagesRead: 2`, `unique: 35`, `complete: false`, and
a `nextUrl` for page 3. Continue without reinitializing the scan, omitting
`--request-id` or supplying a new ID. When `complete: true`, `items` contains the deduplicated
collection; read the returned JSON file path if the result is large, then finish the task.

Report “35 unique open issues across 3 pages” only if those are the final verified
counts. If stopped early or a page fails, report partial coverage and the last
confirmed page count. A visited URL cycle is an error, not a completion signal.
For client-rendered lists, wait for each page's data-ready signal before reading
rows or treating an absent Next link as the end. For infinite scroll, use the
application's observed end marker or total count instead of assuming that one
unchanged scroll means completion.

### Collect independent sources concurrently

For independent sources, keep concurrency small and return failures
alongside results. This example closes each scratch tab in `finally`:

```js
const urls = ["https://example.com/", "https://example.org/"];
const settled = await Promise.allSettled(urls.map(async (url) => {
  const tab = await context.newPage();
  try {
    await tab.goto(url, {waitUntil: "domcontentloaded"});
    return await tab.locator("main").evaluate((main) => ({
      title: document.title,
      url: location.href,
      text: main.innerText || "",
    }));
  } finally {
    await tab.close();
  }
}));
return settled.map((item, index) => item.status === "fulfilled"
  ? item.value : {url: urls[index], error: String(item.reason)});
```
