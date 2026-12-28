import type { Effect } from 'effector';
import { createModelEffect } from './graph';
import type { FxCommand, Options } from './types';

export type Request = {
  key: string | undefined;
  payload: unknown;
  field: string;
  params: unknown;
};
type Start = (request: Request) => Promise<unknown>;
const links = new WeakMap<
  object,
  { run: Start; field: string; local: boolean }
>();

// An early child method can also be an event operator. Only spawn
// establishes that the caller meant the child effect.
const earlyCommands = new WeakMap<object, () => object>();
export function registerEarly(ref: object, resolve: () => object): void {
  earlyCommands.set(ref, resolve);
}

export function register(
  ref: object,
  run: Start,
  field: string,
  local: boolean,
): void {
  links.set(ref, { run, field, local });
}

export function spawn<C, P, D>(
  command: FxCommand<C, P, D>,
  ...options: Options<NoInfer<C>, NoInfer<P>>
): Effect<P, D, unknown>;
export function spawn<P, D>(
  command: object,
  options?: { key?: (params: P) => string; payload?: (params: P) => unknown },
): Effect<P, D, unknown> {
  const link = links.get(earlyCommands.get(command)?.() ?? command);
  if (!link || typeof options === 'function')
    throw new TypeError('Expected a model effect and optional configuration');
  return createModelEffect<P, D, unknown>(params => {
    const key = options?.key?.(params);
    if (options?.key && typeof key !== 'string')
      throw new TypeError('Expected a string key');
    const payload = options?.payload ? options.payload(params) : params;
    return link.run({ key, field: link.field, payload, params }) as Promise<D>;
  }, link.local);
}
