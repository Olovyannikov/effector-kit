import { createEffect, type Effect } from 'effector';
import type { Model, FxCommand, Run, Options } from './types';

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
type Config = {
  key?: (value: any) => string;
  payload?: (value: any) => unknown;
};
type Handler = (row: any, value: any) => unknown;
export type Request = {
  key: string | undefined;
  payload: unknown;
  field: string | undefined;
  start: (row: any) => unknown;
};
type Start = (request: Request) => Promise<unknown>;
const links = new WeakMap<object, { run: Start; field: string | undefined }>();

export function register(ref: object, run: Start, field?: string): void {
  links.set(ref, { run, field });
}

export function spawn<C, P, D>(
  command: FxCommand<C, P, D>,
  ...options: Options<NoInfer<C>, NoInfer<P>>
): Effect<P, D, unknown>;
export function spawn<C, A, P extends ([C] extends [void] ? unknown : C), D>(
  m: Model<C, A>,
  handler: (row: Run<A>, params: P) => D,
  config?: { key?: (p: NoInfer<P>) => string },
): Effect<P, Awaited<D>, unknown>;
export function spawn<C, A, P, D>(
  m: Model<C, A>,
  handler: (row: Run<A>, params: P) => D,
  config: {
    key?: (p: NoInfer<P>) => string;
    payload: (p: NoInfer<P>) => NoInfer<C>;
  },
): Effect<P, Awaited<D>, unknown>;
export function spawn(
  ref: object,
  fn?: Handler | Config,
  options?: Config,
): Effect<any, any, unknown> {
  const link = links.get(ref);
  if (!link) throw new TypeError('Expected a model or a model effect');
  const { run, field } = link;
  const handler = typeof fn === 'function' ? fn : undefined;
  const config = typeof fn === 'function' ? options : fn;
  if ((field === undefined) !== !!handler)
    throw new TypeError(
      'Expected a handler for a model or a direct effect reference',
    );
  return createEffect((params: unknown) => {
    const key = config?.key?.(params);
    if (config?.key && typeof key !== 'string')
      throw new TypeError('Expected a string key');
    return run({
      key,
      field,
      payload: config?.payload ? config.payload(params) : params,
      start: row => (handler ? handler(row, params) : row[field!](params)),
    });
  });
}
