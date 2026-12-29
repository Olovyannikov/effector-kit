// Run twice in an empty consumer so Solid resolves the server and browser
// builds independently. All adapters use the same serialized data.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  allSettled,
  createEvent,
  createStore,
  fork,
  serialize,
} from 'effector';
import { model } from '@effector-tools/models';

const client = process.argv[2] === 'client';
if (client) {
  const { window } = new JSDOM('<main></main>', { url: 'http://localhost/' });
  for (const key of [
    'window',
    'document',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Node',
    'Event',
    'MouseEvent',
  ])
    globalThis[key] = window[key];
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
}

const Items = model(
  { n: 0 },
  { inc: s => ({ n: s.n + 1 }) },
  { name: 'items' },
);
const Jobs = model(
  () => {
    const inc = createEvent();
    return { inc, n: createStore(0).on(inc, n => n + 1) };
  },
  { name: 'jobs' },
);
const opts = { forceScope: true };
const wire = client ? JSON.parse(readFileSync('ssr.json', 'utf8')) : {};
const server = fork();
if (!client) {
  for (const source of [Items, Jobs]) {
    await allSettled(source.instances.create, {
      scope: server,
      params: { id: 'a' },
    });
    await allSettled(source.inc, { scope: server, params: { id: 'a' } });
  }
  wire.values = serialize(server);
}

for (const ui of ['react', 'solid', 'vue']) {
  const { useModel } = await import('@effector-tools/models/' + ui);
  const scope = client ? fork({ values: wire.values }) : server;
  const root = client && document.querySelector('main');
  if (client) {
    await allSettled(Jobs.instances.activate, { scope });
    root.innerHTML = wire[ui];
  }
  const before = root && root.firstChild;
  let dispose, send;
  function bind(read) {
    const item = useModel(Items, 'a', opts),
      job = useModel(Jobs, 'a', opts);
    send = () => {
      read(item).inc();
      read(job).inc();
    };
    return () => read(item).n + '/' + read(job).n;
  }
  if (ui === 'react') {
    const { createElement: h, act } = await import('react');
    const { Provider } = await import('effector-react');
    const app = h(
      Provider,
      { value: scope },
      h(function Row() {
        return h('span', null, bind(value => value)());
      }),
    );
    if (client) {
      const { hydrateRoot } = await import('react-dom/client');
      let mounted;
      await act(async () => {
        mounted = hydrateRoot(root, app);
      });
      await act(async () => send());
      dispose = () => act(() => mounted.unmount());
    } else wire[ui] = (await import('react-dom/server')).renderToString(app);
  } else if (ui === 'vue') {
    const { createSSRApp, h, nextTick } = await import('vue');
    const { EffectorScopePlugin } = await import('effector-vue/composition');
    const app = createSSRApp({
      setup() {
        const text = bind(value => value.value);
        return () => h('span', text());
      },
    });
    app.use(EffectorScopePlugin({ scope }));
    if (client) {
      app.mount(root);
      send();
      await nextTick();
      dispose = () => app.unmount();
    } else
      wire[ui] = await (
        await import('vue/server-renderer')
      ).renderToString(app);
  } else {
    const { createComponent } = await import('solid-js');
    const web = await import('solid-js/web');
    const { Provider } = await import('effector-solid');
    const tree = () =>
      createComponent(Provider, {
        value: scope,
        get children() {
          const text = bind(value => value());
          if (!client)
            return web.ssr(
              ['<span', '>', '</span>'],
              web.ssrHydrationKey(),
              text(),
            );
          const node = web.getNextElement(() => document.createElement('span'));
          web.insert(node, text);
          return node;
        },
      });
    if (client) {
      // The bootstrap normally installed by Solid’s hydration script.
      globalThis._$HY = { events: [], completed: new WeakSet() };
      dispose = web.hydrate(tree, root);
      send();
    } else wire[ui] = web.renderToString(tree);
  }
  if (client) {
    assert.equal(root.firstChild, before, ui + ' replaced server markup');
    assert.equal(root.textContent, '2/2', ui);
    for (const source of [Items, Jobs]) {
      assert.equal(scope.getState(source.instances.$state).a.n, 2);
      assert.deepEqual(source.instances.$state.getState(), {});
    }
    await dispose();
    console.log(ui + ' hydration ok');
  } else assert.match(wire[ui], />1\/1<\/span>/);
}
if (!client) writeFileSync('ssr.json', JSON.stringify(wire));
