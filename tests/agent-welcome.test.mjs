import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const source = await readFile(new URL('../components/AgentWelcome.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
}).outputText;
const module = { exports: {} };
const stubRequire = (specifier) => specifier === '@/components/AgentOrb'
  ? ({ label, className, state }) => createElement('i', { 'data-label': label, className, 'data-state': state })
  : specifier === '@/components/AgentCreativeFlowIcon'
    ? ({ kind }) => createElement('span', { 'data-flow-icon': kind })
    : specifier === '@/components/AgentInteractionModeControl'
      ? ({ mode, onChange, compact }) => createElement('div', { 'data-mode-control': mode },
        ...(compact ? ['conversation', 'work'] : ['auto', 'conversation', 'work']).map((value) => createElement('button', {
          key: value, 'aria-pressed': value === mode, onClick: () => onChange(value),
        }, value)))
      : require(specifier);new Function('require', 'module', 'exports', compiled)(stubRequire, module, module.exports);
const AgentWelcome = module.exports.default;

test('AgentWelcome exposes the project planning mode with its read-only scope', () => {
  const markup = renderToStaticMarkup(createElement(AgentWelcome, { orbState: 'idle', examples: [], interactionMode: 'plan',
    onInteractionModeChange() {}, onSelectExample() {} }));
  assert.match(markup, /先澄清需求并生成可确认计划，确认后再执行/);
  assert.doesNotMatch(markup, />plan<\/button>/);
  assert.match(markup, /计划/);
});

test('AgentWelcome renders the empty conversation prompt and examples', () => {
  const markup = renderToStaticMarkup(createElement(AgentWelcome, {
    orbState: 'idle',
    examples: ['例子一', '例子二'],
    interactionMode: 'auto',
    onInteractionModeChange: () => {},
    onSelectExample: () => {},
  }));
  assert.match(markup, /agent-welcome/);
  assert.match(markup, /<h1>创作助手<\/h1>/);
  assert.match(markup, /直接提问、上传素材/);
  assert.match(markup, /例子一/);
  assert.match(markup, /例子二/);
  assert.match(markup, /agent-welcome-orb/);
  assert.match(markup, /选择规划短片工作流/);
  assert.match(markup, /data-flow-icon="film"/);
  assert.match(markup, /data-mode-control="auto"/);
  assert.match(markup, /自动判断每条请求应该回答、联网还是执行/);
  assert.match(markup, /data-mode-control="auto"/);
  assert.match(markup, /自动判断每条请求应该回答、联网还是执行/);
});

test('AgentWelcome exposes the recent creative draft when available', () => {
  const markup = renderToStaticMarkup(createElement(AgentWelcome, {
    orbState: 'idle',
    examples: [],
    interactionMode: 'work',
    onInteractionModeChange: () => {},
    recentDraft: { title: '产品海报', prompt: '恢复这张产品海报' },
    onSelectExample: () => {},
  }));
  assert.match(markup, /继续最近创作/);
  assert.match(markup, /产品海报/);
  assert.match(markup, /data-mode-control="work"/);
  assert.match(markup, /处理并验证已授权项目中的任务/);
  assert.match(markup, /data-mode-control="work"/);
  assert.match(markup, /处理并验证已授权项目中的任务/);
});
