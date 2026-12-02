# Примеры: формы

Готовое приложение из каталога
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
работает прямо на этой странице; у него есть тесты модели и UI-тест. Примеры
моделей — на [отдельной странице](./examples).

## Форма заказа

Форма со списком позиций на
[`@effector-tools/forms`](./forms).

- правила — чистые функции; ошибка появляется, когда поле теряет фокус
- строки формы со своими полями и правилами
- асинхронное правило проверяет адрес на сервере — попробуйте
  `taken@example.com`; отправка ждёт проверки
- ошибка, пришедшая с ответом на заказ, попадает в поле — попробуйте
  `blocked@example.com`
- каждое поле — отдельная подписка

<Demo app="form" title="Форма заказа · @effector-tools/forms" :height="640" open-label="Открыть" source-label="Исходники" />

## Запуск локально

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/form dev
```
