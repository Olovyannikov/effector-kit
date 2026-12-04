import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import '@mantine/code-highlight/styles.css';
import { App } from './view/App';

const scope = fork();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider value={scope}>
      <MantineProvider defaultColorScheme="dark">
        <App />
      </MantineProvider>
    </Provider>
  </StrictMode>,
);
