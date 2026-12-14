import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveStartCommand } from '../scripts/start-app.mjs';

test('Windows production start uses the launcher that provisions the media relay', () => {
  const invocation = resolveStartCommand('win32', 'C:/SANMAO AI');

  assert.equal(invocation.command, 'powershell.exe');
  assert.deepEqual(invocation.args, [
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', 'C:\\SANMAO AI\\scripts\\start.ps1',
    '-FreeRelay',
  ]);
});

test('macOS and Linux production starts use their managed launchers', () => {
  assert.deepEqual(resolveStartCommand('darwin', '/app'), {
    command: 'sh',
    args: ['/app/scripts/start-macos.sh'],
  });
  assert.deepEqual(resolveStartCommand('linux', '/app'), {
    command: 'sh',
    args: ['/app/scripts/start-linux.sh'],
  });
});
