---
layout: home

hero:
  name: effector-tools
  text: Динамические модели для Effector
  tagline: Опишите логику один раз. Создавайте и удаляйте столько независимых экземпляров, сколько нужно вашим данным.
  actions:
    - theme: brand
      text: Начать
      link: /ru/guide/keyed-models
    - theme: alt
      text: Учебник
      link: /ru/guide/keyed-tutorial
    - theme: alt
      text: Формы
      link: /ru/guide/forms
    - theme: alt
      text: Примеры
      link: /ru/guide/examples

features:
  - title: Обычные данные, чистые редьюсеры
    details: Экземпляр — иммутабельный объект, событие экземпляра — редьюсер. Для самой логики учить нечего.
  - title: Только публичный API Effector
    details: Сторы, события и sample. У модели один стор с sid, поэтому fork, serialize и гидрация работают как с любым другим стором.
  - title: Связи
    details: child — для собственных коллекций и деревьев, ref — для полей с id, union — чтобы работать с несколькими моделями как с одной. Целостность поддерживается за вас.
    link: /ru/guide/keyed-models#связи
  - title: Алиасы
    details: Один экземпляр доступен под несколькими id — временным и серверным. Везде, где принимается id, принимается и алиас.
    link: /ru/guide/keyed-models#алиасы
  - title: Один хук в React
    details: useCollection отдаёт состояние, события и нужное из дочерних экземпляров. Каждый компонент подписан на свой экземпляр.
    link: /ru/guide/keyed-models#react
  - title: Scope с самого начала
    details: Работает с fork, allSettled и Provider, поэтому модели тестируются без UI.
  - title: Формы
    details: Библиотека форм на том же ядре. Поля, синхронная валидация функциями или Standard Schema, списки строк, подписка на каждое поле.
    link: /ru/guide/forms
  - title: Готово к работе с ИИ-агентами
    details: Скилл и llms-full.txt объясняют агентам правила библиотеки.
    link: /ru/guide/agents
  - title: Живые примеры
    details: Каждый пример работает прямо в документации.
    link: /ru/guide/examples
---
