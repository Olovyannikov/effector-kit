import { fork } from 'effector';
import { Provider } from 'effector-solid';
import { createComponent, createRoot, createSignal } from 'solid-js';
import { expect, test } from 'vitest';
import { useModel } from '../../../lib/view/solid';
import { notes, verify } from '../verify-use-model';

test('follows a reactive id in the provider from a cold mount', () => {
  const Notes = notes(),
    scope = fork();
  const [id, choose] = createSignal('a');
  let current!: Parameters<typeof verify>[2];
  const dispose = createRoot(stop => {
    const rendered: unknown = createComponent(Provider, {
      value: scope,
      get children() {
        current = useModel(Notes, id);
        return null;
      },
    });
    if (typeof rendered === 'function') rendered();
    return stop;
  });
  try {
    verify(Notes, scope, current, choose);
  } finally {
    dispose();
  }
});
test('strict mode requires an explicit provider', () => {
  createRoot(dispose => {
    try {
      expect(() => useModel(notes(), 'a', { forceScope: true })).toThrow(
        /scope|provider/i,
      );
    } finally {
      dispose();
    }
  });
});
