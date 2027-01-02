import {
  onMounted,
  onUpdated,
  shallowRef,
  watchSyncEffect,
  type ShallowRef,
} from 'vue';

/**
 * Measure a length and report every read, even when the result does not change.
 * A read after unmount means that the component is still subscribed.
 */
export function useCountedLength(
  read: () => number,
  onRead: () => void,
): Readonly<ShallowRef<number>> {
  const length = shallowRef(0);

  watchSyncEffect(() => {
    onRead();
    length.value = read();
  });

  return length;
}

/** Report the first render of the component and every update after it. */
export function useRenderCount(onRender: () => void): void {
  onMounted(onRender);
  onUpdated(onRender);
}
