// A number indexes the instance, its ancestors, then other sampled owners.
// Branches list only properties that contain signals, including array indexes.
export type SignalPaths = number | Paths;

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

function isSignal(value: object): value is AbortSignal {
  if (value instanceof AbortSignal) return true;
  // Signals from another realm have a different constructor. Check their
  // prototype without reading getters or mistaking tagged data for a signal.
  const proto = Object.getPrototypeOf(value);
  return (
    proto !== null &&
    Object.getOwnPropertyDescriptor(proto, Symbol.toStringTag)?.value ===
      'AbortSignal' &&
    typeof Object.getOwnPropertyDescriptor(proto, 'aborted')?.get === 'function'
  );
}

type Paths = { [key: string | symbol]: SignalPaths };

type Link = { parent: object; key: string | symbol };

// Raw snapshots can carry symbols and named array properties. Discover and
// copy the same own enumerable keys, including on sparse arrays.
function enumerableKeys(source: object) {
  return Reflect.ownKeys(source).filter(key =>
    Object.prototype.propertyIsEnumerable.call(source, key),
  );
}

function emptyCopy(source: object) {
  if (!Array.isArray(source)) return {};
  const copy: unknown[] = [];
  copy.length = source.length;
  return copy;
}

// All sampled fields of one instance are roots of the same graph. A back
// edge can reach a signal through its ancestor or another field.
export function signalPaths(
  values: readonly unknown[],
  owners: AbortSignal[],
  ownerIndex?: (signal: AbortSignal) => number | undefined,
): (SignalPaths | undefined)[] {
  const incoming = new Map<object, Link[]>();
  for (const value of values) {
    if (isObject(value)) incoming.set(value, []);
  }
  const paths = new Map<object, SignalPaths>();
  // Map iteration includes newly discovered objects. Each is scanned once.
  for (const source of incoming.keys()) {
    const depth = owners.indexOf(source as AbortSignal);
    if (depth >= 0) {
      paths.set(source, depth);
      continue;
    }
    if (isSignal(source)) {
      const index = ownerIndex?.(source);
      if (index !== undefined) paths.set(source, index);
      // External signals are opaque. Node exposes the abort reason through
      // an enumerable symbol, but copying its fields loses the signal itself.
      continue;
    }
    for (const key of enumerableKeys(source)) {
      const child = Reflect.get(source, key);
      if (!isObject(child)) continue;
      const links = incoming.get(child);
      const link = { parent: source, key };
      if (links) links.push(link);
      else incoming.set(child, [link]);
    }
  }
  // Start at the signals and mark only branches that lead to them. Reuse
  // one path object per source so the copies also reconnect cycles.
  for (const [source, path] of paths) {
    for (const { parent, key } of incoming.get(source)!) {
      let branch = paths.get(parent);
      if (branch === undefined) {
        branch = Object.create(null) as Paths;
        paths.set(parent, branch);
      }
      if (typeof branch !== 'number') branch[key] = path;
    }
  }
  return values.map(value => (isObject(value) ? paths.get(value) : undefined));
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

// One copier per instance and direction. Public and private stores can point
// to the same branch. Each client needs its own copies of those branches.
export function createSignalCopier(
  owners?: AbortSignal[],
  { legacy = false }: { legacy?: boolean } = {},
): (value: unknown, paths: SignalPaths) => unknown {
  // A deduplicated snapshot can reuse one object for different owners.
  // Genuine aliases share both the source and its signal paths.
  const copies = new WeakMap<object, WeakMap<Paths, object>>();
  const stack: { source: object; copy: object; paths: Paths }[] = [];
  function replace(source: unknown, path: SignalPaths): unknown {
    if (typeof path === 'number') {
      if (legacy && !placeholder(source)) return source;
      return owners ? (owners[path] ?? source) : {};
    }
    if (!isObject(source) || !isObject(path)) return source;
    let byPath = copies.get(source);
    if (!byPath) {
      byPath = new WeakMap();
      copies.set(source, byPath);
    }
    const existing = byPath.get(path);
    if (existing) return existing;
    const copy = emptyCopy(source);
    byPath.set(path, copy);
    stack.push({ source, copy, paths: path });
    return copy;
  }
  return (value, paths) => {
    const result = replace(value, paths);
    while (stack.length) {
      const { source, copy, paths } = stack.pop()!;
      for (const key of enumerableKeys(source)) {
        const child = Reflect.get(source, key);
        Object.defineProperty(copy, key, {
          value: Object.hasOwn(paths, key)
            ? replace(child, paths[key]!)
            : child,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return result;
  };
}
