// Effector 23 treats some sample results as source stores. The new
// description identifies which fields can hold a local or ancestor signal.
const instanceSignals = new WeakSet<object>();

export function registerSignal(signal: AbortSignal): void {
  instanceSignals.add(signal);
}

export function isInstanceSignal(value: unknown): boolean {
  return isObject(value) && instanceSignals.has(value);
}

type Branch = {
  initial: object;
  saved: object;
  copy?: object;
  keys: string[];
  index: number;
};

function branch(initial: object, saved: object): Branch {
  return { initial, saved, keys: Object.keys(initial), index: 0 };
}

function replace(parent: Branch, key: string, value: object) {
  parent.copy ??= Array.isArray(parent.saved)
    ? parent.saved.slice()
    : { ...parent.saved };
  Object.defineProperty(parent.copy, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function placeholder(value: object) {
  // serialize(scope) retains the signal. A JSON round trip leaves {}.
  return (
    instanceSignals.has(value) ||
    (Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === 0)
  );
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

// Walk matching paths without using the JS call stack. Only copy branches
// that actually need a live signal, since several forks can share a snapshot.
export function restoreSignals(initial: unknown, saved: unknown): unknown {
  if (!isObject(initial) || !isObject(saved) || saved === initial) return saved;
  if (instanceSignals.has(initial)) return placeholder(saved) ? initial : saved;

  const root = branch(initial, saved);
  const stack = [root];
  const active = new WeakSet([initial]);
  while (stack.length) {
    const parent = stack[stack.length - 1]!;
    if (parent.index === parent.keys.length) {
      stack.pop();
      active.delete(parent.initial);
      const above = stack[stack.length - 1];
      if (above && parent.copy)
        replace(above, above.keys[above.index - 1]!, parent.copy);
      continue;
    }
    const key = parent.keys[parent.index++]!;
    if (!Object.hasOwn(parent.saved, key)) continue;
    const previous = Reflect.get(parent.saved, key);
    if (!isObject(previous)) continue;
    // Enumerable accessors participate in JSON serialization too.
    const current = Reflect.get(parent.initial, key);
    if (!isObject(current) || previous === current || active.has(current))
      continue;
    if (instanceSignals.has(current)) {
      if (placeholder(previous)) replace(parent, key, current);
      continue;
    }
    active.add(current);
    stack.push(branch(current, previous));
  }
  return root.copy ?? saved;
}
