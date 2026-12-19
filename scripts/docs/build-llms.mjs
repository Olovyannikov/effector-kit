// Builds the files for AI agents into `docs/public`:
//   llms.txt       — a short index with links (https://llmstxt.org)
//   llms-full.txt  — current documentation without historical examples in one file
//   skills/        — the agent skill, so it can be downloaded from the site
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(root, 'docs/public');
const site = (
  process.env.DOCS_SITE ?? 'https://olovyannikov.github.io/effector-kit'
).replace(/\/$/, '');
const repository = 'https://github.com/Olovyannikov/effector-kit';

const pages = [
  {
    file: 'docs/guide/models.md',
    url: `${site}/guide/models`,
    title: 'Models',
    about:
      'the main form: a model, its instances, effects that own an instance, nesting, limits, tests and SSR',
  },
  {
    file: 'docs/guide/collections.md',
    url: `${site}/guide/collections`,
    title: 'Collections',
    about:
      'the add-on for plain data: when to use it, reducers, relations, lenses, computed values, aliases, hooks',
  },
  {
    file: 'docs/guide/api.md',
    url: `${site}/guide/api`,
    title: 'API reference: models',
    about:
      'every export of @effector-tools/models: signatures, payloads, edge cases',
  },
  {
    file: 'docs/guide/todo-tutorial.md',
    url: `${site}/guide/todo-tutorial`,
    title: 'Tutorial: a todo list',
    about: 'a todo list with subtasks, step by step',
  },
  {
    file: 'docs/guide/forms.md',
    url: `${site}/guide/forms`,
    title: 'Forms',
    about:
      '@effector-tools/forms: fields, validation, lists of rows, React hooks',
  },
  {
    file: 'docs/guide/forms-api.md',
    url: `${site}/guide/forms-api`,
    title: 'API reference: forms',
    about:
      'every export of @effector-tools/forms: config, units, state, hooks, types',
  },
  {
    file: 'docs/guide/forms-tutorial.md',
    url: `${site}/guide/forms-tutorial`,
    title: 'Tutorial: an order form',
    about: 'a form with rules, sending, a server error and a list, step by step',
  },
  {
    file: 'docs/guide/lenses.md',
    url: `${site}/guide/lenses`,
    title: 'Tutorial: lenses',
    about: 'selections of instances with lens: reading, writing, composition',
  },
  {
    file: 'docs/guide/recipes.md',
    url: `${site}/guide/recipes`,
    title: 'Recipes',
    about:
      'loading data (plain effect, Farfetched, effector-refetch), created, rollback, persistence, drag and drop',
  },
  {
    file: 'docs/guide/design.md',
    url: `${site}/guide/design`,
    title: 'How it works: concepts and decisions',
    about:
      'why the models are built this way: normalized state, facts, relations, lenses',
  },
  {
    file: 'docs/guide/agents.md',
    url: `${site}/guide/agents`,
    title: 'Working with AI agents',
    about: 'the skill, these files and what to check after an agent',
  },
];

const summary =
  'Models for Effector: a model is Effector units that belong together by meaning, ' +
  'described once by a function and created at run time — every instance gets its ' +
  'own units and lives under an id. Collections are an add-on for plain data: values ' +
  'without units per instance, with relations (child, ref, union), lenses and aliases. ' +
  'Use model.instances for lifecycle operations and spawn for temporary instances.';

// Turns a documentation page into plain Markdown an agent can read on its own.
function clean(markdown) {
  return (
    markdown
      // Legacy fragment aliases are only useful on the site.
      .replace(/^<a id="[^"]+"><\/a>\n?/gm, '')
      // Vue components of the site.
      .replace(/^<Demo\b[^\n]*\/>\n?/gm, '')
      // VitePress containers: keep the text, drop the fences.
      .replace(/^:::[^\n]*\n?/gm, '')
      // Heading anchors: `## Title {#id}`.
      .replace(/^(#{1,6} [^\n]*?)\s*\{#[^}]+\}$/gm, '$1')
      // Relative links become absolute: the pages live in `guide/`.
      .replace(
        /\]\((\.\.?)\/([^)#\s]*)(#[^)\s]*)?\)/g,
        (_, dots, path, hash = '') =>
          `](${site}/${dots === '..' ? '' : 'guide/'}${path}${hash})`,
      )
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

const index = [
  '# @effector-tools/models',
  '',
  `> ${summary}`,
  '',
  'Install: `pnpm add @effector-tools/models effector` (plus `effector-react react` for the hooks).',
  'Entry points: `@effector-tools/models`, `/react`, `/solid` and `/vue`. The 0.12 core lives under `/legacy`.',
  '',
  '## Docs',
  '',
  ...pages.map(page => `- [${page.title}](${page.url}): ${page.about}`),
  '',
  '## For agents',
  '',
  `- [llms-full.txt](${site}/llms-full.txt): current guides and reference in one file`,
  `- [Skill for models](${site}/skills/effector-models/SKILL.md): rules, API cheat sheet and common mistakes`,
  `- [Skill for forms](${site}/skills/effector-forms/SKILL.md): the same for @effector-tools/forms`,
  '',
  '## Migration and history',
  '',
  `- [Upgrade from 0.12](${site}/guide/migration-0-13)`,
  `- [Migrating from @effector-kit/models](${site}/guide/from-effector-kit)`,
  `- [Changelog](${repository}/blob/main/packages/effector-models/CHANGELOG.md)`,
  '',
  '## Source',
  '',
  `- [Repository](${repository})`,
  `- [Examples](${repository}/tree/main/apps): complete applications with tests`,
  '',
].join('\n');

const full = [
  '# @effector-tools/models',
  '',
  `> ${summary}`,
  '',
  ...pages.flatMap(page => [
    '---',
    '',
    `Source: ${page.url}`,
    '',
    clean(readFileSync(join(root, page.file), 'utf8')),
    '',
  ]),
].join('\n');

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'llms.txt'), index);
writeFileSync(join(outDir, 'llms-full.txt'), full);

rmSync(join(outDir, 'skills'), { recursive: true, force: true });
cpSync(join(root, 'skills'), join(outDir, 'skills'), { recursive: true });

console.log(
  `Built llms.txt (${index.length} chars), llms-full.txt (${full.length} chars) and skills into docs/public`,
);
