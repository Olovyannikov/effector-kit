export { useModel } from './runtime/solid';
export type { View as ModelView, ObjectView, UnionView } from './runtime/view';
export type MaybeAccessor<T> = T | (() => T);
