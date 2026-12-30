import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

let hookValues = [];
let hookIndex = 0;
let filesystem = {};

const reactHooks = {
  useState(initial) {
    const index = hookIndex++;
    if (!(index in hookValues)) hookValues[index] = initial;
    return [hookValues[index], (next) => {
      hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next;
    }];
  },
  useEffect(effect, dependencies) {
    if (typeof document === 'undefined' && dependencies?.length === 0) return;
    effect();
  },
  useRef(initial) {
    const index = hookIndex++;
    if (!(index in hookValues)) hookValues[index] = { current: initial };
    return hookValues[index];
  },
};

function SelectMenu({ ariaLabel, triggerLabel, className }) {
  return createElement('button', { type: 'button', 'aria-label': ariaLabel, className }, triggerLabel);
}

function WorktreeManager({ directory, open }) {
  return createElement('section', { 'data-worktree-manager': true, directory, open });
}

const load = createTsRequire(process.cwd(), {
  react: reactHooks,
  '@/components/SelectMenu': { __esModule: true, default: SelectMenu },
  './AgentProjectWorktreeManager': { __esModule: true, default: WorktreeManager },
  './useAgentProjectFilesystem': { useAgentProjectFilesystem: () => filesystem },
});
const AgentProjectAccessControl = load('./components/AgentProjectAccessControl').default;
const directory = 'C:/projects/demo';

function props(overrides = {}) {
  return {
    directory,
    access: { available: true, projects: [directory], commandProjects: [], writeProjects: [] },
    busy: false,
    projectGrant: null,
    refresh: async () => {},
    changeProjectAccess: async () => {},
    setProjectWriteAccess: async () => {},
    pickProjectDirectory: async () => null,
    removeProjectDirectory: async () => {},
    onSelectDirectory: async () => {},
    ...overrides,
  };
}

function renderTree(componentProps) {
  hookIndex = 0;
  return AgentProjectAccessControl(componentProps);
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

test('project picker exposes a confirmed remove action that revokes access without deleting the local folder', async (t) => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  const previousWindow = globalThis.window;
  globalThis.window = { confirm: () => true };
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  let removedDirectory;
  let selectedDirectory = directory;
  const tree = renderTree(props({
    removeProjectDirectory: async (value) => { removedDirectory = value; },
    onSelectDirectory: async (value) => { selectedDirectory = value; },
  }));
  const [menu] = findElements(tree, (element) => element.type?.name === 'SelectMenu');
  assert.ok(menu);
  const [projectOption] = menu.props.options.filter((option) => option.value === directory);
  const [noProjectOption] = menu.props.options.filter((option) => option.value === '');
  assert.equal(projectOption.deletable, true);
  assert.ok(projectOption.deleteLabel);
  assert.equal(noProjectOption.deletable, undefined);

  menu.props.onDelete(directory);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(removedDirectory, directory);
  assert.equal(selectedDirectory, null, 'removing the active project also clears this conversation working-directory binding');
});

test('successful project access updates do not leave a floating confirmation over the composer', async () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  let changedDirectory;
  const componentProps = props({ changeProjectAccess: async (value) => { changedDirectory = value; } });
  const firstTree = renderTree(componentProps);
  const [context] = findElements(firstTree, (element) => element.type === 'details');
  const contextRef = context.props.ref;
  contextRef.current = { open: true, contains: () => true, querySelector: () => ({ focus() {} }) };
  const [accessButton] = findElements(firstTree, (element) => element.props?.className === 'agent-project-access-trigger');

  assert.ok(accessButton);
  assert.equal(accessButton.props.title, undefined);
  accessButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));

  const tree = renderTree(componentProps);
  const markup = renderToStaticMarkup(tree);
  assert.equal(changedDirectory, directory);
  assert.equal(findElements(context, (element) => element.props?.className === 'agent-project-access-trigger').length, 1,
    'the fixed-check permission stays grouped with project controls instead of adding a separate composer button');
  assert.equal(findElements(tree, (element) => element.props?.className === 'agent-project-access-trigger').length, 1);
  assert.equal(contextRef.current.open, false, 'successful actions close the project popover so it cannot cover the composer');
  let escapePrevented = false;
  let escapeStopped = false;
  context.props.onKeyDown({ key: 'Escape', preventDefault() { escapePrevented = true; }, stopPropagation() { escapeStopped = true; } });
  assert.equal(contextRef.current.open, false);
  assert.equal(escapePrevented && escapeStopped, true);
  assert.equal(findElements(tree, (element) => element.props?.className === 'agent-project-notice').length, 0);
  assert.doesNotMatch(markup, /\stitle=/u);
});

test('project access errors are shown in the control strip and clear automatically', async () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  const componentProps = props({ changeProjectAccess: async () => { throw new Error('本地权限更新失败'); } });
  const firstTree = renderTree(componentProps);
  const [context] = findElements(firstTree, (element) => element.type === 'details');
  const contextRef = context.props.ref;
  contextRef.current = { open: true, contains: () => true, querySelector: () => ({ focus() {} }) };
  const [accessButton] = findElements(firstTree, (element) => element.props?.className === 'agent-project-access-trigger');
  accessButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));

  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let expireNotice;
  globalThis.setTimeout = (callback, delay) => {
    assert.equal(delay, 5000);
    expireNotice = callback;
    return 1;
  };
  globalThis.clearTimeout = () => {};
  try {
    const errorTree = renderTree(componentProps);
    assert.equal(contextRef.current.open, true, 'a failed switch keeps the relevant project controls visible');
    const [notice] = findElements(errorTree, (element) => element.props?.role === 'status');
    assert.equal(notice.props.children, '本地权限更新失败');
    assert.equal(typeof expireNotice, 'function');

    expireNotice();
    assert.equal(contextRef.current.open, false, 'expired notices close the project popover');
    const clearedTree = renderTree(componentProps);
    assert.equal(findElements(clearedTree, (element) => element.props?.className === 'agent-project-notice').length, 0);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});


