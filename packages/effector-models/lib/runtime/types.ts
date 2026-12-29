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
  readonly reset: Event<void>;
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
export type Address<P> = undefined extends P
  ? { id: string; payload?: P }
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
type Commands<C, A, Bound extends boolean> = {
  readonly [
    K in keyof A as A[K] extends Effect<any, any, any> | EventCallable<any>
      ? K
      : never
  ]: A[K] extends Effect<infer P, infer D, any>
    ? Bound extends true
      ? EventCallable<P>
      : FxCommand<C, P, D>
    : A[K] extends EventCallable<infer P>
      ? EventCallable<Bound extends true ? P : Cmd<P>>
      : never;
};
type Outputs<A, Bound extends boolean> = {
  readonly [
    K in keyof A as A[K] extends EventCallable<any> | Effect<any, any, any>
      ? never
      : A[K] extends Event<any>
        ? K
        : never
  ]: A[K] extends Event<infer P>
    ? Event<Bound extends true ? P : { id: string; payload: P }>
    : never;
};
type Input<C> = undefined extends C ? { payload?: C } : { payload: C };
type Creation<C> = Input<C> & { id: string };
type Optional<C, T> = undefined extends C ? T | void : T;
export type At<C, A> = Commands<C, A, true> & {
  readonly outputs: Outputs<A, true>;
  readonly instance: {
    readonly models: {
      readonly [K in keyof A as A[K] extends Nested ? K : never]: A[K];
    };
    $id: Store<string | null>;
    $state: Store<Row<A> | null>;
    create: EventCallable<Optional<C, C>>;
    reset: EventCallable<void>;
    delete: EventCallable<void>;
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
export type Model<C, A> = Commands<C, A, false> & {
  readonly outputs: Outputs<A, false>;
  readonly [modelRef]: [C, A];
  readonly instances: {
    $ids: Store<string[]>;
    $state: Store<Record<string, Row<A>>>;
    $items: Store<Row<A>[]>;
    $count: Store<number>;
    create: EventCallable<Creation<C> | readonly Creation<C>[]>;
    reset: EventCallable<string | readonly string[]>;
    readonly resetAll: EventCallable<void>;
    addFx: Effect<
      Optional<C, Input<C> | readonly Input<C>[]>,
      string[],
      unknown
    >;
    delete: EventCallable<string | readonly string[]>;
    created: Event<{ id: string; payload: C; state: Row<A> }>;
    deleted: Event<{ id: string; state: Row<A> }>;
    createFailed: Event<Failure>;
    activate: EventCallable<void>;
    restored: Event<{ id: string; state: Row<A> }>;
    restoreFailed: Event<Failure>;
    at(id: string | Store<string | null>): At<C, A>;
  };
};
export type Options<C, P> = [P] extends [C]
  ? [options?: { key?: (p: P) => string; payload?: (p: P) => C }]
  : [C] extends [void]
    ? [options?: { key?: (p: P) => string }]
    : [options: { key?: (p: P) => string; payload: (p: P) => C }];
