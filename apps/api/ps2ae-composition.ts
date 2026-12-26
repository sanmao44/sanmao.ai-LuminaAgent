import { ps2AeDesktop } from '@/lib/ps2ae/desktop';
import { toolApprovalPolicy } from '@/lib/agent/approval';
import { createAgentRuntimeObserver } from './agent-composition';
import { createPs2AeApplication } from './ps2ae-application';

export const ps2AeApplication = createPs2AeApplication(ps2AeDesktop, (id) => toolApprovalPolicy(id) === 'block', createAgentRuntimeObserver);
