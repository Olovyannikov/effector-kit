import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { appStarted } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// A few todos to start with, so the page is not empty.
await allSettled(appStarted, {
  scope,
  params: {
    todos: [
      { id: 'seed-1', data: { title: 'Read the guide', completed: true } },
      { id: 'seed-2', data: { title: 'Describe a model' } },
      { id: 'seed-3', data: { title: 'Add a subtask below' } },
    ],
    subtasks: [
      {
        id: 'seed-2-1',
        data: { todoId: 'seed-2', title: 'Defaults', completed: true },
      },
      { id: 'seed-2-2', data: { todoId: 'seed-2', title: 'Reducers' } },
    ],
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
