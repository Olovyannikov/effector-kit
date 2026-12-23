---
layout: home

hero:
  name: effector-tools
  text: Динамические модели для Effector
  tagline: Опишите логику один раз. Создавайте и удаляйте столько независимых экземпляров, сколько нужно вашим данным.
  actions:
    - theme: brand
      text: Начать
      link: /ru/guide/models
    - theme: alt
      text: Учебник
      link: /ru/guide/todo-tutorial
    - theme: alt
      text: Формы
      link: /ru/guide/forms
    - theme: alt
      text: Примеры
      link: /ru/guide/examples

features:
  - title: Модели
    details: Сторы, события, эффекты и sample, объединённые по смыслу и описанные один раз функцией. У каждого экземпляра свои юниты, и живёт он под своим id.
    link: /ru/guide/models#setup
  - title: Процессы и транзакции
    details: Эффект может владеть экземпляром, пока работает, — временное состояние, вложенные транзакции, откат, — а для остального приложения остаётся обычным эффектом.
    link: /ru/guide/models#setup-effect
  - title: Серверный рендеринг
    details: Сохраните дерево модели под одним SID и активируйте его до гидратации.
  - title: Объектные модели
    details: Храните большие списки в одном сторе, задавайте выборки и связи.
    link: /ru/guide/collections
  - title: Scope с самого начала
    details: Работает с fork, allSettled и Provider, поэтому модели тестируются без UI.
  - title: Формы
    details: Формы для Effector. Поля, синхронная валидация функциями или Standard Schema, списки строк, подписка на каждое поле.
    link: /ru/guide/forms
  - title: Готово к работе с ИИ-агентами
    details: Скилл и llms-full.txt объясняют агентам правила библиотеки.
    link: /ru/guide/agents
  - title: Живые примеры
    details: Каждый пример работает прямо в документации.
    link: /ru/guide/examples
---
