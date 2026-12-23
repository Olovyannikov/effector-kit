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
- For data use `model(initial, reducers, options)`. Extend commands with `.api(reducers)`.
- Render `Todos.instances.$ids` and bind each task with `useModel(Todos, id)`.
```

## Review checklist

- Keep root models, relations, selections and bindings outside render functions. Use the framework provider for the current scope.
- For ownership use `child`. For references use `ref`. Check deletion and rename from both directions.
- Use `update` for existing ids and `upsert` when missing ids should be created. Check a duplicate `create` and two writes in one tick.
- Test with `fork` and `allSettled`. For SSR use stable names and activate saved functional instances before rendering.
