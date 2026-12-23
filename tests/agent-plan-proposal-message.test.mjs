import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(new URL('../components', import.meta.url).pathname, {
  './AgentPlanProposalCard.module.css': { __esModule: true, default: {
    card: 'card', header: 'header', section: 'section', label: 'label', summary: 'summary', question: 'question', options: 'options',
    steps: 'steps', number: 'number', stepText: 'step-text', footer: 'footer',
  } },
});
const PlanMessage = load('./AgentPlanProposalMessage').default;
const clarification = { version: 1, state: 'clarifying', revision: 1, objective: '修复上传问题', summary: '先确认验收范围。', assumptions: [],
  questions: [{ id: 'q1', prompt: '是否需要测试？', options: [
    { id: 'yes', label: '修复并测试', details: '验证改动', recommended: true },
    { id: 'no', label: '只修复', details: '不运行测试', recommended: false },
  ] }], steps: [], acceptanceCriteria: [], risks: [] };
const ready = { ...clarification, state: 'ready', revision: 2, questions: [],
  steps: [{ id: 'fix', title: '修复', details: '修正上传流程', outputs: ['可用上传'] }], acceptanceCriteria: ['上传成功'] };
const request = planProposal => ({ questionId: 'question-1', prompt: '继续', planProposal, askedAt: '2026-12-19T00:00:00Z' });
const render = plan => renderToStaticMarkup(createElement(PlanMessage, { runId: 'run-1', request: request(plan), async onSubmitGuidance() {} }));

test('clarification plan appears as a conversation card with recommended options', () => {
  const html = render(clarification);
  assert.match(html, /计划需求澄清/);
  assert.match(html, /修复上传问题/);
  assert.match(html, /是否需要测试？/);
  assert.match(html, /修复并测试（推荐）/);
  assert.doesNotMatch(html, /确认计划并开始执行/);
});

test('ready plan shows execution steps, acceptance criteria, and explicit confirmation', () => {
  const html = render(ready);
  assert.match(html, /待确认的执行计划/);
  assert.match(html, /执行步骤/);
  assert.match(html, /修正上传流程/);
  assert.match(html, /上传成功/);
  assert.match(html, /确认计划并开始执行/);
});