test('project write permission is independent from local command approval', async () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  let changed;
  const componentProps = props({ setProjectWriteAccess: async (...args) => { changed = args; } });
  const tree = renderTree(componentProps);
  const [writeButton] = findElements(tree, (element) => String(element.props?.className || '').includes('agent-project-write-trigger'));

  assert.ok(writeButton);
  assert.equal(writeButton.props['aria-pressed'], false);
  assert.match(writeButton.props['aria-description'], /命令执行权限独立管理/u);
  writeButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(changed, [directory, true]);
});

test('full access makes the selected authorized project writable without a second file permission toggle', () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  const tree = renderTree(props({ approvalPolicy: 'full' }));
  const [writeButton] = findElements(tree, (element) => String(element.props?.className || '').includes('agent-project-write-trigger'));

  assert.equal(writeButton.props['aria-pressed'], true);
  assert.equal(writeButton.props.disabled, true);
  assert.match(writeButton.props['aria-label'], /完全访问可写/u);
  assert.match(writeButton.props['aria-description'], /当前已授权项目.*自动读写/u);
  assert.match(renderToStaticMarkup(tree), /本轮自动可写/u);
});

test('worktree actions live in a separate composer menu and prepare only the confirmed target action', () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  const prepared = [];
  const componentProps = props({ onPrepareWorktreeAction: (...args) => prepared.push(args) });
  const firstTree = renderTree(componentProps);
  const [projectContext] = findElements(firstTree, (element) => element.type === 'details' && String(element.props?.className || '').startsWith('composer-project-context'));
  const [worktreeContext] = findElements(firstTree, (element) => element.type === 'details' && element.props?.className === 'composer-worktree-context');
  const [toggle] = findElements(worktreeContext, (element) => element.props?.className === 'agent-project-worktree-manager-trigger');

  assert.ok(projectContext);
  assert.ok(worktreeContext);
  assert.equal(findElements(projectContext, (element) => String(element.props?.className || '').includes('worktree')).length, 0);
  assert.ok(toggle);
  assert.equal(toggle.props['aria-expanded'], false);
  toggle.props.onClick();
  const openTree = renderTree(componentProps);
  const [manager] = findElements(openTree, (element) => element.type === WorktreeManager);
  assert.equal(manager.props.directory, directory);
  assert.equal(manager.props.open, true);

  const [openProjectContext] = findElements(openTree, (element) => element.type === 'details' && String(element.props?.className || '').startsWith('composer-project-context'));
  const [openWorktreeContext] = findElements(openTree, (element) => element.type === 'details' && element.props?.className === 'composer-worktree-context');
  openProjectContext.props.ref.current = { open: true };
  openWorktreeContext.props.ref.current = { open: true };
  manager.props.onPrepareAction('cleanup', 'a'.repeat(24));

  assert.deepEqual(prepared, [['cleanup', 'a'.repeat(24)]]);
  assert.equal(openProjectContext.props.ref.current.open, false);
  assert.equal(openWorktreeContext.props.ref.current.open, false);
});
test('fixed-check permission is grouped with project controls and disabled when no project is selected', async () => {
  hookValues = [];
  filesystem = { working: false, loading: false, ready: true, status: null, enable: async () => {} };
  let changed;
  const componentProps = props({ changeProjectAccess: async (value) => { changed = value; } });
  const tree = renderTree(componentProps);
  const [toggle] = findElements(tree, (element) => element.props?.className === 'agent-project-access-trigger');

  assert.ok(toggle);
  assert.equal(toggle.props['aria-pressed'], false);
  assert.match(toggle.props['aria-label'], /固定检查权限：每次确认/u);
  assert.match(toggle.props['aria-description'], /固定检查.*开启「完全访问」后.*系统沙箱.*自动执行/u);
  assert.equal(toggle.props.children[1].props.children, '固定检查：确认');
  toggle.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(changed, directory, 'the click grants only the selected project');

  hookValues = [];
  let revoked;
  const grantedTree = renderTree(props({
    projectGrant: { directory, expiresAt: Date.now() + 60_000, revision: 'grant-revision' },
    changeProjectAccess: async (value) => { revoked = value; },
  }));
  const [grantedToggle] = findElements(grantedTree, (element) => element.props?.className === 'agent-project-access-trigger');
  assert.equal(grantedToggle.props['aria-pressed'], true);
  assert.equal(grantedToggle.props.children[1].props.children, '固定检查：自动');
  grantedToggle.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(revoked, null, 'the same composer click restores per-command approval');

  hookValues = [];
  const noProjectTree = renderTree(props({ directory: null }));
  const [disabledToggle] = findElements(noProjectTree, (element) => element.props?.className === 'agent-project-access-trigger');
  assert.equal(disabledToggle.props.disabled, true);
  assert.match(disabledToggle.props['aria-label'], /固定检查权限：未选择项目/u);
  assert.equal(disabledToggle.props.children[1].props.children, '固定检查权限');
});
