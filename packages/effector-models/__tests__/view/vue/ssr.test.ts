/** @vitest-environment jsdom */

import {
  allSettled,
  createEvent,
  createStore,
  fork,
  serialize,
  type Scope,
} from 'effector';
import { useUnit } from 'effector-vue/composition';
import { defineComponent, h, nextTick } from 'vue';
import { expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { expectHydrationMismatch, hydrate, render } from './app';

const Projects = model(
  ({ created }: Context<string>) => {
    const rename = createEvent<string>();
    const $title = createStore('')
      .on(created, (_, title) => title)
      .on(rename, (_, title) => title);
    const Tasks = model(({ created }: Context<string>) => {
      const toggle = createEvent();
      const $text = createStore('').on(created, (_, text) => text);
      const $done = createStore(false).on(toggle, done => !done);

      return { text: $text, done: $done, toggle };
    });

    return { title: $title, rename, Tasks };
  },
  { name: 'vue-ssr-projects' },
);

// Without a provider, strict mode throws instead of reading the global state.
const strict = { forceScope: true };

const Task = defineComponent({
  props: {
    project: { type: String, required: true },
    id: { type: String, required: true },
  },
  setup(props) {
    const task = useModel(
      Projects.instances.at(props.project).instance.models.Tasks,
      () => props.id,
      strict,
    );

    return () =>
      task.value === null
        ? h('li', { class: 'missing' })
        : h(
            'li',
            {
              'data-task': props.id,
              class: task.value.done ? 'done' : 'open',
              onClick: () => task.value!.toggle(),
            },
            task.value.text,
          );
  },
});

const Project = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    const project = useModel(Projects, () => props.id, strict);
    const taskIds = useUnit(
      Projects.instances.at(props.id).instance.models.Tasks.instances.$ids,
      strict,
    );

    return () =>
      project.value === null
        ? h('section', { class: 'missing' })
        : h('section', { 'data-project': props.id }, [
            h('h2', project.value.title),
            h(
              'ul',
              taskIds.value.map(id =>
                h(Task, { key: id, project: props.id, id }),
              ),
            ),
          ]);
  },
});

const Board = defineComponent({
  setup() {
    const ids = useUnit(Projects.instances.$ids, strict);

    return () =>
      h(
        'main',
        ids.value.map(id => h(Project, { key: id, id })),
      );
  },
});

async function serverScope(titles: Record<string, string[]>): Promise<Scope> {
  const scope = fork();

  for (const [project, tasks] of Object.entries(titles)) {
    await allSettled(Projects.instances.create, {
      scope,
      params: { id: project, payload: `Project ${project}` },
    });
    await allSettled(
      Projects.instances.at(project).instance.models.Tasks.instances.create,
      {
        scope,
        params: tasks.map((text, index) => ({
          id: `t${index}`,
          payload: text,
        })),
      },
    );
  }

  return scope;
}

const strip = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

test('сервер рисует дерево из scope запроса', async () => {
  const scope = await serverScope({ p: ['one', 'two'] });
  const html = await render(scope, Board);

  expect(strip(html)).toBe(
    '<main><section data-project="p"><h2>Project p</h2><ul>' +
      '<li data-task="t0" class="open">one</li>' +
      '<li data-task="t1" class="open">two</li>' +
      '</ul></section></main>',
  );
});

test('два запроса рисуются одновременно и не видят данных друг друга', async () => {
  const [first, second] = await Promise.all([
    serverScope({ p: ['alpha'] }),
    serverScope({ p: ['beta', 'gamma'] }),
  ]);
  // Let both requests enter setup before either renders the nested list.
  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  let entered = 0;
  const Request = defineComponent({
    async setup() {
      const task = useModel(
        Projects.instances.at('p').instance.models.Tasks,
        't0',
        strict,
      );
      if (++entered === 2) release();
      await ready;
      return () => h('article', [h('header', task.value?.text), h(Board)]);
    },
  });
  const [one, two] = await Promise.all([
    render(first, Request),
    render(second, Request),
  ]);
  expect(one).toContain('<header>alpha</header>');
  expect(two).toContain('<header>beta</header>');

  expect(one).toContain('class="open">alpha</li>');
  expect(strip(one)).not.toContain('beta');
  expect(two).toContain('class="open">beta</li>');
  expect(strip(two)).toContain('gamma');
  expect(strip(two)).not.toContain('alpha');
});

test('клиент: activate до монтирования, гидрация без расхождений, клик меняет строку', async () => {
  const server = await serverScope({ p: ['one', 'two'] });
  const html = await render(server, Board);
  const values = JSON.parse(JSON.stringify(serialize(server)));
  const client = fork({ values });

  await allSettled(Projects.instances.activate, { scope: client });

  const el = hydrate(client, Board, html);

  await nextTick();
  expect(strip(el.innerHTML)).toBe(strip(html));

  el.querySelector<HTMLElement>('[data-task="t1"]')!.click();
  await nextTick();

  expect(el.querySelector('[data-task="t1"]')!.className).toBe('done');
  expect(el.querySelector('[data-task="t0"]')!.className).toBe('open');

  expect(
    server.getState(
      Projects.instances.at('p').instance.models.Tasks.instances.$state,
    ).t1?.done,
  ).toBe(false);
});

test('без activate Vue сообщает о расхождении при гидрации', async () => {
  const server = await serverScope({ p: ['one'] });
  const html = await render(server, Board);
  const client = fork({
    values: JSON.parse(JSON.stringify(serialize(server))),
  });
  const el = hydrate(client, Board, html);

  await nextTick();

  expect(strip(el.innerHTML)).toBe('<main></main>');
  expectHydrationMismatch();
});

test('снимок состояния с сервера', async () => {
  const server = await serverScope({ p: ['one'] });

  await allSettled(
    Projects.instances.at('p').instance.models.Tasks.instances.at('t0').toggle,
    {
      scope: server,
    },
  );

  expect(JSON.parse(JSON.stringify(serialize(server)))).toMatchInlineSnapshot(`
    {
      "vue-ssr-projects": {
        "ids": [
          "p",
        ],
        "instances": {
          "p": {
            "children": {
              "Tasks": {
                "ids": [
                  "t0",
                ],
                "instances": {
                  "t0": {
                    "private": {},
                    "state": {
                      "done": true,
                      "text": "one",
                    },
                  },
                },
              },
            },
            "private": {},
            "state": {
              "title": "Project p",
            },
          },
        },
      },
    }
  `);
});
