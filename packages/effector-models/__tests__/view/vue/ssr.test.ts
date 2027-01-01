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
import { defineComponent, nextTick } from 'vue';
import { expect, test } from 'vitest';

import { model, type Context } from '../../../lib';
import { useModel } from '../../../lib/view/vue';
import { expectHydrationMismatch, hydrate, render, strict } from './app';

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

    return { task };
  },
  template: `
    <li
      v-if="task"
      :data-task="id"
      :class="task.done ? 'done' : 'open'"
      @click="task.toggle()"
    >
      {{ task.text }}
    </li>
    <li v-else class="missing"></li>
  `,
});

const Project = defineComponent({
  components: { Task },
  props: { id: { type: String, required: true } },
  setup(props) {
    const project = useModel(Projects, () => props.id, strict);
    const taskIds = useUnit(
      Projects.instances.at(props.id).instance.models.Tasks.instances.$ids,
      strict,
    );

    return { project, taskIds };
  },
  template: `
    <section v-if="project" :data-project="id">
      <h2>{{ project.title }}</h2>
      <ul>
        <Task
          v-for="taskId in taskIds"
          :key="taskId"
          :project="id"
          :id="taskId"
        />
      </ul>
    </section>
    <section v-else class="missing"></section>
  `,
});

const Board = defineComponent({
  components: { Project },
  setup: () => ({ ids: useUnit(Projects.instances.$ids, strict) }),
  template: `
    <main>
      <Project v-for="id in ids" :key="id" :id="id" />
    </main>
  `,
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

test('the server renders the tree from the request scope', async () => {
  const scope = await serverScope({ p: ['one', 'two'] });
  const html = await render(scope, Board);

  expect(strip(html)).toBe(
    '<main><section data-project="p"><h2>Project p</h2><ul>' +
      '<li data-task="t0" class="open">one</li>' +
      '<li data-task="t1" class="open">two</li>' +
      '</ul></section></main>',
  );
});

test('two requests render at the same time and do not see each other', async () => {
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
    components: { Board },
    async setup() {
      const task = useModel(
        Projects.instances.at('p').instance.models.Tasks,
        't0',
        strict,
      );
      if (++entered === 2) release();
      await ready;

      return { task };
    },
    template: `
      <article>
        <header>{{ task?.text }}</header>
        <Board />
      </article>
    `,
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

test('client: activate before mounting, hydration matches, a click changes the row', async () => {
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

test('without activate Vue reports a hydration mismatch', async () => {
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

test('server state snapshot', async () => {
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
