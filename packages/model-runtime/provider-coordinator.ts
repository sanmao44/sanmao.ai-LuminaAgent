import { invokeProviderWithFailover, withProviderResponseDeadline } from './invocation';
import type { ModelProviderAttemptEvent, ModelUsage } from '../contracts/model';
import type { RuntimeObserver } from '../contracts/observability';

export type ProviderRuntime = {
  model: { id: string; displayName: string };
  provider: { id: string; name: string };
};

/** Provider health is an application port; persistence and legacy model-health
 * storage stay outside the provider runtime. */
export type ProviderHealthPort<T extends ProviderRuntime> = {
  order: (candidates: readonly T[]) => readonly T[];
  onSuccess: (runtime: T, durationMs: number) => void;
  onFailure: (runtime: T, error: unknown, durationMs: number) => void;
};

export type ProviderCoordinatorOptions<T extends ProviderRuntime> = {
  requestedModelId: string;
  candidates: readonly T[];
  signal: AbortSignal;
  operationIdPrefix: string;
  observer?: RuntimeObserver;
  readUsage?: (value: unknown) => ModelUsage | undefined;
  onAttempt?: (event: ModelProviderAttemptEvent) => void | Promise<void>;
  nextAttempt: () => number;
  allowManualFailover?: boolean;
  forceFailoverOnError?: (error: unknown) => boolean;
  reportFallback?: (from: T, to: T) => void;
  reportRetry?: (kind: 'reconnect' | 'rate') => void;
  isCancelled?: (error: unknown) => boolean;
  timeoutMs: number;
  failoverTimeoutMs: number;
  /** Optional per-runtime deadline for providers with different latency profiles. */
  timeoutFor?: (runtime: T, mode: 'manual' | 'failover') => number;
  idleTimeoutMs: number | null;
  timeoutError: (phase: 'initial' | 'idle', timeoutMs: number) => Error;
  health?: ProviderHealthPort<T>;
};

/**
 * Authoritative provider candidate and attempt policy for an Agent request.
 * HTTP routes provide transport operations; this coordinator owns ordering,
 * bounded failover and attempt deadlines without knowing provider SDKs.
 */
export class ProviderCoordinator<T extends ProviderRuntime> {
  private readonly ordered: readonly T[];
  private index = 0;

  constructor(private readonly options: ProviderCoordinatorOptions<T>) {
    this.ordered = options.requestedModelId === 'auto'
      ? options.health?.order(options.candidates) || [...options.candidates]
      : [...options.candidates];
  }

