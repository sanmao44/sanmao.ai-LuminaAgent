import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTsRequire } from './ts-require.mjs';

const { default: AgentSendButton } = createTsRequire(fileURLToPath(new URL('..', import.meta.url)))('./components/AgentSendButton');

function buttonProps(overrides) {
  const calls = [];
  return {
    calls,
    controls: AgentSendButton({
      busy: false,
      disabled: false,
      title: '发送',
      Icon: () => null,
      onSend: () => calls.push('send'),
      onStop: () => calls.push('stop'),
      onPause: () => calls.push('pause'),
      onResume: () => calls.push('resume'),
      ...overrides,
    }),
  };
}

test('idle composer sends without invoking stop and respects validation', () => {
  const { controls, calls } = buttonProps();
  assert.equal(controls.type, 'button');
  assert.equal(controls.props['aria-label'], '发送');
  assert.equal(controls.props.disabled, false);
  controls.props.onClick();
  assert.deepEqual(calls, ['send']);
  assert.equal(buttonProps({ disabled: true }).controls.props.disabled, true);
});

test('busy composer uses one button for a draft, safe pause, resume, or stop', () => {
  for (const [options, label, expected] of [
    [{ state: 'running' }, '排队发送', 'send'],
    [{ state: 'running', disabled: true }, '暂停当前任务', 'pause'],
    [{ state: 'paused' }, '继续任务', 'resume'],
    [{ state: 'paused', disabled: true }, '继续任务', 'resume'],
    [{ state: 'waiting_for_input', disabled: true }, '停止等待中的任务', 'stop'],
  ]) {
    const { controls, calls } = buttonProps({ busy: true, ...options });
    assert.equal(controls.type, 'button');
    assert.equal(controls.props['aria-label'], label);
    assert.equal(controls.props.disabled, false);
    controls.props.onClick();
    assert.deepEqual(calls, [expected]);
  }
  assert.equal(buttonProps({ busy: true, state: 'pausing' }).controls.props.disabled, true);
  const connecting = buttonProps({ busy: true, disabled: true });
  assert.equal(connecting.controls.props.disabled, true);
  assert.equal(connecting.controls.props.onClick, undefined);
});
