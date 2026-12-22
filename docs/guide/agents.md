# Working with AI agents

Coding agents write better code for `@effector-tools/models` when they
are given its rules instead of guessing them from the name. There are three
ways to do that, from the most to the least convenient.

## The skill

A skill is one Markdown file with the rules of a library, an API cheat sheet,
patterns and common mistakes. The agent loads it by itself when a task
touches the library. There are two:
[`effector-models`](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-models)
and
[`effector-forms`](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-forms).

For Claude Code, put them into the project so the whole team gets them:

```bash
for skill in effector-models effector-forms; do
  mkdir -p .claude/skills/$skill
  curl -o .claude/skills/$skill/SKILL.md \
    https://olovyannikov.github.io/effector-kit/skills/$skill/SKILL.md
done
```

Use `~/.claude/skills` instead to install them for yourself in every
project. Commit the files: they are the version of the rules your project is
written against.

## llms.txt

For agents and tools without skills there are two files built from this
documentation on every deploy:

| File | Contents |
| --- | --- |
| [`llms.txt`](https://olovyannikov.github.io/effector-kit/llms.txt) | a short index with links |
| [`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt) | current guides and reference in one file |

Give `llms-full.txt` to the agent as context, or point to it from the file
with the project rules — `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`:

```md
## Effector models

Lists of instances are built on `@effector-tools/models`.
Before writing or changing such code, read
https://olovyannikov.github.io/effector-kit/llms-full.txt

- Declare root models at module scope. Declare child models inside the parent description.
- Create a model instance with `Notes.instances.create({ id, payload })`. Use `Notes.edit` for commands and `Notes.instances.deleted` for deletion facts.
- Read one model instance with `useModel(Notes, id)`. Use `spawn` for temporary instances.
- For collections use `Todos.create({ id, data })` and `Todos.events.toggled`. Listen to `Todos.deleted` and `Todos.renamed`.
- Render collection ids and subscribe per row with `useCollection(Todos, id)`.
```

## What to check after an agent

The skill lists these as rules, but they are the mistakes worth looking for
in a review:

- **A model or a relation is created inside a component or a function called
  on render.** Declare roots at module scope.
- **A reducer does something besides returning the next instance**: a
  request, a timer, a random id, a read of another store.
- **Integrity is maintained by hand**: a `sample` that deletes children on
  the parent's delete, or removes an id from a list in another collection. That is
  what `child` and `ref` are for.
- **A list item reads the whole `$instances`** with `useUnit` — every write
  rerenders every item. One instance is `useCollection(collection, id)`.
- **A selector is an inline arrow**: `useInstance`, `useChildren` and
  `childrenOf` re-subscribe when the function changes.
- **`collection.create` is used to patch**: it replaces the instance with defaults. A
  patch is `update` or `upsert`.
- **Two models have the same `name`**: their state collides in `serialize`.

Ask the agent to cover the model with tests on `fork` and `allSettled` — the
[tutorial](./todo-tutorial#_6-tests) shows the shape. Such tests need no
React and catch most of the above.
