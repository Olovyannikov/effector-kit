import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { initialTodos, outline } from './model';
import { App } from './view/App';

const scope = fork();

// The application starts with a small tree, so the page is not empty.
await allSettled(outline.set, { scope, params: initialTodos });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
