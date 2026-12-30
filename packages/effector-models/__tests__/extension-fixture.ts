import {
  model,
  union,
  type Union,
  type Model,
  type Context,
  type ObjectModel,
} from '../lib';

type Base = ObjectModel<{ n: number }>;

export function extensionFixture(): {
  base: Base;
  source: Model<void, { signal: Context['$signal'] }>['instances'];
  readonly prior: Base;
  reader: Model<void, Record<never, never>>['instances'];
  readonly group: Union<{ base: Base; prior: Base }>;
} {
  const base = model({ n: 1 });
  const extend = () => base.api({});
  let prior!: ReturnType<typeof extend>;
  const source = model(({ $signal }) => {
    prior = extend();
    return { signal: $signal };
  }).instances;
  let group!: Union<{ base: Base; prior: Base }>;
  const reader = model(() => {
    group = union({ base, prior });
    return {};
  }).instances;
  return {
    reader,
    get group() {
      return group;
    },
    base,
    source,
    get prior() {
      return prior;
    },
  };
}
