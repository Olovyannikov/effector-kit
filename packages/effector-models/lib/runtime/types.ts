import {
  type Store,
  type Event,
  type EventCallable,
  type Effect,
} from 'effector';
export type Context<C = void> = {
  readonly id: string;
  readonly created: Event<C>;
  readonly restored: Event<void>;
  readonly deleted: Event<void>;
  readonly $signal: Store<AbortSignal>;
};
type Nested = { readonly [modelRef]: [unknown, unknown] };
type Field = Nested | Store<any> | Event<any> | Effect<any, any, any>;
export type Shape = Record<string, Field>;
export type Row<A> = {
  [K in keyof A as A[K] extends Store<any> ? K : never]: A[K] extends Store<
    infer S
  >
    ? S
    : never;
};
export type Address<P> = [P] extends [void]
  ? { id: string; payload?: undefined }
  : { id: string; payload: P };
export type Cmd<P> =
  | Address<P>
  | readonly Address<P>[]
  | (Omit<Address<P>, 'id'> & { id: readonly string[] });
declare const effectRef: unique symbol;
declare const modelRef: unique symbol;
export type FxCommand<C, P, D> = EventCallable<Cmd<P>> & {
  readonly [effectRef]: [C, P, D];
};
type Member<C, U, At extends boolean> = U extends Nested
  ? At extends true
    ? U
    : never
  : U extends Effect<infer P, infer D, any>
    ? At extends true
      ? EventCallable<P>
      : FxCommand<C, P, D>
    : U extends EventCallable<infer P>
      ? EventCallable<At extends true ? P : Cmd<P>>
      : U extends Event<infer P>
        ? Event<At extends true ? P : { id: string; payload: P }>
        : never;
type Members<C, A, At extends boolean> = {
  readonly [
    K in keyof A as A[K] extends Store<any>
      ? never
      : A[K] extends Nested
        ? At extends true
          ? K
          : never
        : K
  ]: Member<C, A[K], At>;
};
export type At<C, A> = Members<C, A, true> & {
  readonly instance: {
    $id: Store<string | null>;
    $state: Store<Row<A> | null>;
    created: Event<C>;
    restored: Event<Row<A>>;
    deleted: Event<Row<A>>;
  };
};
export type Failure = {
  id: string;
  error: unknown;
  path: readonly { model: string; id: string }[];
};
export type Model<C, A> = Members<C, A, false> & {
  readonly [modelRef]: [C, A];
  readonly instances: {
    $ids: Store<string[]>;
    $state: Store<Record<string, Row<A>>>;
    create: EventCallable<Address<C> | readonly Address<C>[]>;
    delete: EventCallable<string | readonly string[]>;
    created: Event<{ id: string; payload: C }>;
    deleted: Event<{ id: string; state: Row<A> }>;
    createFailed: Event<Failure>;
    activate: EventCallable<void>;
    restored: Event<{ id: string; state: Row<A> }>;
    restoreFailed: Event<Failure>;
    at(id: string | Store<string | null>): At<C, A>;
  };
};
export type Run<A> = {
  [
    K in keyof A as A[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: A[K] extends Effect<infer P, infer D, any>
    ? (p: P) => Promise<D>
    : A[K] extends EventCallable<infer P>
      ? (p: P) => void
      : never;
} & {
  instance: {
    id: string;
    signal: AbortSignal;
    once<Name extends keyof A & string>(
      key: Name & (A[Name] extends Event<any> ? unknown : never),
    ): Promise<A[Name] extends Event<infer V> ? V : never>;
    call<R>(fn: () => R): Promise<Awaited<R>>;
  };
};
export type Options<C, P> = [P] extends [C]
  ? [options?: { key?: (p: P) => string; payload?: (p: P) => C }]
  : [C] extends [void]
    ? [options?: { key?: (p: P) => string }]
    : [options: { key?: (p: P) => string; payload: (p: P) => C }];
