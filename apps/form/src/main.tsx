import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { order } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// One empty row to start with, so the list is visible at once.
await allSettled(order.reset, { scope, params: { lists: { items: [{}] } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
