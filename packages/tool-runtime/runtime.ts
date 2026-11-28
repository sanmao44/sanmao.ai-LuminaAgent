import { parseToolArguments, resolveExtraToolPolicy, type ToolDefinition, type ToolGatingContext, type ToolPolicyDecision, type ToolPolicyResolver } from '../contracts/tool';
import { runToolLoop, type RunToolLoopOptions, type ToolLoopCall, type ToolLoopMessage, type ToolLoopTraceStep } from './tool-loop';
import type { RuntimeObserver } from '../contracts/observability';

export type ToolRuntimeCall = ToolLoopCall & { function: { name: string; arguments?: string } };
export type ToolRuntimeExecution = { results: ToolLoopMessage[]; deferred?: true; stalled?: true };
export type ToolRuntimeBatchExecution = {
  results: ToolLoopMessage[];
  deferredCalls: ToolRuntimeCall[];
  stalled: boolean;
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

export class ToolRuntime {
  constructor(private readonly dependencies: ToolRuntimeDependencies) {}
  resolve(call: ToolRuntimeCall) { return (this.dependencies.resolvePolicy || resolveExtraToolPolicy)(call.function.name, this.dependencies.context, this.dependencies.extraTools || []); }
  async execute(call: ToolRuntimeCall, executionContext?: unknown, resolvedPolicy?: ToolPolicyDecision): Promise<ToolRuntimeExecution> {
    const startedAt = Date.now();
    const operationId = String(call.id || `tool-${startedAt}`);
    void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'started', at: startedAt, identity: call.function.name });
    const policy = resolvedPolicy || this.resolve(call);
    if (!policy.allowed) {
      await this.dependencies.onPolicyDenied?.({ call, policy });
      const result: ToolRuntimeExecution = { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: policy.reason }) }] };
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'denied', identity: call.function.name, errorClass: 'PolicyDenied' });
      return result;
    }
    const raw = (this.dependencies.parseArguments || parseToolArguments)(call.function.arguments);
    const args = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    const authorization = await this.dependencies.authorize?.({ call, policy, args });
    if (authorization === 'defer') {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'deferred', identity: call.function.name });
      return { results: [], deferred: true };
    }
    if (authorization && typeof authorization === 'object' && 'deny' in authorization) {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'denied', identity: call.function.name, errorClass: 'AuthorizationDenied' });
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: authorization.deny }) }] };
    }
    const authorizedArgs = authorization && typeof authorization === 'object' && 'args' in authorization && authorization.args ? authorization.args : args;
    try {
      const result = await this.dependencies.execute({ call, policy, args: authorizedArgs, executionContext });
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: result.stalled ? 'failed' : 'completed', at: Date.now(), durationMs: Date.now() - startedAt, status: result.stalled ? 'stalled' : 'completed', identity: call.function.name, ...(result.stalled ? { errorClass: 'Stalled' } : {}) });
      return result;
    } catch (error) {
      void this.dependencies.observer?.emit({ operationId, kind: 'tool', phase: 'failed', at: Date.now(), durationMs: Date.now() - startedAt, status: 'failed', identity: call.function.name, errorClass: error instanceof Error ? error.name : 'UnknownError' });
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }) }] };
    }
  }
  async executeCalls(calls: readonly ToolRuntimeCall[]): Promise<ToolRuntimeBatchExecution> {
    const results: ToolLoopMessage[] = [];
    for (let callIndex = 0; callIndex < calls.length; callIndex += 1) {
      const call = calls[callIndex];
      const executionContext = { stepCalls: calls, callIndex };
      await this.dependencies.beforeCall?.({ call, executionContext });
      const policy = this.resolve(call);
      const result = await this.execute(call, executionContext, policy);
      await this.dependencies.onExecuted?.({ call, result, policy, executionContext });
      results.push(...result.results);
      if (result.deferred) return { results, deferredCalls: calls.slice(callIndex) as ToolRuntimeCall[], stalled: false };
      if (result.stalled) return { results, deferredCalls: [], stalled: true };
    }
    return { results, deferredCalls: [], stalled: false };
  }
  runLoop(options: RunToolLoopOptions) { return runToolLoop(options); }
}

export type { RunToolLoopOptions, ToolLoopTraceStep } from './tool-loop';
