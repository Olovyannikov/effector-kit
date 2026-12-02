import type { Lens, Model, SingleLens } from '@effector-kit/models';
import { useEffect, useId, useLayoutEffect, useReducer, useRef } from 'react';
import { createWatch, type Scope } from 'effector';
import { useProvidedScope } from 'effector-react';
import {
  collectCreatedModelProxyUpdates,
  collectGraphStores,
  collectGraphUpdates,
  createHandlePreviewInstance,
  createReactModelHandle,
  getCreatedModelHandle,
  isCreatedModel,
  isLens,
  isSingleLens,
  isReactModelHandle,
  isResolvedEntity,
  launchManagedModel,
  launchUnmountManagedModel,
  markResolvedEntity,
  resolveLensEntity,
  resolveHandleEntity,
  resolveHandleInstance,
  resolveHandlePreviewEntity,
  resolveLensEntities,
  syncManagedModelData,
} from './runtime';
import type {
  CreatedModel,
  ReactModelEntity,
  ReactModelHandle,
  UseModelOptions,
} from './types';

type PreviewInstance = Record<string, unknown>;

function arePreviewInstancesEqual(
  left: PreviewInstance | null,
  right: PreviewInstance | null,
): boolean {
  if (left === right) {
    return true;
  }

  if (!left || !right) {
    return false;
  }

  // Runtime bookkeeping (`~refs`, `~children`, ...) is attached to an instance
  // lazily, on the first read. It is not user data: comparing it made a plain
  // read of a ref look like a change made before mount.
  const isDataKey = (key: string) => !key.startsWith('~');
  const leftKeys = Object.keys(left).filter(isDataKey);
  const rightKeys = Object.keys(right).filter(isDataKey);

  if (leftKeys.length !== rightKeys.length) {
    return false;
  }

  return leftKeys.every(key => Object.is(left[key], right[key]));
}

