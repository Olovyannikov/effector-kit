import { createEffect, type Effect } from 'effector';
import type { FxCommand, Options } from './types';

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
export type Request = {
  key: string | undefined;
  payload: unknown;
  field: string;
  params: unknown;
};
type Start = (request: Request) => Promise<unknown>;
const links = new WeakMap<object, { run: Start; field: string }>();

export function register(ref: object, run: Start, field: string): void {
  links.set(ref, { run, field });
}

export function spawn<C, P, D>(
  command: FxCommand<C, P, D>,
  ...options: Options<NoInfer<C>, NoInfer<P>>
): Effect<P, D, unknown>;
export function spawn<P, D>(
  command: object,
  options?: { key?: (params: P) => string; payload?: (params: P) => unknown },
): Effect<P, D, unknown> {
  const link = links.get(command);
  if (!link || typeof options === 'function')
    throw new TypeError('Expected a model effect and optional configuration');
  return createEffect<P, D, unknown>(params => {
    const key = options?.key?.(params);
    if (options?.key && typeof key !== 'string')
      throw new TypeError('Expected a string key');
    const payload = options?.payload ? options.payload(params) : params;
    return link.run({ key, field: link.field, payload, params }) as Promise<D>;
  });
}
