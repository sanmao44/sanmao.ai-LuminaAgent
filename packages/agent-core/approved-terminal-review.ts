import type { AgentTerminalReview, AgentVerificationGap } from '../contracts/agent-plan';
import { createDeliveryVerification } from './delivery-verification';
import { commandCheck, directProjectChecks, inspection, nextProjectCheck, testReportContradictsSuccess } from './project-verification';

type Receipt = AgentTerminalReview['receipts'][number];
const signature = (command: string) => command.trim().replace(/\s+/gu, ' ').toLowerCase();

/** Rebuild the same goal from server receipts. No transcript, user-provided status or display summary is evidence. */
export function reviewApprovedTerminal(previous: AgentTerminalReview, current: Receipt) {
  const review: AgentTerminalReview = { ...previous, receipts: [...previous.receipts, current], remainingCalls: previous.remainingCalls - 1 };
  const verification = createDeliveryVerification({ plan: review.plan, projectWork: true, terminalName: 'project_terminal', tools: [] },
    () => { throw new Error('Terminal verification has no file targets'); });
  const failed = new Map<string, number>();
  const lastAttempt = new Map<string, number>();
  let lastChange = -1;
  for (const [index, receipt] of review.receipts.entries()) {
    const { command, exitCode } = receipt;
    lastAttempt.set(signature(command), index);
    if (receipt.inspection || inspection(command)) continue;
    const observation = { tests: receipt.tests };
    verification.observe('project_terminal', JSON.stringify({ command }), JSON.stringify({ ok: exitCode === 0, exitCode, observation }));
    if (commandCheck(command)) {
      if (exitCode !== 0) failed.set(command, index);
      else if (!testReportContradictsSuccess(observation)) failed.delete(command);
    } else if (exitCode === 0) lastChange = index;
  }
  const gap: AgentVerificationGap | undefined = verification.gap(failed.size > 0);
  const retest = [...failed].find(([, index]) => index < lastChange)?.[0];
  const commands = review.directChecks && directProjectChecks(review.plan.objective);
  const next = gap === 'project_check' && commands ? nextProjectCheck(commands, review.receipts) : undefined;
  return {
    review, gap, retest, next,
    instruction: gap && verification.prompt(gap) || undefined,
    permits(callId: string, command: string) {
      if (!callId.trim() || review.receipts.some(item => item.callId === callId)) return false;
      const last = lastAttempt.get(signature(command));
      // Never replay a mutation. Recheck only after an intervening successful change.
      return last === undefined || (lastChange > last && Boolean(commandCheck(command)) && review.receipts[last].command === command);
    },
  };
}
