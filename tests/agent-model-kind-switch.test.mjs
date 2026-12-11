import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

function renderWithModelKind() {
  let kind = 'chat';
  const jsx = (type, props) => ({ type, props });
  const load = createTsRequire(process.cwd(), {
    react: { useState: (initial) => [kind ?? initial, (next) => { kind = typeof next === 'function' ? next(kind) : next; }] },
    'react/jsx-runtime': { Fragment: Symbol('Fragment'), jsx, jsxs: jsx },
    '@/components/ModelPicker': { default: (props) => ({ type: 'ModelPicker', props }) },
  });
  const ComposerModelPicker = load('@/components/AgentComposerModelPicker').default;
  const AgentModelKindSwitch = load('@/components/AgentModelKindSwitch').default;
  const chat = { models: [{ id: 'chat-model' }], value: 'chat-model', defaultModelId: 'chat-default', onChange: () => {} };
  const image = { models: [{ id: 'image-model' }], value: 'image-model', capability: 'generate', defaultModelId: 'image-default', onChange: () => {} };
  const render = () => {
    const composer = ComposerModelPicker({ chat, image });
    const [switchElement, pickerElement] = composer.props.children;
    return {
      picker: pickerElement.props,
      switch: AgentModelKindSwitch(switchElement.props),
    };
  };
  return { render, getKind: () => kind };
}

test('main Agent exposes independent LLM and image-model selectors without changing task routing', () => {
  const { render, getKind } = renderWithModelKind();
  let current = render();
  assert.equal(getKind(), 'chat');
  assert.equal(current.picker.value, 'chat-model');
  assert.equal(current.picker.capability, 'chat');
  assert.equal(current.picker.onChange instanceof Function, true);
  assert.equal(current.picker.models[0].id, 'chat-model');

  current.switch.props.children.find((button) => button.props.children === '图像').props.onClick();
  assert.equal(getKind(), 'image');
  current = render();
  assert.equal(current.picker.value, 'image-model');
  assert.equal(current.picker.capability, 'generate');
  assert.equal(current.picker.models[0].id, 'image-model');

  current.switch.props.children.find((button) => button.props.children === 'LLM').props.onClick();
  assert.equal(getKind(), 'chat');
  current = render();
  assert.equal(current.picker.value, 'chat-model');
  assert.equal(current.picker.capability, 'chat');
});
