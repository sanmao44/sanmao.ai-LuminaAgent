import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

let hookValues = [];
let hookIndex = 0;
let effects = [];
const reactHooks = {
  useState(initial) {
    const index = hookIndex++;
    if (!(index in hookValues)) hookValues[index] = initial;
    return [hookValues[index], (next) => {
      hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next;
    }];
  },
  useEffect(effect) { effects.push(effect); },
};
const styles = {
  manager: 'manager', header: 'header', refresh: 'refresh', error: 'error', muted: 'muted',
  list: 'list', item: 'item', details: 'details', actions: 'actions', secondary: 'secondary',
  danger: 'danger', confirm: 'confirm', note: 'note',
};
const load = createTsRequire(process.cwd(), {
  react: reactHooks,
  './AgentProjectWorktreeManager.module.css': { __esModule: true, default: styles },
});
const AgentProjectWorktreeManager = load('./components/AgentProjectWorktreeManager').default;

function render(props) {
  hookIndex = 0;
  effects = [];
  return AgentProjectWorktreeManager(props);
}

function findElements(node, predicate, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, found);
  } else if (node && typeof node === 'object') {
    if (predicate(node)) found.push(node);
    findElements(node.props?.children, predicate, found);
  }
  return found;
}

async function settle() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

const cleanWorktree = {
  key: 'a'.repeat(24),
  worktreePath: `.sanmao-agent/worktrees/run-${'a'.repeat(24)}`,
  branch: `sanmao/agent-run-${'a'.repeat(24)}`,
  clean: true,
  changedCount: 0,
};

test('worktree manager lists clean worktrees and requires an explicit confirmation before preparing cleanup', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  const prepared = [];
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return { ok: true, json: async () => ({ ok: true, worktrees: [cleanWorktree], truncated: false }) };
  };
  try {
    const props = { directory: 'C:/projects/demo', open: true, canRequestActions: true, onPrepareAction: (...args) => prepared.push(args) };
    render(props);
    const effect = effects[0];
    assert.equal(typeof effect, 'function');
    effect();
    await settle();

    const tree = render(props);
    assert.match(requestedUrl, /\/api\/agent\/worktrees\?directory=C%3A%2Fprojects%2Fdemo/u);
    assert.equal(findElements(tree, (element) => element.props?.children === cleanWorktree.worktreePath).length, 1);
    const [cleanup] = findElements(tree, (element) => element.type === 'button' && element.props?.children === '清理…');
    cleanup.props.onClick();

    const confirmTree = render(props);
    const [confirm] = findElements(confirmTree, (element) => element.type === 'button' && element.props?.children === '确认并准备请求');
    assert.ok(confirm);
    assert.deepEqual(prepared, []);
    confirm.props.onClick();
    assert.deepEqual(prepared, [['cleanup', cleanWorktree.key]]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('dirty worktrees offer inspection and never show a cleanup confirmation button', async () => {
  const originalFetch = globalThis.fetch;
  const dirty = { ...cleanWorktree, clean: false, changedCount: 3 };
  const prepared = [];
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, worktrees: [dirty], truncated: false }) });
  try {
    const props = { directory: 'C:/projects/demo', open: true, canRequestActions: true, onPrepareAction: (...args) => prepared.push(args) };
    render(props);
    effects[0]();
    await settle();

    const tree = render(props);
    const [inspect] = findElements(tree, (element) => element.type === 'button' && element.props?.children === '让 Agent 检查');
    assert.ok(inspect);
    assert.equal(findElements(tree, (element) => element.type === 'button' && element.props?.children === '清理…').length, 0);
    inspect.props.onClick();
    assert.deepEqual(prepared, [['inspect', dirty.key]]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('read-only project worktree manager cannot prepare inspect or cleanup requests', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, worktrees: [cleanWorktree], truncated: false }) });
  try {
    const props = { directory: 'C:/projects/demo', open: true, canRequestActions: false };
    render(props);
    effects[0]();
    await settle();
    const tree = render(props);
    assert.equal(findElements(tree, (element) => element.type === 'button' && element.props?.children === '清理…').length, 0);
    assert.equal(findElements(tree, (element) => element.props?.children === '当前项目为只读；Agent worktree 操作不可用。').length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('closed worktree manager does not fetch project state', () => {
  const tree = render({ directory: 'C:/projects/demo', open: false, canRequestActions: false });
  assert.equal(tree, null);
  effects[0]();
});