function wrapPreviewEntity<T>(
  value: T,
  onHandlerCalled: () => void,
  seen = new WeakMap<object, unknown>(),
): T {
  if (typeof value === 'function') {
    return ((...args: unknown[]) => {
      const result = (value as (...args: unknown[]) => unknown)(...args);
      onHandlerCalled();
      return result;
    }) as T;
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const cached = seen.get(value);

  if (cached) {
    return cached as T;
  }

  if (Array.isArray(value)) {
    const next: unknown[] = [];
    seen.set(value, next);

    for (const item of value) {
      next.push(wrapPreviewEntity(item, onHandlerCalled, seen));
    }

    return next as T;
  }

  const next: Record<string, unknown> = {};
  seen.set(value, next);

  for (const [key, item] of Object.entries(value)) {
    next[key] = wrapPreviewEntity(item, onHandlerCalled, seen);
  }

  // The copy must stay recognizable as a resolved entity.
  if (isResolvedEntity(value)) {
    markResolvedEntity(next);
  }

  return next as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

function isStructurallyEqual(
  left: unknown,
  right: unknown,
  seen = new WeakMap<object, object>(),
): boolean {
  if (Object.is(left, right)) {
    return true;
  }

  const bothArrays = Array.isArray(left) && Array.isArray(right);
  const bothObjects = isPlainObject(left) && isPlainObject(right);

  if (!bothArrays && !bothObjects) {
    return false;
  }

  const leftObject = left as Record<string, unknown>;
  const rightObject = right as Record<string, unknown>;

  if (seen.get(leftObject) === rightObject) {
    return true;
  }

  seen.set(leftObject, rightObject);

  const leftKeys = Object.keys(leftObject);

  return (
    leftKeys.length === Object.keys(rightObject).length &&
    leftKeys.every(
      key =>
        Object.prototype.hasOwnProperty.call(rightObject, key) &&
        isStructurallyEqual(leftObject[key], rightObject[key], seen),
    )
  );
}

/**
 * Entities are rebuilt on every render. Returning the previous object while
 * nothing has actually changed keeps `memo` and dependency arrays working:
 * `useEffect(() => entity.onOpened(), [entity])` runs once, not on every
 * render.
 */
function useStableValue<T>(value: T): T {
  const ref = useRef(value);

  if (!isStructurallyEqual(ref.current, value)) {
    ref.current = value;
  }

  return ref.current;
}

function subscribeToGraph(
  model: Model<any, any>,
  onChange: () => void,
  scope?: Scope,
) {
  const units = collectGraphUpdates(model);
  const createdModelProxyUpdates = collectCreatedModelProxyUpdates(model);
  const unsubscribeGraph = scope
    ? createWatch({ unit: units, fn: onChange, scope })
    : createWatch({ unit: units, fn: onChange });

  if (createdModelProxyUpdates.length === 0) {
    return unsubscribeGraph;
  }

  const unsubscribeCreated = createWatch({
    unit: createdModelProxyUpdates,
    fn: onChange,
  });

  return () => {
    unsubscribeCreated();
    unsubscribeGraph();
  };
}

/**
 * A cheap fingerprint of everything a hook reads from. It is taken during
 * render and compared right after subscribing, so an update that happened in
 * between (for example, a child creating an instance in its layout effect) is
 * not lost.
 */
function readGraphSnapshot(model: Model<any, any>, scope?: Scope): unknown[] {
  return collectGraphStores(model).map(store => {
    try {
      return scope ? scope.getState(store) : store.getState();
    } catch {
      return undefined;
    }
  });
}

function isSameSnapshot(left: unknown[], right: unknown[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => Object.is(value, right[index]))
  );
}

interface OwnerEntry {
  count: number;
  // Whether the instance was created by a hook. An instance created by the
  // application is only borrowed: hooks never reset or delete it.
  created: boolean;
}

const NO_SCOPE = {};
const instanceOwners = new WeakMap<
  object,
  WeakMap<object, Map<string, OwnerEntry>>
>();

function getOwnerEntries(
  model: Model<any, any>,
  scope: Scope | undefined,
): Map<string, OwnerEntry> {
  const scopeKey = scope ?? NO_SCOPE;
  let models = instanceOwners.get(scopeKey);

  if (!models) {
    models = new WeakMap();
    instanceOwners.set(scopeKey, models);
  }

  let entries = models.get(model);

  if (!entries) {
    entries = new Map();
    models.set(model, entries);
  }

  return entries;
}

function acquireInstance<T extends Model<any, any>>(
  handle: ReactModelHandle<T>,
  mounted: Record<string, unknown>,
  data: PreviewInstance | undefined,
): void {
  const entries = getOwnerEntries(handle.model, handle.scope);
  let entry = entries.get(handle.id);

  if (!entry) {
    entry = {
      count: 0,
      created: !resolveHandleInstance(handle, handle.scope),
    };
    entries.set(handle.id, entry);
  }

  entry.count += 1;
  launchManagedModel(handle, mounted, data);
}

function releaseInstance<T extends Model<any, any>>(
  handle: ReactModelHandle<T>,
  retain: boolean,
): void {
  const entries = getOwnerEntries(handle.model, handle.scope);
  const entry = entries.get(handle.id);

  if (!entry) {
    return;
  }

  entry.count -= 1;

  if (entry.count > 0) {
    return;
  }

  entries.delete(handle.id);

  if (!retain) {
    launchUnmountManagedModel(handle, entry.created);
  }
}

function useCommittedHandle<T extends Model<any, any>>({
  handle,
  mounted,
  retain,
  requestRerender,
  scope,
}: {
  handle: ReactModelHandle<T> | null;
  mounted: Record<string, unknown>;
  retain: boolean;
  requestRerender: () => void;
  scope: Scope | undefined;
}): ReactModelEntity<T> | undefined {
  const mountedRef = useRef(false);
  const suppressGraphUpdatesRef = useRef(false);
  const previewInstanceRef = useRef<PreviewInstance | null>(null);
  const previewBaselineRef = useRef<PreviewInstance | null>(null);
  const stalePreviewInstanceRef = useRef<PreviewInstance | null>(null);
  const previewChangedRef = useRef(false);
  const acquiredRef = useRef<ReactModelHandle<T> | null>(null);
  const retainRef = useRef(retain);
  const mountedPayloadRef = useRef(mounted);
  const previousHandleRef = useRef<{
    id: string;
    model: Model<any, any>;
    scope: Scope | undefined;
  } | null>(null);
  const activeScope = handle?.scope ?? scope;
  const previousHandle = previousHandleRef.current;

  retainRef.current = retain;
  mountedPayloadRef.current = mounted;

  if (
    handle &&
    (!previousHandle ||
      previousHandle.id !== handle.id ||
      previousHandle.model !== handle.model ||
      previousHandle.scope !== activeScope)
  ) {
    previousHandleRef.current = {
      id: handle.id,
      model: handle.model,
      scope: activeScope,
    };
    mountedRef.current = false;
    previewInstanceRef.current = null;
    previewBaselineRef.current = null;
    stalePreviewInstanceRef.current = null;
    previewChangedRef.current = false;
  }

  const createPreviewEntity = (
    currentHandle: ReactModelHandle<T>,
    previewInstance: PreviewInstance,
  ) => {
    const previewEntity = resolveHandlePreviewEntity(
      currentHandle,
      activeScope,
      previewInstance,
    );

    return wrapPreviewEntity(previewEntity, () => {
      previewChangedRef.current = true;

      if (mountedRef.current) {
        syncManagedModelData(
          { ...currentHandle, scope: activeScope },
          previewInstance,
        );
      }
    });
  };

  const entity = (() => {
    if (!handle) {
      return undefined;
    }

    if (stalePreviewInstanceRef.current) {
      return createPreviewEntity(handle, stalePreviewInstanceRef.current);
    }

    const resolvedEntity = resolveHandleEntity(handle, activeScope);

    if (resolvedEntity) {
      return resolvedEntity;
    }

    if (!previewInstanceRef.current) {
      previewInstanceRef.current = createHandlePreviewInstance(
        handle,
        activeScope,
      );
      previewBaselineRef.current = { ...previewInstanceRef.current };
      previewChangedRef.current = false;
    }

    return createPreviewEntity(handle, previewInstanceRef.current);
  })();

  // The instance is created in a layout effect (before paint) and subscribed
  // there. A layout cleanup only unsubscribes: React also runs it when a
  // Suspense boundary hides the subtree, and the instance must survive that.
  useLayoutEffect(() => {
    if (!handle) {
      return;
    }

    const scopedHandle = { ...handle, scope: activeScope };
    const hasPreviewChanges =
      previewChangedRef.current ||
      !arePreviewInstancesEqual(
        previewInstanceRef.current,
        previewBaselineRef.current,
      );
    const subscribe = () =>
      subscribeToGraph(
        handle.model,
        () => {
          if (suppressGraphUpdatesRef.current) {
            return;
          }

          if (stalePreviewInstanceRef.current && previewInstanceRef.current) {
            const instance = resolveHandleInstance(scopedHandle, activeScope);

            if (
              instance &&
              arePreviewInstancesEqual(instance, previewInstanceRef.current)
            ) {
              return;
            }
          }

          stalePreviewInstanceRef.current = null;
          requestRerender();
        },
        activeScope,
      );

    suppressGraphUpdatesRef.current = true;

    let unsubscribe = () => {};

    if (!hasPreviewChanges) {
      unsubscribe = subscribe();
    } else if (previewBaselineRef.current) {
      stalePreviewInstanceRef.current = previewBaselineRef.current;
    }

    if (acquiredRef.current !== handle) {
      acquiredRef.current = handle;
      acquireInstance(
        scopedHandle,
        mountedPayloadRef.current,
        previewInstanceRef.current ?? undefined,
      );
    }

    if (hasPreviewChanges) {
      unsubscribe = subscribe();
    }

    const shouldForceRerender = !hasPreviewChanges;

    mountedRef.current = true;
    if (shouldForceRerender) {
      previewInstanceRef.current = null;
      previewBaselineRef.current = null;
    }

    suppressGraphUpdatesRef.current = false;
    if (shouldForceRerender) {
      requestRerender();
    }

    return () => {
      unsubscribe();
      suppressGraphUpdatesRef.current = false;
    };
  }, [activeScope, handle]);

  // The instance is released in a passive cleanup, which runs only when the
  // component really unmounts (or the handle changes).
  useEffect(() => {
    if (!handle) {
      return;
    }

    const scopedHandle = { ...handle, scope: activeScope };

    return () => {
      if (acquiredRef.current === handle) {
        acquiredRef.current = null;
        mountedRef.current = false;
        previewInstanceRef.current = null;
        previewBaselineRef.current = null;
        stalePreviewInstanceRef.current = null;
        previewChangedRef.current = false;
      }

      releaseInstance(scopedHandle, retainRef.current);
    };
  }, [activeScope, handle]);

  return entity;
}

function useLensSubscription(
  model: Model<any, any> | null,
  scope: Scope | undefined,
  requestRerender: () => void,
): void {
  const snapshot = model ? readGraphSnapshot(model, scope) : null;
  const snapshotRef = useRef(snapshot);

  snapshotRef.current = snapshot;

  useLayoutEffect(() => {
    if (!model) {
      return;
    }

    const unsubscribe = subscribeToGraph(model, requestRerender, scope);
    const rendered = snapshotRef.current;

    if (
      !rendered ||
      !isSameSnapshot(rendered, readGraphSnapshot(model, scope))
    ) {
      requestRerender();
    }

    return unsubscribe;
  }, [model, scope]);
}

export function useModel<T extends Model<any, any>>(
  model: T,
  options?: UseModelOptions<T>,
): ReactModelEntity<T>;
export function useModel<T extends Model<any, any>>(
  model: T,
  lens: SingleLens<T>,
  options?: UseModelOptions<T>,
): ReactModelEntity<T> | undefined;
export function useModel<T extends Model<any, any>>(
  model: T,
  lens: Lens<T>,
  options?: UseModelOptions<T>,
): Array<ReactModelEntity<T>>;
export function useModel<T extends Model<any, any>>(
  handle: ReactModelHandle<T>,
  options?: { mounted?: Record<string, unknown> },
): ReactModelEntity<T>;
export function useModel<T extends Model<any, any>>(
  handle: CreatedModel<T>,
  options?: { mounted?: Record<string, unknown> },
): ReactModelEntity<T>;
export function useModel<T extends Model<any, any>>(
  input: T | ReactModelHandle<T> | CreatedModel<T>,
  lensOrOptions?: Lens<T> | UseModelOptions<T>,
  maybeOptions?: UseModelOptions<T>,
): ReactModelEntity<T> | Array<ReactModelEntity<T>> | undefined {
  // Every mode below runs the same hooks in the same order, so a component
  // may switch between a managed instance, a lens and a created model.
  const [, rerender] = useReducer((value: number) => value + 1, 0);
  const providedScope = useProvidedScope() ?? undefined;
  const reactId = useId();
  const isActiveRef = useRef(true);
  const managedRef = useRef<{
    handle: ReactModelHandle<T>;
    model: T;
    explicitId: string | undefined;
  } | null>(null);

  useEffect(() => {
    isActiveRef.current = true;

    return () => {
      isActiveRef.current = false;
    };
  }, []);

  // Updates are applied synchronously: React batches them itself, and a
  // deferred rerender makes controlled inputs lose the caret position.
  const requestRerender = () => {
    if (isActiveRef.current) {
      rerender();
    }
  };

  // An entity that a parent has already resolved (an owned created model
  // passed down as a prop) is returned as is: the parent rerenders it.
  const resolvedInput = isResolvedEntity(input)
    ? (input as unknown as ReactModelEntity<T>)
    : null;
  const lens = !resolvedInput && isLens(lensOrOptions) ? lensOrOptions : null;
  let handle: ReactModelHandle<T> | null = null;
  let mounted: Record<string, unknown> = {};
  let retain = false;

  if (resolvedInput) {
    // Nothing to manage.
  } else if (isReactModelHandle(input) || isCreatedModel(input)) {
    handle = isReactModelHandle(input) ? input : getCreatedModelHandle(input);
    mounted =
      (lensOrOptions as { mounted?: Record<string, unknown> } | undefined)
        ?.mounted ?? {};
  } else if (!lens) {
    const options = (lensOrOptions ?? {}) as UseModelOptions<T>;
    const desiredScope = options.scope ?? providedScope;
    const managed = managedRef.current;

    if (
      !managed ||
      managed.model !== input ||
      managed.explicitId !== options.id ||
      managed.handle.scope !== desiredScope
    ) {
      // `useId` is stable between the server and the client, so automatic
      // ids do not cause hydration mismatches.
      const id = options.id ?? `react-model-${reactId}`;

      managedRef.current = {
        handle: createReactModelHandle(
          input,
          options.data,
          desiredScope !== undefined ? { id, scope: desiredScope } : { id },
        ),
        model: input,
        explicitId: options.id,
      };
    }

    handle = managedRef.current!.handle;
    mounted = options.mounted ?? {};
    retain = Boolean(options.retain);
  }

  const lensScope = lens
    ? ((maybeOptions?.scope ?? providedScope) as Scope | undefined)
    : undefined;

  useLensSubscription(lens ? (input as T) : null, lensScope, requestRerender);

  const entity = useCommittedHandle({
    handle,
    mounted,
    retain,
    requestRerender,
    scope: handle?.scope ?? providedScope,
  });

  const resolved = lens
    ? isSingleLens(lens)
      ? resolveLensEntity(input as T, lens as SingleLens<T>, lensScope)
      : resolveLensEntities(input as T, lens, lensScope)
    : (resolvedInput ?? entity);

  return useStableValue(resolved);
}
