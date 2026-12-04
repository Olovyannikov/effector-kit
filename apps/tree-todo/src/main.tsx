import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { seedValues } from './model';
import { App } from './view/App';

// The application starts with a small tree, so the page is not empty.
const scope = fork({ values: seedValues });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
