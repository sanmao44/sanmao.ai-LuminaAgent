import type { AgentGeneratedFile } from '@/packages/contracts/agent';
import { canvasAgentDockDeliveryUrl } from '@/lib/canvas/agent-dock-files';

type CanvasAgentDockFileDownloadProps = {
  file: AgentGeneratedFile;
  onDownload: (file: AgentGeneratedFile) => void;
};

/** Deliver managed files with a one-click browser link and retain the controlled fallback for legacy files. */
export default function CanvasAgentDockFileDownload({ file, onDownload }: CanvasAgentDockFileDownloadProps) {
  const deliveryUrl = canvasAgentDockDeliveryUrl(file);
  if (deliveryUrl) {
    return <a href={deliveryUrl} download={file.name} title={`下载 ${file.name}`}>
      <span aria-hidden="true">↓</span>下载 {file.name}
    </a>;
  }
  return <button type="button" onClick={() => onDownload(file)}>下载</button>;
}
