// Compile-only checks. The invalid calls below must never run.
import {
  createEvent,
  createStore,
  createEffect,
  sample,
  type Event,
  type Store,
} from 'effector';
import { model, spawn, type Context } from '../../lib';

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
const _n: Event<number> = row.outputs.uploaded;
const _output: Event<{ id: string; payload: number }> =
  Uploads.outputs.uploaded;
// @ts-expect-error an input event is not a local effect
spawn(Uploads.rename);
// @ts-expect-error a derived event is not a local effect
spawn(Uploads.outputs.uploaded);
// @ts-expect-error a regular effect lacks reference to the model
spawn(createEffect(async (p: number) => p));
// @ts-expect-error create params and effect input differ
spawn(Other.uploadFx);
// @ts-expect-error wrong payload mapper
spawn(Other.uploadFx, { payload: file => ({ title: file.id.length }) });
// @ts-expect-error outgoing event is read-only
sample({ clock: createEvent<number>(), target: row.outputs.uploaded });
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

// @ts-expect-error spawn only accepts a model effect
spawn(Uploads, () => undefined);
// @ts-expect-error a handler cannot replace the options object
spawn(Uploads.uploadFx, () => undefined);

// @ts-expect-error a creation payload is required
Uploads.instances.create({ id: 'missing' });
// @ts-expect-error a multi-address call still requires a string payload
Uploads.rename({ id: ['a', 'b'], payload: 1 });
// @ts-expect-error no unknown fields on the bound instance
row.save('bad');
// @ts-expect-error the bound namespace is also reserved
model(() => ({ instance: createEvent() }));

// Inline fields must infer the same defaults as units declared in a local variable.
const Inline = model(() => ({
  clear: createEvent(),
  Child: model(() => ({ reset: createEvent() })),
  Named: model((_ctx: Context<string>) => ({ rename: createEvent<string>() })),
}));
const parent = Inline.instances.at('p');
parent.clear();
// @ts-expect-error a parameterless command must not accept a string
parent.clear('unexpected');
parent.instance.models.Child.instances.create({ id: 'c' });
parent.instance.models.Child.instances.at('c').reset();
// @ts-expect-error parameterless child commands also retain void
parent.instance.models.Child.instances.at('c').reset(123);
parent.instance.models.Named.instances.create({ id: 'n', payload: 'Name' });
// @ts-expect-error explicitly typed creation data remains required
parent.instance.models.Named.instances.create({ id: 'n' });

const _ids: Promise<string[]> = Uploads.instances.addFx({
  payload: { id: '1', name: 'file' },
});
Uploads.instances.addFx([{ payload: { id: '1', name: 'file' } }]);
row.instance.create({ id: '2', name: 'updated' });
row.instance.reset();
row.instance.delete();
Uploads.instances.resetAll();
// @ts-expect-error a targeted reset needs an address
Uploads.instances.reset();
Uploads.instances.reset(['a', 'b']);
Uploads.instances.created.map(({ state }) => state.title.toUpperCase());
const WithoutInput = model(({ reset }) => ({
  value: createStore(0).reset(reset),
}));
WithoutInput.instances.at('x').instance.create();
WithoutInput.instances.addFx();
WithoutInput.instances.addFx([{}, {}]);
const Maybe = model((_ctx: Context<string | undefined>) => ({}));
Maybe.instances.addFx();
Maybe.instances.addFx({});
Maybe.instances.create({ id: 'x' });
Maybe.instances.at('x').instance.create();
// @ts-expect-error addFx requires a creation payload
Uploads.instances.addFx();
// @ts-expect-error missing payload in batch
Uploads.instances.addFx([{}]);
// @ts-expect-error the id is generated
Uploads.instances.addFx({ id: 'x', payload: { id: 'x', name: '' } });
// @ts-expect-error a bound creation still requires the payload
row.instance.create();
// @ts-expect-error a void context accepts no data
WithoutInput.instances.addFx({ payload: 123 });
// @ts-expect-error a bare array is not a single payload
model((_ctx: Context<string[]>) => ({})).instances.addFx(['a', 'b']);
