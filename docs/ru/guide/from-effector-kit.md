# Переход с `@effector-kit/models`

Начните с одного экземпляра и его жизненного цикла. Если исходная фабрика создаёт локальные события, сторы и эффекты, перенесите её описание в [функциональную модель](./models). Если она только обновляет поля, перенесите начальные значения и чистые редьюсеры в [объектную модель](./collections).

```ts
import { createEvent, createStore } from 'effector'
import { model, type Context } from '@effector-tools/models'

const Editors = model(({ created, reset }: Context<string>) => {
  const edited = createEvent<string>()
  const $title = createStore('')
    .on(created, (_, text) => text)
    .on(edited, (_, text) => text)
    .reset(reset)
  return { title: $title, edited }
})
const Titles = model(
  { title: '' },
  { edited: (_, title: string) => ({ title }) },
)
const editor = Editors.instances.at('a')
const item = Titles.instances.at('a')
editor.instance.create('Tea')
item.instance.create({ title: 'Tea' })
editor.edited('Milk')
item.edited('Milk')
```

Инициализируйте процесс через `Context.created` и верните доступные вызывающему коду команды. Для текущего экземпляра используйте `instances.at($selected)`. Массовые операции с данными выполняйте через [выборки](./lenses). Владение опишите через [child](./api#child), ссылки — через [ref](./api#ref), разнородные цели — через [union](./api#union). В React, Solid и Vue используйте [useModel](./api#usemodel) с id. До переноса сохранённых данных проверьте поведение в двух scope. Предыдущим версиям этого форка посвящён [переход на новый API](./migration-0-13).
