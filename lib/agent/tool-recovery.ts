import type { ToolRuntimeFailure } from '@/packages/tool-runtime/runtime';

export type AgentToolFailureRecord = ToolRuntimeFailure & {
  toolName?: string;
  readOnly?: boolean;
};

export function projectFailureRecoveryHint(failure: AgentToolFailureRecord) {
  const targets = failure.projectRepairTargets?.slice(0, 4).map(target => `${target.path}:${target.line}:${target.column}`).join('、');
  const targetHint = targets ? `优先读取这些已授权项目文件：${targets}。` : '';
  switch (failure.projectFailureKind) {
    case 'missing_dependency':
      if (failure.projectDependencyRuntime === 'node') return targetHint + 'Node 依赖缺失：仅在 npm 锁文件和官方 registry 验证通过后，运行固定 npm ci --ignore-scripts，再复测原检查。';
      if (failure.projectDependencyRuntime === 'python') return targetHint + 'Python 依赖缺失：仅对无冲突锁文件、逐项固定版本并附 SHA-256 哈希的 requirements.txt，将 wheel 安装到项目内受控依赖目录，再复测原命令。';
      if (failure.projectDependencyRuntime === 'go') return targetHint + 'Go 模块依赖缺失：核对 go.mod/go.sum；仅在依赖版本与 h1 校验值完整、没有 replace 或工作区覆盖时，通过固定的 go mod download 和官方 checksum database 恢复，再复测原命令。';
      if (failure.projectDependencyRuntime === 'cargo') return targetHint + 'Rust crate 依赖缺失：仅在 Cargo.lock 全部 registry 源为 crates.io 且校验和完整、没有 Cargo source override 时执行固定 cargo fetch --locked，再复测原命令。';
      if (failure.projectDependencyRuntime === 'dotnet') return targetHint + 'NuGet 依赖缺失：仅对单个 .NET 项目、完整 packages.lock.json 和默认官方 NuGet 源执行 locked restore；检查自动恢复步骤的实际回执，随后复测原命令。自定义源、无完整锁文件或多个项目时不要改用任意下载命令。';
      return targetHint + '缺少依赖但运行时未确认：先观察具体报错和项目锁文件，不要猜测 npm 或 pip。';
    case 'missing_executable':
      if (/^(?:python(?:\d+(?:\.\d+)?)?|py)$/iu.test(failure.projectMissingCommand || '')) return targetHint + '缺少 Python 解释器：只读检查不会安装；允许执行时，Project Terminal 会在 SANMAO 私有目录准备并校验 Python。若回执包含“自动准备 Python 运行时”，按其中的实际错误继续排查；不要运行未经校验的下载脚本或修改系统 PATH。';
      if (/^(?:go(?:\.exe)?)$/iu.test(failure.projectMissingCommand || '')) return targetHint + '缺少 Go：只读检查不会安装；允许执行时，Project Terminal 会从 Go 官方发布清单准备私有工具链。若回执包含“自动准备 Go 工具链”，按其中的实际错误继续排查；不要改用未经核验的下载源或修改系统 PATH。';
      if (/^(?:dotnet(?:\.exe)?)$/iu.test(failure.projectMissingCommand || '')) return targetHint + '缺少 .NET SDK：只读检查不会安装；符合项目命令和 global.json 条件且允许执行时，Project Terminal 会从 Microsoft 官方发布清单准备私有 SDK。若回执包含“自动准备 .NET SDK”，按其中的实际错误继续排查；不要改用未经核验的下载源或修改系统 PATH。';
      if (/^(?:cargo|rustc|rustup)(?:\.exe)?$/iu.test(failure.projectMissingCommand || '')) return targetHint + '缺少 Rust 工具链：只读检查不会安装；项目 rust-toolchain 清单有效且允许执行时，Project Terminal 会按该清单或 stable 通道，从 Rust 官方端点校验并准备私有工具链。若回执包含准备步骤，按实际错误继续排查；不要运行未经校验的安装脚本。';
      return targetHint + '诊断类型是缺少可执行文件：先盘点项目脚本、node_modules/.bin 和已安装 CLI，选择真实存在的最小替代，不要假设工具已安装。';
    case 'syntax_error':
      return targetHint + '诊断类型是语法或运行时错误：读取相关文件，修复根因后重新运行原失败检查。';
    case 'type_error':
      return targetHint + '诊断类型是类型错误：读取对应源码和类型定义，修复后重新运行原失败检查。';
    case 'test_failure':
      return targetHint + '诊断类型是测试失败：只修复失败测试涉及的根因，成功后重新运行原失败检查。';
    case 'permission_failure':
      return targetHint + '诊断类型是权限或执行入口问题：改用同一 CLI 的 .cmd/.exe 或已授权路径，不要修改系统安全策略。';
    case 'environment_failure':
      return targetHint + '诊断类型是环境或配置问题：检查项目路径、配置和运行时版本，选择最小修复后复测。';
    default:
      return targetHint;
  }
}

