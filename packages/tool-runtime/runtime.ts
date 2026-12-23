import { parseToolArguments, resolveExtraToolPolicy, type ToolDefinition, type ToolGatingContext, type ToolPolicyDecision, type ToolPolicyResolver } from '../contracts/tool';
import { AGENT_PROJECT_TERMINAL_EXIT_NONZERO, type AgentProjectDependencyRuntime, type AgentProjectFailureKind, type AgentProjectRepairTarget } from '../contracts/project-terminal';
import { runToolLoop, type RunToolLoopOptions, type ToolLoopCall, type ToolLoopMessage, type ToolLoopTraceStep } from './tool-loop';
import type { RuntimeObserver } from '../contracts/observability';

export type ToolRuntimeCall = ToolLoopCall & { function: { name: string; arguments?: string } };
export type ToolFailureCategory = 'capability_missing' | 'policy_blocked' | 'model_misuse' | 'environment' | 'command' | 'unclassified';
export type ToolFailureRecovery = 'provide_tool' | 'request_authorization' | 'repair_arguments' | 'retry' | 'inspect_and_retry' | 'stop';
export type ToolFailureEvidence = {
  kind: 'policy' | 'arguments' | 'execution' | 'result';
  detail: string;
  signal?: 'policy_decision' | 'authorization_decision' | 'json_parse' | 'network_error_code' | 'environment_error_code' | 'process_exit_code' | 'http_status' | 'validation_code' | 'classification_unknown';
  value?: string | number;
};
export type ToolRuntimeFailure = {
  category: ToolFailureCategory;
  code: string;
  message: string;
  retryable: boolean;
  recovery: ToolFailureRecovery;
  evidence: ToolFailureEvidence[];
  callId?: string;
  toolName?: string;
  readOnly?: boolean;
  projectFailureKind?: AgentProjectFailureKind;
  projectDependencyRuntime?: AgentProjectDependencyRuntime;
  projectMissingCommand?: string;
  projectRepairTargets?: AgentProjectRepairTarget[];
};
export type ToolRuntimeExecution = { results: ToolLoopMessage[]; deferred?: true; stalled?: true; failure?: ToolRuntimeFailure };
export type ToolRuntimeBatchExecution = {
  results: ToolLoopMessage[];
  deferredCalls: ToolRuntimeCall[];
  stalled: boolean;
  failures: ToolRuntimeFailure[];
};
export type ToolRuntimeAuthorization = 'allow' | 'defer' | { deny: string; args?: Record<string, unknown> } | { allow: true; args?: Record<string, unknown> };
export type ToolRuntimeDependencies = {
  context: ToolGatingContext;
  extraTools?: readonly ToolDefinition[];
  resolvePolicy?: ToolPolicyResolver;
  parseArguments?: (raw?: string) => unknown;
  authorize?: (input: { call: ToolRuntimeCall; policy: ToolPolicyDecision; args: Record<string, unknown> }) => Promise<ToolRuntimeAuthorization> | ToolRuntimeAuthorization;
  onPolicyDenied?: (input: { call: ToolRuntimeCall; policy: ToolPolicyDecision }) => void | Promise<void>;
  execute: (input: { call: ToolRuntimeCall; policy: ToolPolicyDecision; args: Record<string, unknown>; executionContext?: unknown }) => Promise<ToolRuntimeExecution>;
  beforeCall?: (input: { call: ToolRuntimeCall; executionContext: { stepCalls: readonly ToolRuntimeCall[]; callIndex: number } }) => void | Promise<void>;
  onExecuted?: (input: { call: ToolRuntimeCall; result: ToolRuntimeExecution; policy: ToolPolicyDecision; executionContext: { stepCalls: readonly ToolRuntimeCall[]; callIndex: number } }) => void | Promise<void>;
  observer?: RuntimeObserver;
};

