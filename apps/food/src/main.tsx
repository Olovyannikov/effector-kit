import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { appStarted } from './model';
import { App } from './view/App';
import './index.css';

const scope = fork();

// The data comes from the backend when the application starts; the first
// frame already has it.
await allSettled(appStarted, { scope });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
