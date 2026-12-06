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
      link: /ru/guide/keyed-tutorial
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
  - title: Только публичный API Effector
    details: Экземпляр — обычные юниты, которые привязываются через useUnit, тестируются через fork и allSettled, сериализуются по sid.
  - title: Коллекции для простых данных
    details: Тысячи строк или нормализованный ответ бэкенда — значения без юнитов на экземпляр, с child, ref, union, линзами и алиасами.
    link: /ru/guide/collections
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
