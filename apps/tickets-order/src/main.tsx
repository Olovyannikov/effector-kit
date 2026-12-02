import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { appStarted, currentBooking } from './model';
import { App } from './view/App';
import './view/styles.css';

const scope = fork();

await allSettled(appStarted, { scope });
// Two passengers to start with, so the page is not empty.
await allSettled(currentBooking.adultAdded.target(), { scope });
await allSettled(currentBooking.childAdded.target(), { scope });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <App />
    </Provider>
  </StrictMode>,
);
