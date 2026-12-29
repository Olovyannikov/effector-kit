// A number indexes the instance, its ancestors, then other sampled owners.
// Branches list only properties that contain signals, including array indexes.
export type SignalPaths = number | Paths;

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

type Paths = { [key: string]: SignalPaths };

type Branch = {
  source: object;
  keys: string[];
  index: number;
  paths?: Paths;
};

// Sample results may be deep or share subtrees. Visit each object once,
// reusing its completed paths and skipping back edges on the active stack.
export function signalPaths(
  value: unknown,
  owners: AbortSignal[],
  ownerIndex?: (signal: AbortSignal) => number | undefined,
): SignalPaths | undefined {
  if (!isObject(value)) return;
  const seen = new WeakMap<object, SignalPaths | undefined>();
  const stack: Branch[] = [];
  function attach(paths: SignalPaths | undefined) {
    const parent = stack[stack.length - 1];
    if (parent && paths !== undefined) {
      const key = parent.keys[parent.index - 1]!;
      (parent.paths ??= Object.create(null))[key] = paths;
    }
  }
  function visit(source: object) {
    if (seen.has(source)) return attach(seen.get(source));
    const depth = owners.indexOf(source as AbortSignal);
    const index =
      depth >= 0
        ? depth
        : source instanceof AbortSignal
          ? ownerIndex?.(source)
          : undefined;
    if (index !== undefined) {
      seen.set(source, index);
      attach(index);
    } else {
      seen.set(source, undefined);
      stack.push({ source, keys: Object.keys(source), index: 0 });
    }
  }
  visit(value);
  while (stack.length) {
    const branch = stack[stack.length - 1]!;
    if (branch.index === branch.keys.length) {
      seen.set(branch.source, branch.paths);
      stack.pop();
      attach(branch.paths);
      continue;
    }
    const key = branch.keys[branch.index++]!;
    const child = Reflect.get(branch.source, key);
    if (isObject(child)) visit(child);
  }
  return seen.get(value);
}

function placeholder(value: unknown) {
  if (!isObject(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (
    value instanceof AbortSignal ||
    (proto &&
      Object.getPrototypeOf(proto) === null &&
      Object.keys(value).length === 0)
  );
}

// Copy only the affected branches. On the wire, signals become empty objects.
// During activation the same paths pick signals from the client tree.
export function replaceSignals(
  value: unknown,
  paths: SignalPaths,
  owners?: AbortSignal[],
  legacy = false,
): unknown {
  const copies = new WeakMap<object, object>();
  const stack: { copy: object; paths: Paths }[] = [];
  function replace(source: unknown, path: SignalPaths): unknown {
    if (typeof path === 'number') {
      if (legacy && !placeholder(source)) return source;
      return owners ? (owners[path] ?? source) : {};
    }
    if (!isObject(source) || !isObject(path)) return source;
    const existing = copies.get(source);
    if (existing) return existing;
    const copy = Array.isArray(source) ? source.slice() : { ...source };
    copies.set(source, copy);
    stack.push({ copy, paths: path });
    return copy;
  }
  const result = replace(value, paths);
  while (stack.length) {
    const branch = stack.pop()!;
    for (const [key, path] of Object.entries(branch.paths)) {
      if (Object.hasOwn(branch.copy, key))
        Reflect.set(
          branch.copy,
          key,
          replace(Reflect.get(branch.copy, key), path),
        );
    }
  }
  return result;
}
