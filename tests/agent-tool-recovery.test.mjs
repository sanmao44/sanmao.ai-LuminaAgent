import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { projectFailureRecoveryHint } = load('./lib/agent/tool-recovery');

function failure(overrides) {
  return { category: 'command', code: 'PROJECT_TERMINAL_EXIT_NONZERO', message: 'command failed', evidence: [], ...overrides };
}

test('project recovery guidance follows the installed private toolchain and locked NuGet paths', () => {
  const nuget = projectFailureRecoveryHint(failure({ projectFailureKind: 'missing_dependency', projectDependencyRuntime: 'dotnet' }));
  assert.match(nuget, /packages\.lock\.json/u);
  assert.match(nuget, /官方 NuGet 源/u);
  assert.match(nuget, /复测原命令/u);

  const runtimes = [
    ['py', /自动准备 Python 运行时/u],
    ['go.exe', /自动准备 Go 工具链/u],
    ['dotnet', /自动准备 \.NET SDK/u],
    ['cargo', /rust-toolchain/u],
  ];
  for (const [command, expected] of runtimes) {
    const hint = projectFailureRecoveryHint(failure({ projectFailureKind: 'missing_executable', projectMissingCommand: command }));
    assert.match(hint, expected, command);
    assert.doesNotMatch(hint, /node_modules\/\.bin/u, command);
    assert.match(hint, /不要.*未经(?:校验|核验)/u, command);
  }

  const other = projectFailureRecoveryHint(failure({ projectFailureKind: 'missing_executable', projectMissingCommand: 'vite' }));
  assert.match(other, /node_modules\/\.bin/u);
});
