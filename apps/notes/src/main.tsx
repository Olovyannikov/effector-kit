import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { Notes, noteSelected } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// A couple of saved notes to start with, so the page is not empty.
await allSettled(Notes.create, {
  scope,
  params: [
    {
      id: 'note-1',
      data: {
        title: 'Read me first',
        text: 'Press “New note” and start typing before it is saved.',
        saved: true,
      },
    },
    { id: 'note-2', data: { title: 'Groceries', text: 'Milk', saved: true } },
  ],
});
await allSettled(noteSelected, { scope, params: 'note-1' });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
