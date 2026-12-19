import {
  attach,
  createEffect,
  createEvent,
  createStore,
  sample,
  scopeBind,
} from 'effector';
import { model, type Context } from '@effector-tools/models';
import { downloadFx } from '../api';

/** How the last download ended; `idle` — it has not ended yet. */
export type FileStatus = 'idle' | 'done' | 'cancelled' | 'failed';

// One file with its own download. Everything it needs is inside: the state,
// the request and the rules. Outside there is only what the function returns.
function describeFile({
  created,
  deleted,
}: Context<{ name: string; size: number }>) {
  const start = createEvent();
  const cancel = createEvent();
  /** Progress of a request; the request says which attempt it belongs to. */
  const progressed = createEvent<{
    request: AbortController;
    loaded: number;
  }>();

  const $name = createStore('').on(created, (_, file) => file.name);
  /** Bytes. */
  const $size = createStore(0).on(created, (_, file) => file.size);
  /** Bytes received so far. */
  const $loaded = createStore(0);
  const $status = createStore<FileStatus>('idle');
  // The request on the way; `null` — the file is not being downloaded.
  const $request = createStore<AbortController | null>(null, {
    serialize: 'ignore',
  });

  const requestFx = attach({
    source: { name: $name, size: $size },
    effect: ({ name, size }, request: AbortController) => {
      // The request calls back from a timer, outside of effector.
      const report = scopeBind(progressed, { safe: true });

      return downloadFx({
        name,
        size,
        signal: request.signal,
        onProgress: loaded => report({ request, loaded }),
      });
    },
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
    clock: [cancel, deleted],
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

  // Only the request on the way moves the progress: a late callback of an
  // aborted attempt does not write into the next one.
  sample({
    clock: progressed,
    source: $request,
    filter: (current, { request }) => current === request,
    fn: (_, { loaded }) => loaded,
    target: $loaded,
  });

  return {
    name: $name,
    size: $size,
    loaded: $loaded,
    status: $status,
    loading: $request.map(request => request !== null),
    start,
    cancel,
  };
}

export const Files = model(describeFile, { name: 'files' });
