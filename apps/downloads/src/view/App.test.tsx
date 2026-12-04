import { StrictMode } from 'react';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { downloadFx, type DownloadParams, Files } from '../model';
import { App } from './App';

afterEach(cleanup);

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));

async function setup() {
  const calls: (DownloadParams & { finish: () => void })[] = [];
  const scope = fork({
    handlers: [
      [
        downloadFx,
        (params: DownloadParams) =>
          new Promise<void>((resolve, reject) => {
            calls.push({ ...params, finish: resolve });
            params.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ],
    ],
  });

  await allSettled(Files.create, {
    scope,
    params: [
      { id: 'a', data: { name: 'a.pdf', size: 2_000_000 } },
      { id: 'b', data: { name: 'b.zip', size: 4_000_000 } },
    ],
  });
  render(
    <StrictMode>
      <Provider value={scope}>
        <App />
      </Provider>
    </StrictMode>,
  );

  return { calls };
}

const status = (id: string) => screen.getByTestId(`status-${id}`).textContent;

test('a download shows its progress, is cancelled and retried', async () => {
  const { calls } = await setup();

  expect(status('a')).toBe('Not downloaded · 0.0 of 2.0 MB');
  expect(screen.getByRole('button', { name: 'Cancel all' })).toHaveProperty(
    'disabled',
    true,
  );

  click('Download all');
  expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(2);
  expect(screen.getByTestId('summary').textContent).toBe('Downloading: 2');

  act(() => calls[0]!.onProgress(500_000));
  expect(status('a')).toBe('Downloading · 0.5 of 2.0 MB');

  // Only the first file is cancelled: the second one goes on.
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]!);
  expect(calls[0]!.signal.aborted).toBe(true);
  expect(status('a')).toBe('Cancelled · 0.5 of 2.0 MB');
  expect(status('b')).toBe('Downloading · 0.0 of 4.0 MB');

  click('Retry');
  expect(status('a')).toBe('Downloading · 0.0 of 2.0 MB');

  await act(async () => {
    calls[2]!.onProgress(2_000_000);
    calls[2]!.finish();
    await Promise.resolve();
  });
  expect(status('a')).toBe('Downloaded · 2.0 of 2.0 MB');

  // A file removed on the way takes its request with it.
  click('Remove b.zip');
  expect(calls[1]!.signal.aborted).toBe(true);
  expect(screen.queryByText('b.zip')).toBeNull();
  expect(screen.getByTestId('summary').textContent).toBe(
    'Nothing is downloading',
  );
});
