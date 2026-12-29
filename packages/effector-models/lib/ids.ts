import { KeyTakenError } from './runtime/errors';

// Plan the whole batch before committing the counter or creating instances.
export function generateIds(
  count: number,
  lastId: number,
  createId: (index: number) => string,
  occupied: (id: string) => boolean,
  rejectRepeats: boolean,
): { ids: string[]; lastId: number } {
  const ids: string[] = [];
  const seen = new Set<string>();
  while (ids.length < count) {
    if (lastId >= Number.MAX_SAFE_INTEGER)
      throw new RangeError('Model id counter exhausted');
    const id = createId(++lastId);
    if (rejectRepeats && typeof id !== 'string')
      throw new TypeError('Expected a string id');
    if (seen.has(id)) {
      if (rejectRepeats) throw new KeyTakenError(id);
      continue;
    }
    seen.add(id);
    if (!occupied(id)) ids.push(id);
  }
  return { ids, lastId };
}
