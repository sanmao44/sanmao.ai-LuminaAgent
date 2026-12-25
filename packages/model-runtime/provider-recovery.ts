import { SAFE_TRANSIENT_MODEL_REJECTION, type ModelProviderFailure, type SafeTransientModelFailureSignal } from '../contracts/model';

/** A task ID or ambiguous acceptance always outranks a transport/status hint. */
export function submissionUnconfirmed(error: unknown) {
  const failure = error as ModelProviderFailure | null;
  return Boolean(failure?.providerAcceptedTask || failure?.providerPossiblyAccepted || failure?.providerTaskId);
}

/**
 * True only when the provider explicitly rejected a transient chat request,
 * or returned a retryable HTTP status without ambiguous task acceptance.
 * Callers may safely resubmit inference; tool effects must still be resumed
 * from their own durable checkpoint.
 */
const MAX_AUTOMATIC_PROVIDER_RETRY_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

function isProviderQuotaFailure(error: unknown) {
  const failure = error as (ModelProviderFailure & { providerErrorCode?: string; code?: string }) | null;
  const status = Number(failure?.providerStatus ?? failure?.status);
  if (status === 402) return true;
  const code = String(failure?.providerErrorCode || failure?.code || '').toLowerCase();
  if (/(?:insufficient[_-]quota|quota[_-]exceeded|billing|insufficient[_-]balance|credit[_-]exhausted)/u.test(code)) return true;
  return /(?:账户|账号|余额|额度).{0,16}(?:不足|耗尽|用完|欠费)|(?:insufficient|exhausted|not enough).{0,24}(?:quota|credit|balance)|(?:quota|credit|balance).{0,24}(?:insufficient|exhausted|used up|exceeded)/iu.test(String(failure?.message || ''));
}

/** A bounded Retry-After hint; longer waits are treated as non-retryable quota state. */
export function safeProviderRetryAfterMs(error: unknown) {
  const failure = error as (ModelProviderFailure & { providerErrorCode?: string; code?: string }) | null;
  if (isProviderQuotaFailure(error)) return undefined;
  const status = Number(failure?.providerStatus ?? failure?.status);
  const retryAfter = failure?.providerRetryAfterMs;
  if (status !== 429 || typeof retryAfter !== 'number' || !Number.isFinite(retryAfter) || retryAfter < 0
    || retryAfter > MAX_AUTOMATIC_PROVIDER_RETRY_AFTER_MS) return undefined;
  return retryAfter;
}

export function isSafeTransientModelFailure(error: unknown) {
  const failure = error as (ModelProviderFailure & { name?: string; providerErrorCode?: string; code?: string }) | null;
  const status = Number(failure?.providerStatus ?? failure?.status);
  if (submissionUnconfirmed(error) || failure?.name === 'AbortError' || status === 499
    || failure?.providerFailureKind === 'input' || isProviderQuotaFailure(error)) return false;
  if (failure?.providerFailureKind === 'http') {
    if (status === 429) {
      const retryAfter = failure.providerRetryAfterMs;
      return typeof retryAfter !== 'number' || !Number.isFinite(retryAfter) || safeProviderRetryAfterMs(error) !== undefined;
    }
    return [408, 425].includes(status)
      || (Number.isFinite(status) && status >= 500 && failure.providerPossiblyAccepted === false);
  }
  return ['timeout', 'transport'].includes(failure?.providerFailureKind || '')
    && failure?.providerPossiblyAccepted === false;
}

/** Preserve only the positive safety classification needed across JSON/SSE boundaries. */
export function safeTransientModelFailureSignal(error: unknown): SafeTransientModelFailureSignal | null {
  if (!isSafeTransientModelFailure(error)) return null;
  const retryAfterMs = safeProviderRetryAfterMs(error);
  return {
    errorCode: SAFE_TRANSIENT_MODEL_REJECTION,
    retryable: true,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

/** Rebuild a private failure object from the bounded first-party recovery signal. */
export function restoreSafeTransientModelFailure(value: unknown): Error | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const signal = value as Partial<SafeTransientModelFailureSignal>;
  if (signal.errorCode !== SAFE_TRANSIENT_MODEL_REJECTION || signal.retryable !== true) return null;
  const retryAfterMs = signal.retryAfterMs;
  if (retryAfterMs !== undefined && (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs)
    || retryAfterMs < 0 || retryAfterMs > MAX_AUTOMATIC_PROVIDER_RETRY_AFTER_MS)) return null;
  const failure = Object.assign(new Error('A confirmed transient provider rejection can be retried safely.'), {
    providerFailureKind: retryAfterMs === undefined ? 'transport' : 'http',
    providerPossiblyAccepted: false,
    ...(retryAfterMs === undefined ? {} : { providerStatus: 429, providerRetryAfterMs: retryAfterMs }),
  });
  return isSafeTransientModelFailure(failure) ? failure : null;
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
