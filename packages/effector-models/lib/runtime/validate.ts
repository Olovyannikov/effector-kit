export function dictionary(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}
export function validRoot(value: unknown): boolean {
  if (!dictionary(value)) return false;
  const { ids, instances, lastId } = value;
  if (
    !Array.isArray(ids) ||
    !dictionary(instances) ||
    (lastId !== undefined &&
      (typeof lastId !== 'number' ||
        !Number.isSafeInteger(lastId) ||
        lastId < 0))
  )
    return false;
  return (
    ids.length === Object.keys(instances).length &&
    new Set(ids).size === ids.length &&
    ids.every(id => typeof id === 'string' && Object.hasOwn(instances, id))
  );
}
export function validObject(value: unknown): boolean {
  return (
    validRoot(value) &&
    Object.values(
      (value as { instances: Record<string, unknown> }).instances,
    ).every(dictionary)
  );
}
