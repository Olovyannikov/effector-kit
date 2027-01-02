export class KeyTakenError extends Error {
  override name: string = 'KeyTakenError';
  constructor(id: string) {
    super('Instance already exists: ' + id);
  }
}

export function abortError(): Error {
  return Object.assign(new Error('Instance has been deleted'), {
    name: 'AbortError',
  });
}
