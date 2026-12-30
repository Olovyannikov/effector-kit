import { shallowRef, watchSyncEffect, type ShallowRef } from 'vue';

/**
 * Report every run of a selector, even when its result does not change.
 * A run after unmount means that the component is still subscribed.
 */
export function useCountedSelector<T>(
  read: () => T,
  onRun: () => void,
): Readonly<ShallowRef<T>> {
  const result = shallowRef(read());

  watchSyncEffect(() => {
    onRun();
    result.value = read();
  });

  return result;
}
