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

import * as library from '../lib';
import type { NamedModel } from '../lib';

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

const factories = ['@effector-tools/models'];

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

type Notes = NamedModel<{
  title: Store<string>;
  edits: Store<number>;
  titled: EventCallable<string>;
}>;

// Выполняет скомпилированный модуль: его импорты берутся из уже загруженных
// effector и исходников пакета. Каждый запуск — свои юниты, как в отдельном
// процессе, а effector общий, как у сервера и клиента одного приложения.
const run = (compiler: keyof typeof compilers): Notes => {
  const modules: Record<string, unknown> = {
    effector,
    '@effector-tools/models': library,
  };
  const body = compilers[compiler](source)
    .replace(
      /import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["'];?/g,
      (_, names: string, from: string) =>
        `const {${names.replace(/\s+as\s+/g, ': ')}} = modules[${JSON.stringify(from)}];`,
    )
    .replace(/export const Notes\s*=/, 'const Notes =');

  return new Function('modules', `${body}\nreturn Notes;`)(modules) as Notes;
};

describe.each(Object.keys(compilers) as (keyof typeof compilers)[])(
  'плагин Effector (%s) с factories',
  compiler => {
    test('обёртка вокруг model и sid у сторов описания', () => {
      const code = compilers[compiler](source);

      expect(code).toMatch(/withFactory/);
      expect(code).toMatch(/createStore\(''\s*,\s*\{[^}]*sid:/);
    });

    test('модель без имени: состояние экземпляра проходит serialize → fork({ values })', async () => {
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
