const ACTIVE_STATES = new Set(['pending', 'queued', 'running', 'waiting']);
const CANCELABLE_STATES = ACTIVE_STATES;
const RETRYABLE_STATES = new Set(['failed', 'cancelled']);
const TRANSITIONS = {
    pending: ['queued', 'running', 'failed', 'cancelled'],
    queued: ['running', 'waiting', 'failed', 'cancelled'],
    running: ['waiting', 'succeeded', 'failed', 'cancelled'],
    waiting: ['running', 'succeeded', 'failed', 'cancelled'],
    succeeded: [],
    failed: ['queued'],
    cancelled: ['queued'],
};
/**
 * Provider-neutral task lifecycle policy. Domain adapters supply the mapping
 * from their legacy status values to this stable state vocabulary.
 */
export class TaskRuntime {
    resolveStatus;
    constructor(resolveStatus) {
        this.resolveStatus = resolveStatus;
    }
    state(status) {
        return this.resolveStatus(status);
    }
    isActive(status) {
        return ACTIVE_STATES.has(this.state(status));
    }
    canCancel(status) {
        return CANCELABLE_STATES.has(this.state(status));
    }
    canRetry(status) {
        return RETRYABLE_STATES.has(this.state(status));
    }
    canTransition(from, to) {
        return TRANSITIONS[from].includes(to);
    }
}
