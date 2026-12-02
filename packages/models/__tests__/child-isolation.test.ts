import { allSettled, createEvent, fork, sample, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  child,
  contract,
  define,
  model,
  type TBoolean,
  type TString,
} from '../lib';

function createTodoModel() {
  const subtaskModel = model({
    contract: contract({
      title: define.store(define.schema<TString>(), ''),
      completed: define.store(define.schema<TBoolean>(), false),
    })(),
    fn: ({ title, completed }) => ({ title, completed }),
  });

  return model({
    contract: contract({
      title: define.store(define.schema<TString>(), ''),
    })(),
    fn: ({ title }) => {
      const subtasks = child(subtaskModel);
      const addSubtask = createEvent<{
        id: string;
        data: { title: string; completed: boolean };
      }>();
      const removeSubtask = createEvent<string>();
      const removeCompleted = createEvent<void>();

      sample({ clock: addSubtask, target: subtasks.create });
      sample({ clock: removeSubtask, target: subtasks.delete });
      sample({
        clock: removeCompleted,
        target: subtasks.lens.where(entity => entity.completed).delete(),
      });

      return { title, subtasks, addSubtask, removeSubtask, removeCompleted };
    },
  });
}

type TodoModel = ReturnType<typeof createTodoModel>;

function childIds(scope: Scope, todoModel: TodoModel, id: string): string[] {
  const instance = scope.getState(todoModel.$instances)[id] as any;
  const children = Object.values(instance?.['~children'] ?? {})[0] ?? {};

  return Object.keys(children as object);
}

async function seed(todoModel: TodoModel) {
  const scope = fork();

  await allSettled(todoModel.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A' } },
      { id: 'b', data: { title: 'B' } },
    ],
  });

  const add = (parent: string, id: string, completed = false) =>
    allSettled(todoModel.lens.ids(parent).addSubtask.target(), {
      scope,
      params: { id, data: { title: id, completed } },
    });

  await add('a', 'a1');
  await add('a', 'a2', true);
  await add('b', 'b1', true);

  return scope;
}

describe('child collections stay isolated per parent', () => {
  test('child.delete does not pull children of another parent', async () => {
    const todoModel = createTodoModel();
    const scope = await seed(todoModel);

    await allSettled(todoModel.lens.ids('a').removeSubtask.target(), {
      scope,
      params: 'a2',
    });

    expect(childIds(scope, todoModel, 'a')).toEqual(['a1']);
    expect(childIds(scope, todoModel, 'b')).toEqual(['b1']);
  });

  test('child lens where().delete() does not pull children of another parent', async () => {
    const todoModel = createTodoModel();
    const scope = await seed(todoModel);

    await allSettled(todoModel.lens.ids('a').removeCompleted.target(), {
      scope,
    });

    expect(childIds(scope, todoModel, 'a')).toEqual(['a1']);
    expect(childIds(scope, todoModel, 'b')).toEqual(['b1']);
  });
});

describe('child lens selected through a parent lens', () => {
  function createListModel() {
    const itemModel = model({
      contract: contract({
        title: define.store(define.schema<TString>(), ''),
        completed: define.store(define.schema<TBoolean>(), false),
      })(),
      fn: ({ title, completed }) => {
        const complete = createEvent<void>();

        sample({ clock: complete, fn: () => true, target: completed });

        return { title, completed, complete };
      },
    });

    return model({
      contract: contract({
        title: define.store(define.schema<TString>(), ''),
      })(),
      fn: ({ title }) => {
        const items = child(itemModel);
        const addItem = createEvent<string>();

        sample({
          clock: addItem,
          fn: id => ({ id, data: { title: id, completed: false } }),
          target: items.create,
        });

        return { title, items, addItem };
      },
    });
  }

  async function seedList() {
    const listModel = createListModel();
    const scope = fork();

    await allSettled(listModel.create, {
      scope,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B' } },
      ],
    });

    for (const [parent, id] of [
      ['a', 'x'],
      ['a', 'y'],
      ['b', 'x'],
    ] as const) {
      await allSettled(listModel.lens.ids(parent).addItem.target(), {
        scope,
        params: id,
      });
    }

    const completed = (parent: string) => {
      const instance = scope.getState(listModel.$instances)[parent] as any;
      const children = Object.values(instance['~children'])[0] as Record<
        string,
        { completed: boolean }
      >;

      return Object.entries(children)
        .filter(([, item]) => item.completed)
        .map(([id]) => id);
    };

    return { listModel, scope, completed };
  }

  test('ids() matches children by their own id', async () => {
    const { listModel, scope, completed } = await seedList();

    await allSettled(listModel.lens.ids('a').items.ids('x').complete.target(), {
      scope,
    });

    expect(completed('a')).toEqual(['x']);
    expect(completed('b')).toEqual([]);
  });

  test('where() receives the own id of a child', async () => {
    const { listModel, scope, completed } = await seedList();

    await allSettled(
      listModel.lens
        .ids('a')
        .items.where(item => item.id === 'y')
        .complete.target(),
      { scope },
    );

    expect(completed('a')).toEqual(['y']);
    expect(completed('b')).toEqual([]);
  });
});
