import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { appStarted } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// Two passengers to start with, so the page is not empty.
await allSettled(appStarted, {
  scope,
  params: { passengers: ['adult', 'child'] },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
