import type { LensPredicate } from './types';
import type { UnionMap } from '../union';
import { getLocalId, inheritLocalIds } from './local-ids';

export function createMatchContext(entity: any, models: UnionMap) {
  return {
    match(config: Record<string, (data: any) => any>): any {
      const handler = config[entity['~model']];
      return handler ? handler(entity) : undefined;
    },
    uniqueId(variantKey: string, id: string): string {
      return `${models[variantKey]?.['~id'] ?? variantKey}:${id}`;
    },
  };
}

export function wherePredicate(
  fn: (data: any, props: any) => boolean,
): LensPredicate {
  return (instances, props) => {
    const result: Record<string | number, any> = {};

    for (const key in instances) {
      const instance = instances[key];
      const entity = { id: getLocalId(instances, key), ...instance };

      if (fn(entity, props)) {
        result[key] = instance;
      }
    }

    return inheritLocalIds(result, instances);
  };
}

export function firstPredicate(
  instances: Record<string | number, any>,
): Record<string | number, any> {
  const entry = Object.entries(instances)[0];
  return inheritLocalIds(entry ? { [entry[0]]: entry[1] } : {}, instances);
}

export function lastPredicate(
  instances: Record<string | number, any>,
): Record<string | number, any> {
  const entry = Object.entries(instances).at(-1);
  return inheritLocalIds(entry ? { [entry[0]]: entry[1] } : {}, instances);
}

export function singlePredicate(
  instances: Record<string | number, any>,
): Record<string | number, any> {
  const entries = Object.entries(instances);

  if (entries.length !== 1) {
    return {};
  }

  const [entry] = entries;

  return inheritLocalIds(entry ? { [entry[0]]: entry[1] } : {}, instances);
}

export function idsPredicate(ids: string[]): LensPredicate {
  if (ids.length === 0) {
    return () => ({});
  }

  return instances => {
    const result: Record<string | number, any> = {};

    for (const id of ids) {
      const instance = instances[id];

      if (instance !== undefined) {
        result[id] = instance;
      }
    }

    // Children selected through a parent lens are keyed by
    // `parentId:childId`: also match them by their own id.
    for (const key in instances) {
      if (!(key in result) && ids.includes(getLocalId(instances, key))) {
        result[key] = instances[key];
      }
    }

    return inheritLocalIds(result, instances);
  };
}

export function unionWherePredicate(
  fn: (
    data: any,
    props: any,
    ctx: ReturnType<typeof createMatchContext>,
  ) => boolean,
  models: UnionMap,
): LensPredicate {
  return (instances, props) => {
    const result: Record<string | number, any> = {};

    for (const key in instances) {
      const instance = instances[key];
      const entity = { id: key, ...instance };
      const ctx = createMatchContext(entity, models);

      if (fn(entity, props, ctx)) {
        result[key] = instance;
      }
    }

    return result;
  };
}
