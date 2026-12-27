import { createRoot } from 'react-dom/client';
import { DesignSystemProvider } from './design-system';
import './styles.css';
import type { CliBridge } from '@interlock/core/desktop';
import { CommandLine } from './features/settings/CommandLine';

declare global {
  interface Window {
    interlockCli?: CliBridge;
  }
}
if (window.interlockCli) {
  createRoot(document.getElementById('root')!).render(
    <DesignSystemProvider>
      <CommandLine bridge={window.interlockCli} />
    </DesignSystemProvider>,
  );
}
