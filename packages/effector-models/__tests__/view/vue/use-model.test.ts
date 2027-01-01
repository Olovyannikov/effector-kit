import { fork } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { createApp, effectScope, ref } from 'vue';
import { expect, test } from 'vitest';
import { useModel } from '../../../lib/view/vue';
import { notes, verify } from '../verify-use-model';

test('follows a reactive id in the provider from a cold mount', () => {
  const Notes = notes(),
    scope = fork(),
    effects = effectScope(),
    id = ref('a');
  const app = createApp({ render: () => null });
  app.use(EffectorScopePlugin({ scope }));
  try {
    const row = app.runWithContext(() =>
      effects.run(() => useModel(Notes, id))!,
    );
    verify(
      Notes,
      scope,
      () => row.value,
      next => {
        id.value = next;
      },
    );
  } finally {
    effects.stop();
  }
});
test('strict mode requires an explicit provider', () => {
  const app = createApp({ render: () => null });
  const effects = effectScope();
  try {
    expect(() =>
      app.runWithContext(() =>
        effects.run(() => useModel(notes(), 'a', { forceScope: true })),
      ),
    ).toThrow(/scope|provider/i);
  } finally {
    effects.stop();
  }
});
