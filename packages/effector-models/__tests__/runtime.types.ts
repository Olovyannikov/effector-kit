// Compile-only checks. The invalid calls below must never run.
import {
  createEvent,
  createStore,
  createEffect,
  sample,
  type Event,
  type Store,
} from 'effector';
import { model, spawn, type Context } from '../lib';

type FileInfo = { id: string; name: string };
const Uploads = model(
  ({ created }: Context<FileInfo>) => {
    const rename = createEvent<string>();
    const uploadFx = createEffect(async (file: FileInfo) => file.name.length);
    const $title = createStore('')
      .on(created, (_, f) => f.name)
      .on(rename, (_, title) => title);
    return { rename, uploadFx, title: $title, uploaded: uploadFx.doneData };
  },
  { name: 'uploads' },
);
const row = Uploads.instances.at(createStore<string | null>(null));
const send = spawn(Uploads.uploadFx, { key: file => file.id });
const _first: Promise<number> = send({ id: 'a', name: 'test' });
const upload = spawn(Uploads, async (file, params: FileInfo) => {
  file.rename(params.name);
  return file.uploadFx(params);
});
const _second: Promise<number> = upload({ id: 'b', name: 'ok' });
const Confirm = model(() => ({ answered: createEvent<boolean>() }));
const ask = spawn(Confirm, async (dialog, _question: string) =>
  dialog.instance.once('answered'),
);
const _answer: Promise<boolean> = ask('Continue?');
const Other = model((_ctx: Context<{ title: string }>) => ({
  uploadFx: createEffect(async (file: FileInfo) => file.id),
}));
const mapped = spawn(Other.uploadFx, {
  payload: file => ({ title: file.name }),
});
const _id: Promise<string> = mapped({ id: 'c', name: 'x' });
const input = createEvent<{ id: string; payload: string }>();
sample({ clock: input, target: Uploads.rename });
const renamed = createEvent<string>();
sample({ clock: renamed, target: row.rename });
const _text: Store<string | null> = row.instance.$state.map(
  v => v?.title ?? null,
);
const _n: Event<number> = row.uploaded;
const _output: Event<{ id: string; payload: number }> = Uploads.uploaded;
// @ts-expect-error an input event is not a local effect
spawn(Uploads.rename);
// @ts-expect-error a derived event is not a local effect
spawn(Uploads.uploaded);
// @ts-expect-error a regular effect lacks reference to the model
spawn(createEffect(async (p: number) => p));
// @ts-expect-error create params and effect input differ
spawn(Other.uploadFx);
// @ts-expect-error wrong payload mapper
spawn(Other.uploadFx, { payload: file => ({ title: file.id.length }) });
// @ts-expect-error outgoing event is read-only
sample({ clock: createEvent<number>(), target: row.uploaded });
// @ts-expect-error command is addressable, not an ordinary local call
Uploads.rename('test');
// @ts-expect-error reserved
model(() => ({ instances: createEvent() }));
declare const thenable: { then: Event<void> };
// @ts-expect-error reserved for Promise assimilation
model(() => thenable);
// @ts-expect-error primitive field
model(() => ({ name: 'text' }));
// @ts-expect-error no string overload
spawn(Uploads, 'uploadFx');
// @ts-expect-error store is not callable
void Uploads.title;

// @ts-expect-error incompatible scenario params with no payload mapper
spawn(Other, async (item, p: FileInfo) => item.uploadFx(p));
const other = spawn(Other, async (item, p: FileInfo) => item.uploadFx(p), {
  payload: p => ({ title: p.name }),
});
const _result: Promise<string> = other({ id: 'c', name: 'n' });

// @ts-expect-error a creation payload is required
Uploads.instances.create({ id: 'missing' });
// @ts-expect-error a multi-address call still requires a string payload
Uploads.rename({ id: ['a', 'b'], payload: 1 });
// @ts-expect-error no unknown fields on the bound instance
row.save('bad');
// @ts-expect-error the bound namespace is also reserved
model(() => ({ instance: createEvent() }));
// @ts-expect-error an instance cannot wait for a store
spawn(Uploads, (row, _p: FileInfo) => row.instance.once('title'));
