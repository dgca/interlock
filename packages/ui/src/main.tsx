import { DesignSystemProvider } from './design-system';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@xyflow/react/dist/style.css';
import './styles.css';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { routes } from './routes';
import { resolveUiFeatures, UiFeaturesContext } from './lib/uiFeatures';
import { removeLegacyManualClaims } from './features/runs/manualClaims';
import { QueryProvider } from './lib/query';
import { AuthGate } from './features/auth/AuthGate';

removeLegacyManualClaims();

const features = resolveUiFeatures(
  window.__INTERLOCK_CONFIG__,
  window.location.search,
);

const router = createBrowserRouter(routes);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryProvider>
      <DesignSystemProvider>
        <UiFeaturesContext.Provider value={features}>
          <AuthGate>
            <RouterProvider router={router} />
          </AuthGate>
        </UiFeaturesContext.Provider>
      </DesignSystemProvider>
    </QueryProvider>
  </StrictMode>,
);
