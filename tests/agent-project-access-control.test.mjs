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

const load = createTsRequire(process.cwd(), {
  react: reactHooks,
  '@/components/SelectMenu': { __esModule: true, default: SelectMenu },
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
  const [writeButton] = findElements(tree, (element) => element.props?.className === 'agent-project-write-trigger');

  assert.ok(writeButton);
  assert.equal(writeButton.props['aria-pressed'], false);
  assert.match(writeButton.props['aria-description'], /命令执行权限单独管理/u);
  writeButton.props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(changed, [directory, true]);
});
