import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { noteSelected, notesLoaded } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

// A couple of saved notes to start with, so the page is not empty.
await allSettled(notesLoaded, {
  scope,
  params: [
    {
      id: 'note-1',
      title: 'Read me first',
      text: 'Press “New note” and start typing before it is saved.',
    },
    { id: 'note-2', title: 'Groceries', text: 'Milk' },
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
