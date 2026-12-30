import { createRoot } from 'react-dom/client';
import FigmaPsdWorkbench from './FigmaPsdWorkbench';
const container = document.getElementById('root');
if (!container) throw new Error('Missing portable workbench element.');
createRoot(container).render(<FigmaPsdWorkbench portable />);
