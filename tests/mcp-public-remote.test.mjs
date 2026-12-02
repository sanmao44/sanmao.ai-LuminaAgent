import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { createPinnedPublicMcpRequest } = createTsRequire(process.cwd())('./lib/mcp/public-remote');

test('public Remote MCP pins the complete checked DNS answer and rejects redirects', async () => {
  const requested = [];
  const destroyed = [];
  const request = await createPinnedPublicMcpRequest('https://mcp.example/mcp', { method: 'POST', signal: AbortSignal.timeout(1000) }, {
    resolveAddresses: async (hostname) => {
      assert.equal(hostname, 'mcp.example');
      return [{ address: '8.8.8.8', family: 4 }, { address: '1.1.1.1', family: 4 }];
    },
    createDispatcher: (lookup) => ({ lookup, async destroy() { destroyed.push(true); } }),
    fetchAsset: async (url, init) => {
      assert.equal(url.hostname, 'mcp.example');
      assert.equal(init.redirect, 'error');
      await new Promise((resolve, reject) => init.dispatcher.lookup('mcp.example', { all: true }, (error, addresses) => {
        if (error) reject(error);
        else { requested.push(...addresses); resolve(); }
      }));
      await new Promise((resolve, reject) => init.dispatcher.lookup('different.example', { all: true }, (error) => error ? resolve() : reject(new Error('unexpected host was resolved'))));
      return new Response('fixture response');
    },
  });
  assert.deepEqual(requested.map((item) => item.address), ['8.8.8.8', '1.1.1.1']);
  assert.equal(await request.response.text(), 'fixture response');
  await request.dispose();
  await request.dispose();
  assert.equal(destroyed.length, 1);
});

test('public Remote MCP refuses private, mixed, invalid and non-standard-port endpoints before sending', async () => {
  const blockedAddresses = [
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '8.8.8.8', family: 4 }, { address: '10.2.3.4', family: 4 }],
    [{ address: '::1', family: 6 }],
    [{ address: '2001:4860:4860::8888', family: 6 }, { address: 'fd00::1', family: 6 }],
  ];
  for (const addresses of blockedAddresses) {
    let sent = false;
    await assert.rejects(createPinnedPublicMcpRequest('https://mcp.example/mcp', {}, {
      resolveAddresses: async () => addresses,
      createDispatcher: () => ({ async destroy() {} }),
      fetchAsset: async () => { sent = true; return new Response(); },
    }), /非公网 IP/);
    assert.equal(sent, false);
  }

  for (const url of ['http://mcp.example/mcp', 'https://mcp.example:8443/mcp', 'https://localhost/mcp', 'https://mcp.example.local/mcp', 'https://user:pass@mcp.example/mcp']) {
    await assert.rejects(createPinnedPublicMcpRequest(url, {}, {
      resolveAddresses: async () => { throw new Error('DNS must not run for invalid endpoint'); },
    }));
  }
});

test('public Remote MCP stops DNS lookup when the request deadline expires', async () => {
  const controller = new AbortController();
  const request = createPinnedPublicMcpRequest('https://mcp.example/mcp', { signal: controller.signal }, {
    resolveAddresses: async (_hostname, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  });
  controller.abort(new Error('deadline'));
  await assert.rejects(request, /deadline/);
});
