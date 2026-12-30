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
  if (ids.length !== Object.keys(instances).length) return false;
  const seen = new Set<string>();
  // Array.every skips holes. Each position must name an actual row.
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (
      !Object.hasOwn(ids, i) ||
      typeof id !== 'string' ||
      seen.has(id) ||
      !Object.hasOwn(instances, id)
    )
      return false;
    seen.add(id);
  }
  return true;
}
export function validObject(value: unknown): boolean {
  return (
    validRoot(value) &&
    Object.values(
      (value as { instances: Record<string, unknown> }).instances,
    ).every(dictionary)
  );
}

export function validSaved(row: unknown): boolean {
  return (
    dictionary(row) &&
    dictionary(row.state) &&
    (row.private === undefined || dictionary(row.private)) &&
    (row.children === undefined || dictionary(row.children))
  );
}
