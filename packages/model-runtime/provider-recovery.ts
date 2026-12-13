import type { ModelProviderFailure } from '../contracts/model';

/** A task ID or ambiguous acceptance always outranks a transport/status hint. */
export function submissionUnconfirmed(error: unknown) {
  const failure = error as ModelProviderFailure | null;
  return Boolean(failure?.providerAcceptedTask || failure?.providerPossiblyAccepted || failure?.providerTaskId);
}

/** Shared by automatic, pinned and capability-specific chat model calls. */
export function providerRecovery(error: unknown, tools: boolean) {
  const failure = error as (ModelProviderFailure & { name?: string }) | null;
  const status = Number(failure?.providerStatus ?? failure?.status);
  if (submissionUnconfirmed(error) || failure?.name === 'AbortError' || status === 499) return 'stop';
  if (failure?.providerFailureKind === 'timeout' || failure?.name === 'TimeoutError') {
    return failure.providerPossiblyAccepted === false ? 'reconnect' : 'stop';
  }
  if (failure?.providerFailureKind === 'transport' && failure.providerPossiblyAccepted === false) return 'reconnect';
  if (failure?.providerFailureKind === 'http') {
    if (status === 429) return 'rate';
    if (status === 404 || status === 410) return 'alternate';
    if ([401, 403, 408].includes(status) || status >= 500) return 'stop';
  }
  // Tool-bearing calls need positive evidence of rejection before changing providers.
  return tools ? 'stop' : 'alternate';
}

export function waitForProvider(delayMs: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delayMs);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
