import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { Files } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

await allSettled(Files.create, {
  scope,
  params: [
    { id: 'report', data: { name: 'annual-report.pdf', size: 4_200_000 } },
    { id: 'photos', data: { name: 'photos.zip', size: 9_600_000 } },
    { id: 'notes', data: { name: 'meeting-notes.docx', size: 1_300_000 } },
    { id: 'video', data: { name: 'demo.mp4', size: 14_800_000 } },
  ],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
