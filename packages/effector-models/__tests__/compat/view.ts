import { createStore, type EventCallable, type Store } from 'effector';

import type { ObjectModel } from '../../lib/model/object';
import type { ObjectView } from '../../lib/view/view';
import type { Computed } from '../../lib/model/computed';
import type { InstanceEventParams, Instances } from '../../lib/model/model';
import type {
  Child,
  CollectionLike,
  UnionInstances,
  UnionModels,
  ModelMembers,
} from '../../lib/model/relations';

// Общее для привязок к UI-библиотекам: типы представлений и чистые сравнения.

/** Хукам чтения нужна только часть модели — подходит любая модель с этими сторами. */
export type AliasesSource = {
  readonly $aliases: Store<Record<string, string>>;
};
export type InstancesSource<State> = {
  readonly $instances: Store<Instances<State>>;
} & Partial<AliasesSource>;

// Для источников без алиасов; в serialize не попадает.
export const $noAliases: Store<Record<string, string>> = createStore<
  Record<string, string>
>({}, { serialize: 'ignore' });
export type IdsSource = { readonly $ids: Store<string[]> };
export const sameIds = (next: string[], prev: string[]): boolean =>
  next.length === prev.length && next.every((id, index) => id === prev[index]);

export type BoundEvents<Payloads extends Record<string, unknown>> = {
  readonly [K in keyof Payloads]: (
    ...args: InstanceEventParams<Payloads[K]> extends { payload: infer P }
      ? [payload: P]
      : InstanceEventParams<Payloads[K]> extends { payload?: infer P }
        ? unknown extends P
          ? [payload?: undefined]
          : [payload?: P]
        : [payload?: undefined]
  ) => void;
};

export const noIds: string[] = [];

/** Экземпляр объединения вместе с ключом его модели: по `kind` сужается тип `state`. */
export type UnionInstance<Models extends UnionModels> = {
  [K in keyof Models & string]: {
    kind: K;
    id: string;
    state: UnionInstances<Models>[K][string];
  };
}[keyof Models & string];

// Значения могут оказаться не массивами, если между рендерами сменился вид запроса
// (например, убрали селектор): тогда они считаются разными.
export const sameItems = (next: unknown, prev: unknown): boolean =>
  Array.isArray(next) &&
  Array.isArray(prev) &&
  next.length === prev.length &&
  next.every((item, index) => item === prev[index]);

export const readMember = (
  instances: Instances<object> | undefined,
  id: string | null,
): object | undefined =>
  instances === undefined || id === null || !Object.hasOwn(instances, id)
    ? undefined
    : instances[id];

/** Описание данных о детях для `useCollection`: сами дети или выбранное из них значение. */
export interface ChildrenSpec<State extends object, Selected> {
  readonly '~kind': 'children';
  readonly relation: Child<State>;
  readonly selector: ((children: State[]) => Selected) | undefined;
  readonly isEqual: ((next: Selected, prev: Selected) => boolean) | undefined;
}

/**
 * Для `useCollection`: дети экземпляра (или выбранное из них значение — сумма, счётчик).
 * Сама связь без `childrenOf` даёт только id детей.
 */
export function childrenOf<State extends object>(
  relation: Child<State>,
): ChildrenSpec<State, State[]>;
export function childrenOf<State extends object, Selected>(
  relation: Child<State>,
  selector: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ChildrenSpec<State, Selected>;
export function childrenOf<State extends object, Selected>(
  relation: Child<State>,
  selector?: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ChildrenSpec<State, Selected> {
  return { '~kind': 'children', relation, selector, isEqual };
}

export type RelatedSpec = Child<any> | ChildrenSpec<any, any> | Computed<any>;

/** Имена, занятые самим `useCollection`: связям их давать нельзя. */
export type ReservedKeys =
  | 'id'
  | 'exists'
  | 'state'
  | 'events'
  | 'update'
  | 'remove';

export type RelatedValues<Related> = {
  readonly [K in keyof Related]: Related[K] extends ChildrenSpec<
    any,
    infer Selected
  >
    ? Selected
    : Related[K] extends Computed<infer Result>
      ? Result | undefined
      : string[];
};

export interface CollectionView<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  /** Настоящий id экземпляра (если передан алиас — id, на который он указывает). */
  readonly id: string | null;
  readonly exists: boolean;
  readonly state: State | undefined;
  /** События экземпляра, привязанные к его id. */
  readonly events: BoundEvents<Payloads>;
  readonly update: (data: Partial<State> | ((state: State) => State)) => void;
  readonly remove: () => void;
}

export const isChildrenSpec = (
  spec: RelatedSpec,
): spec is ChildrenSpec<any, any> =>
  '~kind' in spec && spec['~kind'] === 'children';

export const isComputed = (spec: RelatedSpec): spec is Computed<any> =>
  '~kind' in spec && spec['~kind'] === 'computed';

export type BoundFrom<Events> = {
  readonly [K in keyof Events]: Events[K] extends EventCallable<infer Params>
    ? Params extends { payload: infer Payload }
      ? (payload: Payload) => void
      : Params extends { payload?: infer Payload }
        ? unknown extends Payload
          ? (payload?: undefined) => void
          : (payload?: Payload) => void
        : (payload?: undefined) => void
    : never;
};

export type MemberState<Member> =
  Member extends CollectionLike<infer State> ? State : never;

/** По `kind` компонент определяет доступные поля и команды экземпляра. */
export type UnionView<Models extends UnionModels | ModelMembers> = {
  [K in keyof Models & string]: Models[K] extends ObjectModel<infer S, infer P>
    ? { readonly kind: K } & ObjectView<S, P>
    : CollectionMemberView<Models[K], K>;
}[keyof Models & string];

type CollectionMemberView<Member, K> = {
  readonly kind: K;
  /** Настоящий id экземпляра. */
  readonly id: string;
  readonly state: MemberState<Member>;
  /** События модели этого вида, привязанные к id. */
  readonly events: Member extends { readonly events: infer Events }
    ? BoundFrom<Events>
    : Record<never, never>;
  readonly update: (
    data:
      | Partial<MemberState<Member>>
      | ((state: MemberState<Member>) => MemberState<Member>),
  ) => void;
  readonly remove: () => void;
};

export const separator: string = '\u0000';
