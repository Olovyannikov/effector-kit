export type Kind = 'model' | 'store' | 'command' | 'effect' | 'output';
export type Schema = Map<string, Kind>;

export function isCommand(kind: Kind | undefined): boolean {
  return kind === 'command' || kind === 'effect';
}

// These property reads are protocol probes even before the first instance.
export const protocolKeys = ['then', 'toJSON', '@@unitShape'] as const;
export const modelKeys = ['instance', 'instances'] as const;
const functionalKeys = [...modelKeys, ...protocolKeys, 'outputs'] as const;
export function reservedField(key: string): boolean {
  return functionalKeys.some(name => key === name);
}
