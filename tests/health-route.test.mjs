import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const loadTs = createTsRequire(process.cwd(), {
  '@/lib/clone/offline-speech': { offlineSpeechSupported: () => false },
  '@/lib/data-foundation': { ensureDataFoundation: async () => ({ profile: { mode: 'development' }, manifest: { manifestVersion: 1 } }) },
  '@/lib/runtime-service': { getRuntimeIdentity: async () => ({ version: 'test', buildId: 'health-build' }) },
});
const { GET } = loadTs('./app/api/health/route');

test('health reports automatic media relay failover from local configuration without probing the network', async () => {
  const previous = process.env.SANMAO_RELAY_FAILOVER_ENABLED;
  try {
    process.env.SANMAO_RELAY_FAILOVER_ENABLED = '1';
    const response = await GET();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).automaticMediaRelayFailoverEnabled, true);

    process.env.SANMAO_RELAY_FAILOVER_ENABLED = '0';
    const disabled = await GET();
    assert.equal((await disabled.json()).automaticMediaRelayFailoverEnabled, false);
  } finally {
    if (previous === undefined) delete process.env.SANMAO_RELAY_FAILOVER_ENABLED;
    else process.env.SANMAO_RELAY_FAILOVER_ENABLED = previous;
  }
});