// Builds the files for AI agents into `docs/public`:
//   llms.txt       — a short index with links (https://llmstxt.org)
//   llms-full.txt  — the whole documentation of keyed models in one file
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
    file: 'docs/guide/keyed-models.md',
    url: `${site}/guide/keyed-models`,
    title: 'Keyed models',
    about: 'the reference: model, relations, aliases, React hooks, tests and SSR',
  },
  {
    file: 'docs/guide/keyed-tutorial.md',
    url: `${site}/guide/keyed-tutorial`,
    title: 'Tutorial: a todo list',
    about: 'a todo list with subtasks, step by step',
  },
  {
    file: 'docs/guide/forms.md',
    url: `${site}/guide/forms`,
    title: 'Forms',
    about:
      '@olovyannikov/effector-forms: fields, validation, lists of rows, React hooks',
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
    file: 'docs/guide/design.md',
    url: `${site}/guide/design`,
    title: 'How it works: concepts and decisions',
    about:
      'why the models are built this way: normalized state, facts, relations, lenses',
  },
  {
    file: 'docs/guide/keyed-migration.md',
    url: `${site}/guide/keyed-migration`,
    title: 'Migrating from @effector-kit/models',
    about: 'how the concepts of the old runtime map to keyed models',
  },
  {
    file: 'docs/guide/agents.md',
    url: `${site}/guide/agents`,
    title: 'Working with AI agents',
    about: 'the skill, these files and what to check after an agent',
  },
  {
    file: 'packages/effector-models/CHANGELOG.md',
    url: `${repository}/blob/main/packages/effector-models/CHANGELOG.md`,
    title: 'Changelog',
    about: 'what changed in every version',
  },
];

const summary =
  'Keyed models for Effector: a model is a collection of instances addressed by id. ' +
  'An instance is plain immutable data, an instance event is a pure reducer. ' +
  'Relations (child, ref, union), aliases and React hooks are included; ' +
  'only the public Effector API is used.';

// Turns a documentation page into plain Markdown an agent can read on its own.
function clean(markdown) {
  return (
    markdown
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
  '# @olovyannikov/effector-models',
  '',
  `> ${summary}`,
  '',
  'Install: `pnpm add @olovyannikov/effector-models effector` (plus `effector-react react` for the hooks).',
  'Entry points: `@olovyannikov/effector-models` and `@olovyannikov/effector-models/react`.',
  '',
  '## Docs',
  '',
  ...pages.map(page => `- [${page.title}](${page.url}): ${page.about}`),
  '',
  '## For agents',
  '',
  `- [llms-full.txt](${site}/llms-full.txt): everything above in one file`,
  `- [Skill for models](${site}/skills/effector-models/SKILL.md): rules, API cheat sheet and common mistakes`,
  `- [Skill for forms](${site}/skills/effector-forms/SKILL.md): the same for @olovyannikov/effector-forms`,
  '',
  '## Source',
  '',
  `- [Repository](${repository})`,
  `- [Examples](${repository}/tree/main/apps): complete applications with tests`,
  '',
].join('\n');

const full = [
  '# @olovyannikov/effector-models',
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