const NETWORK_ERROR_CODES = [
  'ECONNABORTED', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH',
  'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'MCP_TIMEOUT',
];
const ENVIRONMENT_ERROR_CODES = new Set([
  ...NETWORK_ERROR_CODES,
  'PROCESS_NOT_FOUND', 'PROCESS_ACCESS_DENIED', 'PROCESS_START_FAILED', 'COMMAND_TIMEOUT',
  'ASSET_DIRECTORY_NOT_FOUND', 'ASSET_DIRECTORY_READ_FAILED',
]);
/** Only the adapter's own transport code can justify retrying a read. Ignore upstream prose. */
export function transientToolReadFailure(callId: string | undefined, results: readonly ToolLoopMessage[]) {
  const [message] = results;
  if (!callId || results.length !== 1 || message?.role !== 'tool' || message.tool_call_id !== callId) return false;
  try {
    const envelope: unknown = JSON.parse(String(message.content));
    if (!isRecord(envelope) || envelope.ok !== false || typeof envelope.transportErrorCode !== 'string') return false;
    return NETWORK_ERROR_CODES.includes(envelope.transportErrorCode) || /^MCP_HTTP_(?:408|502|503|504)$/u.test(envelope.transportErrorCode);
  } catch { return false; }
}
const ARGUMENT_ERROR_CODES = new Set(['INVALID_ARGUMENT', 'INVALID_TOOL_ARGUMENTS', 'VALIDATION_ERROR', 'SCHEMA_VALIDATION_FAILED']);
const PROJECT_COMMAND_POLICY_CODES = new Set(['PROJECT_PATH_REJECTED', 'PROJECT_PATH_CHANGED']);
const PROJECT_COMMAND_CAPABILITY_CODES = new Set(['CAPABILITY_MISSING', 'PROJECT_MANIFEST_INVALID', 'PROJECT_SCRIPT_NOT_FOUND', 'PROJECT_PACKAGE_MANAGER_NOT_FOUND']);
const ASSET_DIRECTORY_POLICY_CODES = new Set(['ASSET_DIRECTORY_REJECTED']);
const ASSET_DIRECTORY_ARGUMENT_CODES = new Set(['ASSET_DIRECTORY_AMBIGUOUS']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function observedFailure(value: unknown): { message: string; code?: string; status?: number; errorName?: string } {
  const record = isRecord(value) ? value : {};
  const nestedResponse = isRecord(record.response) ? record.response : undefined;
  const rawCode = record.code ?? record.errorCode ?? record.transportErrorCode;
  const code = typeof rawCode === 'string' ? rawCode.toUpperCase() : undefined;
  const statusValue = record.status ?? record.statusCode ?? nestedResponse?.status;
  const status = typeof statusValue === 'number' && Number.isInteger(statusValue) ? statusValue : undefined;
  const message = value instanceof Error
    ? value.message
    : typeof record.message === 'string'
      ? record.message
      : typeof record.error === 'string'
        ? record.error
        : typeof value === 'string' ? value : '';
  return {
    message,
    ...(code ? { code } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(value instanceof Error ? { errorName: value.name } : typeof record.name === 'string' ? { errorName: record.name } : {}),
  };
}

function hasEnvironmentTransportEvidence(failure: ToolRuntimeFailure): boolean {
  const hasTransportSignal = failure.evidence.some((item) =>
    (item.signal === 'network_error_code' || item.signal === 'environment_error_code')
      && typeof item.value === 'string'
      && ENVIRONMENT_ERROR_CODES.has(item.value));
  const hasPolicyPass = failure.evidence.some((item) => item.kind === 'policy' && item.signal === 'policy_decision' && item.value === 'allowed');
  const hasObjectArguments = failure.evidence.some((item) => item.kind === 'arguments' && item.signal === 'json_parse' && item.value === 'valid_object');
  const authorizationNotDenied = failure.evidence.some((item) => item.kind === 'policy' && item.signal === 'authorization_decision' && item.value === 'not_denied');
  return hasTransportSignal && hasPolicyPass && hasObjectArguments && authorizationNotDenied;
}

export class ToolRuntime {
  constructor(private readonly dependencies: ToolRuntimeDependencies) {}
  resolve(call: ToolRuntimeCall) { return (this.dependencies.resolvePolicy || resolveExtraToolPolicy)(call.function.name, this.dependencies.context, this.dependencies.extraTools || []); }

  private failureMessage(call: ToolRuntimeCall, failure: ToolRuntimeFailure): ToolLoopMessage {
    return {
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify({ ok: false, error: failure.message, failure }),
    };
  }

  private attachFailure(call: ToolRuntimeCall, policy: ToolPolicyDecision, result: ToolRuntimeExecution, failure: ToolRuntimeFailure): ToolRuntimeExecution {
    const identifiedFailure: ToolRuntimeFailure = {
      ...failure,
      callId: call.id,
      toolName: call.function.name,
      readOnly: policy.allowed && policy.tool?.risk === 'read',
    };
    if (!result.results.length) return { ...result, results: [this.failureMessage(call, identifiedFailure)], failure: identifiedFailure };
    const results = result.results.map((message, index) => {
      if (index !== 0) return message;
      try {
        const parsed = JSON.parse(String(message.content || ''));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { ...message, content: JSON.stringify({ ...parsed, failure: identifiedFailure }) };
        }
      } catch {
        // Preserve non-JSON tool output and add the structured evidence as a
        // separate tool result so the model still receives machine-readable data.
        return message;
      }
      return message;
    });
    const hasStructuredFailure = results.some((message) => {
      try { return Boolean(JSON.parse(String(message.content || '')).failure); } catch { return false; }
    });
    return { ...result, results: hasStructuredFailure ? results : [...results, this.failureMessage(call, identifiedFailure)], failure: identifiedFailure };
  }

  private policyFailure(call: ToolRuntimeCall, policy: ToolPolicyDecision): ToolRuntimeFailure {
    const missing = !policy.tool;
    return {
      category: missing ? 'capability_missing' : 'policy_blocked',
      code: missing ? 'TOOL_NOT_AVAILABLE' : 'TOOL_POLICY_BLOCKED',
      message: policy.reason || (missing ? `未知工具 ${call.function.name}` : `工具 ${call.function.name} 当前被策略阻止`),
      retryable: false,
      recovery: missing ? 'provide_tool' : 'request_authorization',
      evidence: [{ kind: 'policy', detail: policy.reason || (missing ? '未找到工具定义' : '工具策略未允许本次调用'), signal: 'policy_decision', value: missing ? 'capability_missing' : 'blocked' }],
    };
  }

  private authorizationFailure(call: ToolRuntimeCall, message: string): ToolRuntimeFailure {
    return {
      category: 'policy_blocked',
      code: 'TOOL_AUTHORIZATION_REQUIRED',
      message,
      retryable: false,
      recovery: 'request_authorization',
      evidence: [{ kind: 'policy', detail: message, signal: 'policy_decision', value: 'authorization_denied' }],
    };
  }

  private argumentFailure(call: ToolRuntimeCall, detail: string): ToolRuntimeFailure {
    return {
      category: 'model_misuse',
      code: 'INVALID_TOOL_ARGUMENTS',
      message: `工具 ${call.function.name} 的参数无效：${detail}`,
      retryable: false,
      recovery: 'repair_arguments',
      evidence: [{ kind: 'arguments', detail, signal: 'json_parse', value: 'invalid' }],
    };
  }

  private executionFailure(
    call: ToolRuntimeCall,
    policy: ToolPolicyDecision,
    error: unknown,
    kind: 'execution' | 'result' = 'execution',
    boundaryEvidence: ToolFailureEvidence[] = [],
  ): ToolRuntimeFailure {
    const observed = observedFailure(error);
    const message = observed.message || `工具 ${call.function.name} 执行失败`;
    const identity = `tool=${call.function.name}; source=${policy.source || 'unknown'}; risk=${policy.tool?.risk || 'unknown'}`;
    const retryable = policy.tool?.risk === 'read';
    if (observed.code && ENVIRONMENT_ERROR_CODES.has(observed.code)) {
      const signal = observed.code.startsWith('ASSET_DIRECTORY_') || observed.code.startsWith('PROCESS_') || observed.code === 'COMMAND_TIMEOUT'
        ? 'environment_error_code'
        : 'network_error_code';
      if (!hasEnvironmentTransportEvidence({ category: 'environment', code: 'evidence-check', message, retryable, recovery: retryable ? 'inspect_and_retry' : 'stop', evidence: [
        ...boundaryEvidence,
        { kind, detail: identity, signal, value: observed.code },
      ] })) {
        return this.unclassifiedFailure(call, policy, message, kind, observed, boundaryEvidence);
      }
      return {
        category: 'environment',
        code: observed.code.startsWith('ASSET_DIRECTORY_')
          ? observed.code
          : kind === 'result' ? 'TOOL_TRANSPORT_FAILURE' : 'TOOL_EXECUTION_FAILED',
        message,
        retryable,
        recovery: retryable ? 'inspect_and_retry' : 'stop',
        evidence: [...boundaryEvidence, {
          kind,
          detail: `${identity}; ${signal === 'network_error_code' ? 'transport' : 'environment'} error code=${observed.code}`,
          signal,
          value: observed.code,
        }],
      };
    }
    if (observed.code && ARGUMENT_ERROR_CODES.has(observed.code)) {
      return {
        category: 'model_misuse',
        code: observed.code,
        message,
        retryable: false,
        recovery: 'repair_arguments',
        evidence: [{ kind: 'arguments', detail: `${identity}; adapter reported argument validation code=${observed.code}`, signal: 'validation_code', value: observed.code }],
      };
    }
    return this.unclassifiedFailure(call, policy, message, kind, observed, boundaryEvidence);
  }

  private unclassifiedFailure(
    call: ToolRuntimeCall,
    policy: ToolPolicyDecision,
    message: string,
    kind: 'execution' | 'result',
    observed: ReturnType<typeof observedFailure>,
    boundaryEvidence: ToolFailureEvidence[],
  ): ToolRuntimeFailure {
    const identity = `tool=${call.function.name}; source=${policy.source || 'unknown'}; risk=${policy.tool?.risk || 'unknown'}`;
    return {
      category: 'unclassified',
      code: 'TOOL_FAILURE_UNCLASSIFIED',
      message,
      retryable: false,
      recovery: 'stop',
      evidence: [...boundaryEvidence, {
        kind,
        detail: `${identity}; error=${message}; name=${observed.errorName || 'unknown'}; code=${observed.code || 'absent'}; status=${observed.status ?? 'absent'}; classification=unclassified`,
        signal: 'classification_unknown',
        value: observed.code || observed.status || 'no_environment_or_validation_signal',
      }],
    };
  }

  private failureFromResult(call: ToolRuntimeCall, policy: ToolPolicyDecision, result: ToolRuntimeExecution, boundaryEvidence: ToolFailureEvidence[]) {
    if (result.failure) {
      if (result.failure.category === 'environment') {
        const environmentSignal = result.failure.evidence.find((item) =>
          (item.signal === 'network_error_code' || item.signal === 'environment_error_code')
            && typeof item.value === 'string'
            && ENVIRONMENT_ERROR_CODES.has(item.value));
        const observed = environmentSignal
          ? { message: result.failure.message, code: String(environmentSignal.value) }
          : { message: result.failure.message };
        const classified = this.executionFailure(call, policy, observed, 'result', boundaryEvidence);
        return classified.category === 'environment' ? classified : this.unclassifiedFailure(
          call,
          policy,
          result.failure.message,
          'result',
          observedFailure({ message: result.failure.message, code: result.failure.code }),
          boundaryEvidence,
        );
      }
      return result.failure;
    }
    for (const message of result.results) {
      try {
        const parsed = JSON.parse(String(message.content || ''));
        if (isRecord(parsed) && parsed.ok === false) {
          const code = typeof parsed.errorCode === 'string' ? parsed.errorCode : '';
          const messageText = typeof parsed.error === 'string' ? parsed.error : '工具 ' + call.function.name + ' 执行失败';
          if (code === 'INVALID_TOOL_ARGUMENTS') {
            return { category: 'model_misuse', code, message: messageText, retryable: false, recovery: 'repair_arguments', evidence: [...boundaryEvidence, { kind: 'arguments', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (PROJECT_COMMAND_POLICY_CODES.has(code)) {
            return { category: 'policy_blocked', code, message: messageText, retryable: false, recovery: 'request_authorization', evidence: [...boundaryEvidence, { kind: 'result', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (ASSET_DIRECTORY_POLICY_CODES.has(code)) {
            return { category: 'policy_blocked', code, message: messageText, retryable: false, recovery: 'request_authorization', evidence: [...boundaryEvidence, { kind: 'result', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (code === 'PROJECT_PATH_AMBIGUOUS') {
            return { category: 'model_misuse', code, message: messageText, retryable: false, recovery: 'repair_arguments', evidence: [...boundaryEvidence, { kind: 'arguments', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (ASSET_DIRECTORY_ARGUMENT_CODES.has(code)) {
            return { category: 'model_misuse', code, message: messageText, retryable: false, recovery: 'repair_arguments', evidence: [...boundaryEvidence, { kind: 'arguments', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (PROJECT_COMMAND_CAPABILITY_CODES.has(code)) {
            return { category: 'capability_missing', code, message: messageText, retryable: false, recovery: 'provide_tool', evidence: [...boundaryEvidence, { kind: 'result', detail: messageText, signal: 'validation_code', value: code }] } as ToolRuntimeFailure;
          }
          if (code === AGENT_PROJECT_TERMINAL_EXIT_NONZERO) {
            const exitCode = typeof parsed.exitCode === 'number' && Number.isInteger(parsed.exitCode) ? parsed.exitCode : null;
            if (call.function.name === 'project_terminal' && exitCode !== null && exitCode !== 0) {
              const projectFailureKind = typeof parsed.failureKind === 'string'
                && ['missing_dependency', 'missing_executable', 'syntax_error', 'type_error', 'test_failure', 'permission_failure', 'environment_failure', 'unknown'].includes(parsed.failureKind)
                ? parsed.failureKind as AgentProjectFailureKind : undefined;
              const projectDependencyRuntime = typeof parsed.dependencyRuntime === 'string'
                && ['node', 'python', 'go', 'cargo', 'dotnet', 'unknown'].includes(parsed.dependencyRuntime)
                ? parsed.dependencyRuntime as AgentProjectDependencyRuntime : undefined;
              const projectMissingCommand = typeof parsed.missingCommand === 'string'
                && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u.test(parsed.missingCommand)
                ? parsed.missingCommand : undefined;
              const projectRepairTargets = Array.isArray(parsed.repairTargets)
                ? parsed.repairTargets.flatMap((item: unknown) => {
                  if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
                  const target = item as Record<string, unknown>;
                  return typeof target.path === 'string' && target.path.length <= 240
                    && Number.isInteger(target.line) && Number.isInteger(target.column)
                    ? [{ path: target.path, line: target.line as number, column: target.column as number }]
                    : [];
                }).slice(0, 4)
                : undefined;
              return {
                category: 'command', code, message: messageText, retryable: false, recovery: 'stop',
                ...(projectFailureKind ? { projectFailureKind } : {}),
                ...(projectDependencyRuntime ? { projectDependencyRuntime } : {}),
                ...(projectMissingCommand ? { projectMissingCommand } : {}),
                ...(projectRepairTargets?.length ? { projectRepairTargets } : {}),
                evidence: [...boundaryEvidence, { kind: 'result', detail: 'project_terminal returned a confirmed process exit code', signal: 'process_exit_code', value: exitCode }],
              } as ToolRuntimeFailure;
            }
            return { category: 'unclassified', code, message: messageText, retryable: false, recovery: 'stop', evidence: [...boundaryEvidence, { kind: 'result', detail: 'terminal failure lacked a confirmed nonzero exit code', signal: 'classification_unknown', value: code }] } as ToolRuntimeFailure;
          }
          if (code === 'PROJECT_COMMAND_EXITED_NONZERO') {
            return { category: 'unclassified', code, message: messageText, retryable: false, recovery: 'stop', evidence: [...boundaryEvidence, { kind: 'result', detail: messageText, signal: 'classification_unknown', value: code }] } as ToolRuntimeFailure;
          }
          return this.executionFailure(call, policy, parsed, 'result', boundaryEvidence);
        }
      } catch {
        // A non-JSON tool response is a completed response, not evidence of a
        // failure by itself.
      }
    }
    return undefined;
  }

  async execute(call: ToolRuntimeCall, executionContext?: unknown, resolvedPolicy?: ToolPolicyDecision): Promise<ToolRuntimeExecution> {
    const startedAt = Date.now();
    const operationId = String(call.id || `tool-${startedAt}`);
    void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'started', at: startedAt, identity: call.function.name });
    const policy = resolvedPolicy || this.resolve(call);
    if (!policy.allowed) {
      await this.dependencies.onPolicyDenied?.({ call, policy });
      const failure = this.policyFailure(call, policy);
      const result: ToolRuntimeExecution = { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: failure.message }) }] };
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'denied', identity: call.function.name, errorClass: 'PolicyDenied' });
      return this.attachFailure(call, policy, result, failure);
    }
    const rawArguments = String(call.function.arguments ?? '').trim();
    let raw: unknown;
    if (rawArguments) {
      try { raw = JSON.parse(rawArguments); }
      catch {
        const failure = this.argumentFailure(call, '参数不是有效 JSON');
        return this.attachFailure(call, policy, { results: [] }, failure);
      }
    } else {
      raw = (this.dependencies.parseArguments || parseToolArguments)(call.function.arguments);
    }
    if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) {
      const failure = this.argumentFailure(call, '参数必须是 JSON 对象');
      return this.attachFailure(call, policy, { results: [] }, failure);
    }
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const authorization = await this.dependencies.authorize?.({ call, policy, args });
    if (authorization === 'defer') {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'deferred', identity: call.function.name });
      return { results: [], deferred: true };
    }
    if (authorization && typeof authorization === 'object' && 'deny' in authorization) {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'denied', identity: call.function.name, errorClass: 'AuthorizationDenied' });
      return this.attachFailure(call, policy, { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: authorization.deny }) }] }, this.authorizationFailure(call, authorization.deny));
    }
    const authorizedArgs = authorization && typeof authorization === 'object' && 'args' in authorization && authorization.args ? authorization.args : args;
    const boundaryEvidence: ToolFailureEvidence[] = [
      { kind: 'policy', detail: '策略允许本次工具调用。', signal: 'policy_decision', value: 'allowed' },
      { kind: 'arguments', detail: '工具参数已解析为 JSON 对象。', signal: 'json_parse', value: 'valid_object' },
      { kind: 'policy', detail: authorization === undefined ? '未配置单独授权步骤，未发生授权拒绝。' : '授权步骤未拒绝本次调用。', signal: 'authorization_decision', value: 'not_denied' },
    ];
    try {
      const result = await this.dependencies.execute({ call, policy, args: authorizedArgs, executionContext });
      const failure = this.failureFromResult(call, policy, result, boundaryEvidence);
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: result.stalled || failure ? 'failed' : 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: result.stalled ? 'stalled' : failure ? 'failed' : 'completed', identity: call.function.name, ...(result.stalled ? { errorClass: 'Stalled' } : {}), ...(failure ? { errorClass: failure.code } : {}) });
      return failure ? this.attachFailure(call, policy, result, failure) : result;
    } catch (error) {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: call.function.name, errorClass: error instanceof Error ? error.name : 'UnknownError' });
      const failure = this.executionFailure(call, policy, error, 'execution', boundaryEvidence);
      return this.attachFailure(call, policy, { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: failure.message }) }] }, failure);
    }
  }
  async executeCalls(calls: readonly ToolRuntimeCall[]): Promise<ToolRuntimeBatchExecution> {
    const results: ToolLoopMessage[] = [];
    const failures: ToolRuntimeFailure[] = [];
    for (let callIndex = 0; callIndex < calls.length; callIndex += 1) {
      const call = calls[callIndex];
      const executionContext = { stepCalls: calls, callIndex };
      await this.dependencies.beforeCall?.({ call, executionContext });
      const policy = this.resolve(call);
      const result = await this.execute(call, executionContext, policy);
      await this.dependencies.onExecuted?.({ call, result, policy, executionContext });
      results.push(...result.results);
      if (result.failure) failures.push(result.failure);
      if (result.deferred) return { results, deferredCalls: calls.slice(callIndex) as ToolRuntimeCall[], stalled: false, failures };
      if (result.stalled) return { results, deferredCalls: [], stalled: true, failures };
    }
    return { results, deferredCalls: [], stalled: false, failures };
  }
  runLoop(options: RunToolLoopOptions) { return runToolLoop(options); }
}

export type { RunToolLoopOptions, ToolLoopTraceStep } from './tool-loop';
