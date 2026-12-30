import { model, type Model, type Context, type ObjectModel } from '../lib';

type Base = ObjectModel<{ n: number }>;

export function extensionFixture(): {
  base: Base;
  source: Model<void, { signal: Context['$signal'] }>['instances'];
  readonly prior: Base;
} {
  const base = model({ n: 1 });
  const extend = () => base.api({});
  let prior!: ReturnType<typeof extend>;
  const source = model(({ $signal }) => {
    prior = extend();
    return { signal: $signal };
  }).instances;
  return {
    base,
    source,
    get prior() {
      return prior;
    },
  };
}