export type AgentToolRecoveryPlan = {
  action: 'repair_arguments' | 'retry_readonly' | 'reflection' | 'stop';
  category: ToolRuntimeFailure['category'];
  toolNames: string[];
  instruction: string;
  userMessage: string;
};

function failureSignature(failure: AgentToolFailureRecord) {
  return [failure.toolName || '', failure.category, failure.code, failure.message].join('\\u0000');
}

/**
 * Convert runtime failure evidence into one bounded recovery decision.
 *
 * The loop can repair independent read failures. Each failed call gets one
 * attempt, and policy, capability and unclassified failures require separate evidence.
 */
export function planAgentToolFailureRecovery(
  failures: readonly AgentToolFailureRecord[],
): AgentToolRecoveryPlan | null {
  if (!failures.length) return null;
  const unique = new Set(failures.map(failureSignature));
  const first = failures[0];
  if (failures.length !== 1 || unique.size > 1 || !first.toolName) {
    const toolNames = [...new Set(failures.map((failure) => failure.toolName).filter((name): name is string => Boolean(name)))];
    if (toolNames.length && !failures.some((failure) => failure.category === 'policy_blocked')) {
      return {
        action: 'reflection',
        category: first.category,
        toolNames,
        instruction: '上一步工具执行出现失败。把失败和已成功回执当作观察证据，说明最可能原因，选择尚未尝试且已授权的只读替代工具；不要重放失败调用，不要把未核验的操作说成完成。若没有可用替代路径，说明具体阻塞点。',
        userMessage: '工具调用失败，Agent 将检查已授权的只读替代路径。',
      };
    }
    return {
      action: 'stop',
      category: first.category,
      toolNames,
      instruction: '工具本轮出现多个失败或同一失败重复出现。不要继续试探或重放调用；整理已确认的结果和失败证据，说明需要用户决定的下一步。',
      userMessage: '本轮出现重复或不同类型的工具失败，已停止自动重试，避免继续空转或重复产生外部副作用。请根据失败证据决定是否更换工具、补充权限或提供新线索。',
    };
  }
  const hasArgumentValidationEvidence = first.evidence.some((item) =>
    item.kind === 'arguments'
    && ((item.signal === 'json_parse' && item.value === 'invalid')
      || (item.signal === 'validation_code' && typeof item.value === 'string' && item.value.length > 0)));
  if (first.category === 'model_misuse' && first.recovery === 'repair_arguments' && hasArgumentValidationEvidence) {
    return {
      action: 'repair_arguments',
      category: first.category,
      toolNames: [first.toolName || ''],
      instruction: `工具 ${first.toolName} 的参数被运行时拒绝。只允许修正参数后重新调用同一个工具一次；不要重复原参数，不要改用写入工具，也不要把未成功的调用说成完成。`,
      userMessage: `工具 ${first.toolName} 的参数无效。Agent 已进入一次性参数修正，不会无限重试。`,
    };
  }
  const hasTransportEvidence = first.evidence.some((item) =>
    (item.kind === 'execution' || item.kind === 'result')
      && item.signal === 'network_error_code' && typeof item.value === 'string' && item.value.length > 0);
  if (first.category === 'environment' && first.recovery === 'inspect_and_retry' && first.retryable && first.readOnly === true && hasTransportEvidence) {
    return {
      action: 'retry_readonly',
      category: first.category,
      toolNames: [first.toolName || ''],
      instruction: `工具 ${first.toolName} 遇到有传输证据的环境故障。先依据该传输错误码判断，再用原参数对同一个只读工具重试一次；禁止改成写操作或重复提交可能产生副作用的请求。`,
      userMessage: `工具 ${first.toolName} 遇到可确认的环境故障。Agent 将对同一只读调用重试一次，若仍失败会停止并给出排除证据。`,
    };
  }
  if (first.category !== 'policy_blocked') {
    const projectHint = projectFailureRecoveryHint(first);
    return {
      action: 'reflection',
      category: first.category,
      toolNames: [first.toolName],
      instruction: `${projectHint}${projectHint ? ' ' : ''}工具 ${first.toolName} 执行失败。把错误当作观察证据，说明最可能原因，并选择一个尚未尝试且已授权的只读替代工具继续；不要重放失败调用或扩大原请求范围。若没有可用替代路径，说明具体阻塞点。`,
      userMessage: `工具 ${first.toolName} 执行失败，Agent 将检查已授权的只读替代路径。`,
    };
  }
  const categoryMessage = '权限或策略拦截，不能通过重复调用或替代调用绕过。';
  return {
    action: 'stop',
    category: first.category,
    toolNames: [first.toolName || ''],
    instruction: `${categoryMessage}整理已确认的失败证据并停止，不要继续试探工具。`,
    userMessage: `${categoryMessage}本轮已停止自动调用，避免把未确认的结果说成成功。`,
  };
}
