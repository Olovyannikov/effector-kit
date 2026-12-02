import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { todoModel } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// A few todos to start with, so the page is not empty.
await allSettled(todoModel.create, {
  scope,
  params: [
    { id: 'seed-1', data: { title: 'Read the guide', completed: true } },
    { id: 'seed-2', data: { title: 'Describe a model', completed: false } },
    { id: 'seed-3', data: { title: 'Add a subtask below', completed: false } },
  ],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