  get current(): T { return this.ordered[this.index]!; }
  get automatic() { return this.options.requestedModelId === 'auto'; }
  get candidates() { return this.ordered; }
  get hasCandidate() { return Boolean(this.current); }
  useShortDeadline(payload: { tools?: readonly unknown[] } | undefined) {
    return this.automatic && this.ordered.length > 1 && !payload?.tools?.length;
  }
  advance() {
    if ((!this.automatic && !this.options.allowManualFailover) || this.index >= this.ordered.length - 1) return false;
    const previous = this.current;
    this.index += 1;
    const next = this.current;
    if (previous && next) this.options.reportFallback?.(previous, next);
    return true;
  }
  async invoke<TResponse>(
    payload: { tools?: readonly unknown[] },
    signal: AbortSignal,
    operation: (runtime: T, callSignal: AbortSignal) => Promise<TResponse>,
  ) {
    const shortDeadline = this.useShortDeadline(payload);
    return invokeProviderWithFailover({
      current: () => this.current,
      canFailover: (this.automatic || this.options.allowManualFailover === true) && this.ordered.length > 1,
      forceFailoverOnError: this.options.forceFailoverOnError,
      tools: Boolean(payload.tools?.length),
      advance: () => this.advance(),
      signal,
      operation: (runtime, callSignal) => withProviderResponseDeadline({
        signal,
        timeoutMs: this.options.timeoutFor?.(runtime, shortDeadline ? 'failover' : 'manual')
          || (shortDeadline ? this.options.failoverTimeoutMs : this.options.timeoutMs),
        idleTimeoutMs: this.options.idleTimeoutMs,
        operation: (deadlineSignal) => operation(runtime, deadlineSignal || callSignal),
        timeoutError: this.options.timeoutError,
      }),
      isCancelled: this.options.isCancelled,
      identity: (runtime) => runtime.provider.name,
      modelId: (runtime) => runtime.model.id,
      readUsage: this.options.readUsage,
      onAttempt: this.options.onAttempt,
      operationIdPrefix: this.options.operationIdPrefix,
      observer: this.options.observer,
      nextAttempt: this.options.nextAttempt,
      reportRetry: this.options.reportRetry,
      onSuccess: this.options.health?.onSuccess,
      onFailure: this.options.health?.onFailure,
    });
  }
  async invokeSpecific<TResponse>(runtime: T, signal: AbortSignal, operation: (runtime: T, callSignal: AbortSignal) => Promise<TResponse>) {
    return invokeProviderWithFailover({
      current: () => runtime,
      canFailover: false,
      advance: () => false,
      signal,
      operation: (_runtime, callSignal) => withProviderResponseDeadline({
        signal,
        timeoutMs: this.options.timeoutFor?.(runtime, 'manual') || this.options.timeoutMs,
        idleTimeoutMs: this.options.idleTimeoutMs,
        operation: (deadlineSignal) => operation(runtime, deadlineSignal || callSignal),
        timeoutError: this.options.timeoutError,
      }),
      isCancelled: this.options.isCancelled,
      identity: (selected) => selected.provider.name,
      modelId: (selected) => selected.model.id,
      readUsage: this.options.readUsage,
      onAttempt: this.options.onAttempt,
      operationIdPrefix: this.options.operationIdPrefix,
      observer: this.options.observer,
      nextAttempt: this.options.nextAttempt,
      reportRetry: this.options.reportRetry,
      onSuccess: this.options.health?.onSuccess,
      onFailure: this.options.health?.onFailure,
    });
  }
  /** Run a capability-specific candidate set through the authoritative provider policy. */
  async invokeCandidates<TResponse>(
    candidates: readonly T[],
    signal: AbortSignal,
    operation: (runtime: T, callSignal: AbortSignal) => Promise<TResponse>,
    timeoutMs = this.options.failoverTimeoutMs,
  ) {
    const primary = candidates[0];
    if (!primary) throw new Error('No provider candidate available');
    const ordered = [primary, ...(this.options.health?.order(candidates.slice(1)) || candidates.slice(1))];
    let index = 0;
    return invokeProviderWithFailover({
      current: () => ordered[index]!,
      canFailover: ordered.length > 1,
      advance: () => {
        if (index >= ordered.length - 1) return false;
        const previous = ordered[index]!;
        index += 1;
        const next = ordered[index]!;
        this.options.reportFallback?.(previous, next);
        return true;
      },
      signal,
      operation: (runtime, callSignal) => withProviderResponseDeadline({
        signal,
        timeoutMs,
        idleTimeoutMs: this.options.idleTimeoutMs,
        operation: (deadlineSignal) => operation(runtime, deadlineSignal || callSignal),
        timeoutError: this.options.timeoutError,
      }),
      isCancelled: this.options.isCancelled,
      identity: (runtime) => runtime.provider.name,
      modelId: (runtime) => runtime.model.id,
      readUsage: this.options.readUsage,
      onAttempt: this.options.onAttempt,
      operationIdPrefix: this.options.operationIdPrefix,
      observer: this.options.observer,
      nextAttempt: this.options.nextAttempt,
      reportRetry: this.options.reportRetry,
      onSuccess: this.options.health?.onSuccess,
      onFailure: this.options.health?.onFailure,
    });
  }
}

export function createProviderCoordinator<T extends ProviderRuntime>(options: ProviderCoordinatorOptions<T>) {
  return new ProviderCoordinator(options);
}

