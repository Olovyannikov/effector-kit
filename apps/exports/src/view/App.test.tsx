import { StrictMode } from 'react';
import { fork } from 'effector';
import { Provider } from 'effector-react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import {
  delayFx,
  type ExportedFile,
  renderFx,
  type RenderParams,
} from '../model';
import { App } from './App';

afterEach(cleanup);

function setup() {
  const calls: (RenderParams & { finish: (file: ExportedFile) => void })[] = [];
  const scope = fork({
    handlers: [
      [
        renderFx,
        (params: RenderParams) =>
          new Promise<ExportedFile>((resolve, reject) => {
            calls.push({ ...params, finish: resolve });
            params.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ],
      [delayFx, () => new Promise<void>(() => {})],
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

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

test('exports run side by side, are cancelled and report when they are ready', async () => {
  const { calls } = setup();

  expect(screen.getByText('Nothing is being exported.')).toBeTruthy();

  click('Export PDF');
  click('Export Archive');
  expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(2);

  act(() => calls[0]!.onProgress(0.4));
  expect(screen.getByText('40%')).toBeTruthy();

  // The archive is cancelled: its row is gone, and the request is aborted.
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[1]!);
  await act(async () => {
    await Promise.resolve();
  });
  expect(calls[1]!.signal.aborted).toBe(true);
  expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
  expect(screen.getByText('The ZIP export was cancelled')).toBeTruthy();

  await act(async () => {
    calls[0]!.finish({ name: 'report.pdf', size: 1240 });
    await Promise.resolve();
  });

  expect(screen.getByText('Nothing is being exported.')).toBeTruthy();
  expect(screen.getByLabelText('Ready').textContent).toBe('report.pdf1.2 MB');
  expect(screen.getByText('report.pdf is ready')).toBeTruthy();

  // A notification is dismissed by hand.
  fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.getAllByRole('status')).toHaveLength(1);
});
