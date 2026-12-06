import {
  attach,
  createEffect,
  createEvent,
  createStore,
  sample,
  scopeBind,
} from 'effector';
import { model } from '@effector-tools/models';
import { downloadFx } from '../api';

/** How the last download ended; `idle` — it has not ended yet. */
export type FileStatus = 'idle' | 'done' | 'cancelled' | 'failed';

// One file with its own download. Everything it needs is inside: the state,
// the request and the rules. Outside there is only what the function returns.
export const File = model(({ removed }) => {
  const described = createEvent<{ name: string; size: number }>();
  const start = createEvent();
  const cancel = createEvent();
  const progressed = createEvent<number>();

  const $name = createStore('').on(described, (_, file) => file.name);
  /** Bytes. */
  const $size = createStore(0).on(described, (_, file) => file.size);
  /** Bytes received so far. */
  const $loaded = createStore(0);
  const $status = createStore<FileStatus>('idle');
  // The request on the way; `null` — the file is not being downloaded.
  const $request = createStore<AbortController | null>(null, {
    serialize: 'ignore',
  });

  const requestFx = attach({
    source: { name: $name, size: $size },
    effect: ({ name, size }, { signal }: AbortController) =>
      downloadFx({
        name,
        size,
        signal,
        // The request calls back from a timer, outside of effector.
        onProgress: scopeBind(progressed, { safe: true }),
      }),
  });
  // A controller of a request is a resource: it is made in an effect, not in a
  // `sample`, whose functions stay pure.
  const openRequestFx = createEffect(() => new AbortController());
  const abortFx = createEffect((request: AbortController) => request.abort());

  // A file has at most one request, and a downloaded file is not downloaded again.
  sample({
    clock: start,
    source: { request: $request, status: $status },
    filter: ({ request, status }) => request === null && status !== 'done',
    target: openRequestFx,
  });

  const started = openRequestFx.doneData;

  sample({ clock: started, target: requestFx });

  // Cancelled by hand or together with the file. What was received stays.
  const aborted = sample({
    clock: [cancel, removed],
    source: $request,
    filter: Boolean,
  });

  sample({ clock: aborted, target: abortFx });

  // The answer of a request that was aborted or replaced is thrown away.
  const settled = sample({
    clock: requestFx.finally,
    source: $request,
    filter: (request, { params }) => request === params,
    fn: (_, { status }): FileStatus => (status === 'done' ? 'done' : 'failed'),
  });

  $request.on(started, (_, request) => request).reset(aborted, settled);
  $status
    .on(started, () => 'idle')
    .on(aborted, () => 'cancelled')
    .on(settled, (_, status) => status);
  // A new attempt starts from zero.
  $loaded.on(started, () => 0);

  sample({
    clock: progressed,
    source: $request,
    filter: request => request !== null,
    fn: (_, loaded) => loaded,
    target: $loaded,
  });

  return {
    name: $name,
    size: $size,
    loaded: $loaded,
    status: $status,
    loading: $request.map(request => request !== null),
    described,
    start,
    cancel,
  };
});
