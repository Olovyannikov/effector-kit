// Historical regression tests exercise the private writer and its old bindings.
// No package entry point exposes these helpers.
export { model } from '../../lib';
export { collection } from './collection';
export {
  collectionState,
  resolveAlias,
  type Ids,
  type MoveParams,
} from '../../lib/model/model';
export { lens } from './lens';
export { collectionComputed as computed } from '../../lib/model/computed';
import {
  normalizeRows,
  type NormalizeSpec,
  type Normalizer,
} from '../../lib/model/normalize';
import type { CollectionLike } from '../../lib/model/relations';

export function normalize<Input, State extends object>(
  rows: CollectionLike<State>,
  spec: NormalizeSpec<Input, State>,
): Normalizer<Input> {
  return normalizeRows(rows, spec);
}
export {
  collectionChild as child,
  collectionUnion as union,
  collectionRef as ref,
  type StateOf,
  type UnionRef,
} from '../../lib/model/relations';
