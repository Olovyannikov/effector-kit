// A number counts parent links from this instance. Branches list only the
// properties that contain signals, including numeric keys of arrays.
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
    if (depth >= 0) {
      seen.set(source, depth);
      attach(depth);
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
// During activation the same paths pick live signals from the new ancestry.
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
