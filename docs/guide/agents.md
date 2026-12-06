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
| [`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt) | the reference, the tutorial, the migration guide and the changelog in one file |

Give `llms-full.txt` to the agent as context, or point to it from the file
with the project rules — `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`:

```md
## Effector models

Lists of instances are built on `@effector-tools/models`.
Before writing or changing such code, read
https://olovyannikov.github.io/effector-kit/llms-full.txt

- models, collections, relations and units are created at module level
- a model is `model(() => { ... })`: units inside, the interface outside; for
  tens and hundreds of instances. In React one instance is
  `useModel(Model, id)`; it is `null` for an id that is not in the model
- plain data and large lists are a `collection`: instance events are pure
  reducers, side effects are effects plus `sample`
- one instance of a collection in React is `useCollection(collection, id)`;
  lists render ids
- react to `deleted` / `renamed`, not to the commands
```

## What to check after an agent

The skill lists these as rules, but they are the mistakes worth looking for
in a review:

- **A model or a relation is created inside a component or a function called
  on render.** Units must be created once, at module level.
- **A reducer does something besides returning the next instance**: a
  request, a timer, a random id, a read of another store.
- **Integrity is maintained by hand**: a `sample` that deletes children on
  the parent's delete, or removes an id from a list in another model. That is
  what `child` and `ref` are for.
- **A list item reads the whole `$instances`** with `useUnit` — every write
  rerenders every item. One instance is `useCollection(collection, id)`.
- **A selector is an inline arrow**: `useInstance`, `useChildren` and
  `childrenOf` re-subscribe when the function changes.
- **`create` is used to patch**: it replaces the instance with defaults. A
  patch is `update` or `upsert`.
- **Two models have the same `name`**: their state collides in `serialize`.

Ask the agent to cover the model with tests on `fork` and `allSettled` — the
[tutorial](./keyed-tutorial#_6-tests) shows the shape. Such tests need no
React and catch most of the above.
