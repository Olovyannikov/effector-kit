---
title: Модели с ключами
search: false
---

# Модели с ключами

Обзор теперь — две страницы: [Модели](./models) и [Коллекции](./collections). Эта страница переводит на нужную.

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

// Every anchor of the old overview, with the page and the heading it moved to.
const moved = {"setup": ["models", "setup"], "setup-effect": ["models", "setup-effect"], "setup-effect-how": ["models", "setup-effect-how"], "setup-effect-queries": ["models", "setup-effect-queries"], "setup-nesting": ["models", "setup-nesting"], "setup-queries-inside": ["models", "setup-queries-inside"], "setup-spawn": ["models", "setup-spawn"], "setup-stateless": ["models", "setup-stateless"], "ограничения": ["models", "ограничения"], "примеры": ["models", "примеры"], "серверный-рендеринг": ["models", "серверный-рендеринг"], "тесты-и-ssr": ["models", "тесты-и-ssr"], "установка": ["models", "установка"], "child": ["collections", "child"], "collection": ["collections", "collection"], "react": ["collections", "react"], "ref": ["collections", "ref"], "solid": ["collections", "solid"], "union": ["collections", "union"], "vue": ["collections", "vue"], "when": ["collections", "when"], "алиасы": ["collections", "алиасы"], "вычисляемые-значения": ["collections", "вычисляемые-значения"], "линзы": ["collections", "линзы"], "связи": ["collections", "связи"], "model": ["collections", "collection"], "tasks": ["models", "setup-effect"], "task-abort": ["models", "setup-effect"], "модель": ["collections", "collection"], "задачи": ["models", "setup-effect"], "когда-подходит": ["collections", "when"]};

onMounted(() => {
  const hash = decodeURIComponent(location.hash.slice(1));
  const [page, anchor] = moved[hash] ?? ['models', ''];

  location.replace(
    withBase(`/ru/guide/${page}`) + (anchor ? `#${encodeURIComponent(anchor)}` : ''),
  );
});
</script>
