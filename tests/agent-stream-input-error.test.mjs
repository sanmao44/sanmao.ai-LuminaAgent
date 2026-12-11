import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { streamAgentResult } = load('./apps/api/agent-stream');
const { describeProviderFailure } = load('./lib/providers');
const metadata = { images: [], files: [], generations: [], model: 'test', deliverable: 'TEXT' };
const publicMessage = '当前选择的模型不支持图片输入。请切换到支持图片理解的模型（例如 DeepSeek Flash）后重试。';

function localImageInputError() {
  return Object.assign(new Error('private provider diagnostic: source data'), {
    providerFailureKind: 'input',
    providerResponse: false,
    providerInputErrorCode: 'image_input_unsupported',
  });
}

async function eventsFrom(response) {
  return (await response.text()).split('\n\n').filter(Boolean)
    .map((frame) => JSON.parse(frame.replace(/^data: /, '')));
}

for (const phase of ['open', 'read']) {
  test(`stream maps a known local image validation failure during ${phase} to public copy`, async () => {
    const error = localImageInputError();
    const upstream = phase === 'open'
      ? async () => { throw error; }
      : { body: new ReadableStream({ pull(controller) { controller.error(error); } }) };
    let settlement;
    const events = await eventsFrom(streamAgentResult(upstream, metadata, undefined, (result) => { settlement = result; }));
    assert.deepEqual(events.find((event) => event.type === 'error'), {
      type: 'error', message: publicMessage, errorCode: 'image_input_unsupported',
    });
    assert.equal(events.some((event) => event.type === 'final'), false);
    assert.equal(JSON.stringify(events).includes('private provider diagnostic'), false);
    assert.deepEqual(settlement, { status: 'error', responseChars: 0, error: publicMessage });
  });
}

for (const [name, fields] of [
  ['upstream response with a matching code', { providerResponse: true }],
  ['HTTP failure with a matching code', { providerFailureKind: 'http', providerResponse: true, providerStatus: 503 }],
  ['unknown local input code', { providerInputErrorCode: 'unknown_input' }],
]) {
  test(`stream preserves existing provider diagnostics for ${name}`, async () => {
    const error = Object.assign(localImageInputError(), fields);
    const events = await eventsFrom(streamAgentResult(async () => { throw error; }, metadata));
    assert.deepEqual(events.find((event) => event.type === 'error'), {
      type: 'error', message: describeProviderFailure(error),
    });
  });
}
