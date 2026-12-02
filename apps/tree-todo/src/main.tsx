import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { Todos } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// A small tree to start with, so the page is not empty.
await allSettled(Todos.create, {
  scope,
  params: [
    { id: 'seed-1', data: { title: 'Plan a trip' } },
    { id: 'seed-2', data: { parentId: 'seed-1', title: 'Tickets' } },
    {
      id: 'seed-3',
      data: { parentId: 'seed-2', title: 'Choose seats', completed: true },
    },
    { id: 'seed-4', data: { parentId: 'seed-1', title: 'Hotel' } },
    { id: 'seed-5', data: { title: 'Add a subtask to any todo' } },
  ],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
