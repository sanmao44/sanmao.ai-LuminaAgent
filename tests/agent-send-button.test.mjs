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

test('running composer presents separate accessible queue and stop actions', () => {
  const { controls, calls } = buttonProps({ busy: true });
  const [send, stop] = controls.props.children;
  assert.equal(controls.props.role, 'group');
  assert.equal(send.props['aria-label'], '排队发送');
  assert.equal(stop.props['aria-label'], '停止当前回答');
  assert.equal(send.props.disabled, false);
  assert.notEqual(stop.props.disabled, true);
  send.props.onClick();
  stop.props.onClick();
  assert.deepEqual(calls, ['send', 'stop']);

  const [blockedSend, availableStop] = buttonProps({ busy: true, disabled: true }).controls.props.children;
  assert.equal(blockedSend.props.disabled, true);
  assert.notEqual(availableStop.props.disabled, true);
});
