# Работа с ИИ-агентами

Агенты пишут код для `@effector-tools/models` заметно лучше, когда им
даны правила библиотеки, а не приходится угадывать их по названию. Сделать
это можно тремя способами — от самого удобного к самому простому.

## Скилл

Скилл — один Markdown-файл с правилами библиотеки, шпаргалкой по API, типовыми
приёмами и частыми ошибками. Агент подгружает его сам, когда задача касается
библиотеки. Скиллов два:
[`effector-models`](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-models)
и
[`effector-forms`](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-forms).

Для Claude Code положите их в проект, чтобы они были у всей команды:

```bash
for skill in effector-models effector-forms; do
  mkdir -p .claude/skills/$skill
  curl -o .claude/skills/$skill/SKILL.md \
    https://olovyannikov.github.io/effector-kit/skills/$skill/SKILL.md
done
```

Чтобы установить скиллы только себе, но для всех проектов, используйте
`~/.claude/skills`. Файлы стоит закоммитить: это версия правил, под которую
написан ваш проект.

## llms.txt

Для агентов и инструментов без скиллов есть два файла, которые собираются из
этой документации при каждом деплое:

| Файл | Содержимое |
| --- | --- |
| [`llms.txt`](https://olovyannikov.github.io/effector-kit/llms.txt) | короткий указатель со ссылками |
| [`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt) | актуальные руководства и справочник в одном файле |

Оба файла на английском. Передайте `llms-full.txt` агенту как контекст или
сошлитесь на него в файле с правилами проекта — `AGENTS.md`, `CLAUDE.md`,
`.cursor/rules`:

```md
## Модели Effector

Списки экземпляров построены на `@effector-tools/models`.
Прежде чем писать или менять такой код, прочитай
https://olovyannikov.github.io/effector-kit/llms-full.txt

- Корневые модели объявляй на уровне модуля, дочерние модели внутри описания родителя.
- Создавай экземпляр модели через `Notes.instances.create({ id, payload })`. Отправляй команды через `Notes.edit`, отслеживай удаление через `Notes.instances.deleted`.
- В компоненте используй `useModel(Notes, id)`. Временные экземпляры запускай через `spawn`.
- Для данных используй `model(initial, reducers, options)`. Дополнительные команды объявляй через `.api(reducers)`.
- Выводи список по `Todos.instances.$ids`, для каждой задачи вызывай `useModel(Todos, id)`.
```

## Что проверить

- Объявляйте корневые модели, связи, выборки и привязки вне рендера. Передавайте scope через провайдер фреймворка.
- Для владения используйте `child`, для ссылок — `ref`. Проверяйте удаление и переименование в обоих направлениях.
- Для существующих id используйте `update`, для создания недостающих — `upsert`. Проверьте повторный `create` и две записи в одном такте.
- Тестируйте через `fork` и `allSettled`. Для SSR задайте стабильные имена и активируйте сохранённые функциональные экземпляры до рендера.
