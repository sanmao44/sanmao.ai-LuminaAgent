import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const contract = createTsRequire(process.cwd())('./apps/api/agent-application-contract');

test('known local model input validation exposes fixed public copy without provider diagnostics', () => {
  const failure = Object.assign(new Error('private provider body: sk-secret source data'), {
    providerFailureKind: 'input',
    providerResponse: false,
    providerInputErrorCode: 'image_input_unsupported',
  });
  assert.deepEqual(contract.publicModelInputError(failure), {
    errorCode: 'image_input_unsupported',
    message: '当前选择的模型不支持图片输入。请切换到支持图片理解的模型（例如 DeepSeek Flash）后重试。',
  });
  for (const other of [
    null,
    'image_input_unsupported',
    { ...failure, providerFailureKind: 'http' },
    { ...failure, providerResponse: true },
    { ...failure, providerResponse: undefined },
    { ...failure, providerInputErrorCode: 'unknown_input' },
    { providerInputErrorCode: 'image_input_unsupported' },
  ]) assert.equal(contract.publicModelInputError(other), null);
});

test('application output contract preserves JSON status and stream metadata', async () => {
  const json = contract.applicationJson({ ok: true }, { status: 202 });
  assert.deepEqual(json, { kind: 'json', body: { ok: true }, status: 202 });

  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {}\n\n')); controller.close(); } });
  const output = contract.applicationStream(stream, { 'X-Run-Id': 'run-1' }, 206);
  assert.equal(output.kind, 'stream');
  assert.equal(output.status, 206);
  assert.deepEqual(output.headers, { 'X-Run-Id': 'run-1' });
  assert.equal(new TextDecoder().decode(await new Response(output.body).arrayBuffer()), 'data: {}\n\n');
});
