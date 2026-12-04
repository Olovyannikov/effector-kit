import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { filesLoaded } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

await allSettled(filesLoaded, {
  scope,
  params: [
    { id: 'report', name: 'annual-report.pdf', size: 4_200_000 },
    { id: 'photos', name: 'photos.zip', size: 9_600_000 },
    { id: 'notes', name: 'meeting-notes.docx', size: 1_300_000 },
    { id: 'video', name: 'demo.mp4', size: 14_800_000 },
  ],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
