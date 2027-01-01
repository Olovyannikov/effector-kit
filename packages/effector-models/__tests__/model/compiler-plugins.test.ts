import { transformSync as babel } from '@babel/core';
import { transformSync as swc } from '@swc/core';
import * as effector from 'effector';
import {
  allSettled,
  fork,
  serialize,
  type EventCallable,
  type Store,
} from 'effector';
import { describe, expect, test, vi } from 'vitest';

import * as legacy from '../../lib/legacy';
import * as library from '../../lib';
import type { NamedModel } from '../../lib/legacy';

// Описание на JS, без имени и без sid: их должен дать плагин Effector
// с `factories`.
const source = `
import { createEvent, createStore } from 'effector';
import { model } from '@effector-tools/models';

export const Notes = model(() => {
  const titled = createEvent();
  const $title = createStore('').on(titled, (_, title) => title);
  // В интерфейс не попадает, но тоже должен сериализоваться.
  const $edits = createStore(0).on(titled, count => count + 1);

  return { title: $title, edits: $edits.map(count => count), titled };
});
`;

const legacySource = source.replace(
  '@effector-tools/models',
  '@effector-tools/models/legacy',
);
const factories = ['@effector-tools/models', '@effector-tools/models/legacy'];

const compilers = {
  babel: (code: string) =>
    babel(code, {
      filename: 'notes.js',
      babelrc: false,
      configFile: false,
      presets: [],
      plugins: [['effector/babel-plugin', { factories }]],
    })!.code!,
  swc: (code: string) =>
    swc(code, {
      filename: 'notes.js',
      swcrc: false,
      jsc: {
        parser: { syntax: 'ecmascript' },
        target: 'es2022',
        experimental: { plugins: [['@effector/swc-plugin', { factories }]] },
      },
    }).code,
};

type Fields = {
  title: Store<string>;
  edits: Store<number>;
  titled: EventCallable<string>;
};
type Notes = NamedModel<Fields>;

// Выполняет скомпилированный модуль: его импорты берутся из уже загруженных
// effector и исходников пакета. Каждый запуск — свои юниты, как в отдельном
// процессе, а effector общий, как у сервера и клиента одного приложения.
const run = <T = Notes>(
  compiler: keyof typeof compilers,
  input = legacySource,
): T => {
  const modules: Record<string, unknown> = {
    effector,
    '@effector-tools/models': library,
    '@effector-tools/models/legacy': legacy,
  };
  const body = compilers[compiler](input)
    .replace(
      /import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g,
      (_, names: string, from: string) =>
        `const {${names.replace(/\s+as\s+/g, ': ')}} = modules[${JSON.stringify(from)}];`,
    )
    .replace(/export const Notes\s*=/, 'const Notes =');

  return new Function('modules', `${body}\nreturn Notes;`)(modules) as T;
};

describe.each(Object.keys(compilers) as (keyof typeof compilers)[])(
  'плагин Effector (%s) с factories',
  compiler => {
    test('обёртка вокруг model и sid у сторов описания', () => {
      const code = compilers[compiler](source);

      expect(code).toMatch(/withFactory/);
      expect(code).toMatch(/createStore\(''\s*,\s*\{[^}]*sid:/);
    });

    test('model uses a single factory SID and an explicit name takes precedence', async () => {
      type Model = library.Model<void, Fields>;
      for (const named of [false, true]) {
        const input = named
          ? source.replace('});\n', "}, {name: 'notes'});\n")
          : source;
        const serverModel = run<Model>(compiler, input);
        const clientModel = run<Model>(compiler, input);
        const server = fork();
        await allSettled(serverModel.instances.create, {
          scope: server,
          params: { id: 'a' },
        });
        await allSettled(serverModel.titled, {
          scope: server,
          params: { id: 'a', payload: 'First' },
        });
        const values = serialize(server);
        const keys = Object.keys(values);
        expect(keys).toHaveLength(1);
        if (named) expect(keys).toEqual(['notes']);
        else expect(keys[0]).not.toContain('|');
        const client = fork({ values });
        await allSettled(clientModel.titled, {
          scope: client,
          params: { id: 'a', payload: 'Second' },
        });
        expect(client.getState(clientModel.instances.$state).a).toEqual({
          title: 'Second',
          edits: 2,
        });
      }
    });

    test('legacy, модель без имени: состояние экземпляра проходит serialize → fork({ values })', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const OnServer = run(compiler);
      const OnClient = run(compiler);
      const server = fork();

      await allSettled(OnServer.create, { scope: server, params: 'a' });
      await allSettled(OnServer.events.titled, {
        scope: server,
        params: { id: 'a', payload: 'Hi' },
      });

      const values = serialize(server);
      const client = fork({ values });

      // Обе загрузки дали одинаковые sid — как сервер и клиент.
      expect(Object.keys(values).some(sid => sid.endsWith(':ids'))).toBe(true);

      await allSettled(OnClient.events.titled, {
        scope: client,
        params: { id: 'a', payload: 'Hello' },
      });

      // Внутренний `$edits` пришёл с сервера: 1 + 1.
      expect(client.getState(OnClient.$instances).a).toEqual({
        title: 'Hello',
        edits: 2,
      });
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  },
);
