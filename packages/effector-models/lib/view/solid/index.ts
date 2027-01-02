export { useModel } from './use-model';
export type { View as ModelView, ObjectView, UnionView } from '../view';
export type MaybeAccessor<T> = T | (() => T);
