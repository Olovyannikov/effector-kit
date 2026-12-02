---
layout: home

hero:
  name: effector-kit
  text: Динамические модели для Effector
  tagline: Опишите логику один раз. Создавайте и удаляйте столько независимых экземпляров, сколько нужно вашим данным.
  actions:
    - theme: brand
      text: Быстрый старт
      link: /ru/guide/getting-started
    - theme: alt
      text: Зачем это нужно
      link: /ru/guide/why
    - theme: alt
      text: Модели с ключами
      link: /ru/guide/keyed-models
    - theme: alt
      text: Примеры
      link: /ru/examples

features:
  - title: Внутри обычный Effector
    details: Модель пишется через createEvent, createStore и sample. Для самой логики новых операторов учить не нужно.
  - title: Линзы вместо id
    details: Выбирайте экземпляры через where, ids, first или single и декларативно вызывайте, слушайте или удаляйте их.
  - title: Композиция
    details: child — для собственных коллекций, ref — для отслеживаемых экземпляров, union — чтобы работать с несколькими моделями как с одной.
  - title: Биндинги для React
    details: useModel создаёт, удерживает или выбирает экземпляры. Сторы приходят значениями, события — хендлерами onXxx.
  - title: Scope с самого начала
    details: Работает с fork, allSettled и Provider, поэтому модели тестируются без UI.
  - title: Следующее поколение
    details: Модели с ключами — экземпляры как обычные иммутабельные данные, редьюсеры вместо графов, только публичный API Effector. Деревья, связи и алиасы в комплекте.
    link: /ru/guide/keyed-models
  - title: Живые примеры
    details: Каждый пример работает прямо в документации, в обоих поколениях библиотеки.
    link: /ru/examples
  - title: Экспериментальный статус
    details: API ещё меняется, а рантайм опирается на внутренности Effector. Фиксируйте точные версии.
---
