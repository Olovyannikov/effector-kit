const localIdsKey: unique symbol = Symbol('effector-kit.local-ids');

type InstancesMap = Record<string | number, any>;
type LocalIds = Record<string, string>;

/**
 * Instances of a child model selected through a parent lens are keyed by
 * `parentId:childId`, because the same child id may exist in several parents.
 * The original child ids travel with the collection as hidden metadata, so
 * `ids(...)` and `where(...)` keep working with the ids the user knows.
 */
export function setLocalIds<T extends InstancesMap>(
  instances: T,
  localIds: LocalIds,
): T {
  Object.defineProperty(instances, localIdsKey, {
    value: localIds,
    configurable: true,
    enumerable: false,
    writable: true,
  });

  return instances;
}

export function inheritLocalIds<T extends InstancesMap>(
  instances: T,
  source: InstancesMap,
): T {
  const localIds = (source as { [localIdsKey]?: LocalIds })[localIdsKey];

  return localIds ? setLocalIds(instances, localIds) : instances;
}

export function getLocalId(instances: InstancesMap, key: string): string {
  const localIds = (instances as { [localIdsKey]?: LocalIds })[localIdsKey];

  return localIds?.[key] ?? key;
}
