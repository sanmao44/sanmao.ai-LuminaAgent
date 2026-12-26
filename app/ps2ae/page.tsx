import Ps2AeWorkbench from '@/components/ps2ae/Ps2AeWorkbench';
import { PS2AE } from '@/packages/contracts/ps2ae';

export const metadata = { title: `${PS2AE.name} · SANMAO.AI` };

export default function Ps2AePage() {
  return <Ps2AeWorkbench />;
}
