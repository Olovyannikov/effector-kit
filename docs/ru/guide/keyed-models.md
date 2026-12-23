---
title: Функциональные и объектные модели
search: false
---

# Функциональные и объектные модели

Обзор теперь — две страницы: [Модели](./models) и [Объектные модели](./collections). Эта страница переводит на нужную.

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

// Every anchor of the old overview, with the page and the heading it moved to.
const moved = {"setup-at": ["models", "setup-at"], "setup-emitted": ["models", "commands"], "setup-component": ["models", "setup-component"], "setup-effect-key": ["models", "setup-effect-key"], "setup": ["models", "setup"], "setup-effect": ["models", "setup-effect"], "setup-effect-how": ["models", "setup-effect-how"], "setup-effect-queries": ["models", "setup-queries-inside"], "setup-nesting": ["models", "setup-nesting"], "setup-queries-inside": ["models", "setup-queries-inside"], "setup-spawn": ["models", "setup-spawn"], "setup-stateless": ["models", "setup-stateless"], "ограничения": ["models", "ограничения"], "примеры": ["models", "примеры"], "серверный-рендеринг": ["models", "ssr"], "тесты-и-ssr": ["models", "ssr"], "установка": ["models", "установка"], "child": ["collections", "child"], "collection": ["collections", "collection"], "react": ["collections", "react"], "ref": ["collections", "ref"], "solid": ["collections", "solid"], "union": ["collections", "union"], "vue": ["collections", "vue"], "when": ["collections", "when"], "алиасы": ["collections", "алиасы"], "вычисляемые-значения": ["collections", "вычисляемые-значения"], "линзы": ["collections", "линзы"], "связи": ["collections", "связи"], "model": ["collections", "collection"], "tasks": ["models", "setup-effect"], "task-abort": ["models", "setup-effect"], "модель": ["collections", "collection"], "задачи": ["models", "setup-effect"], "когда-подходит": ["collections", "when"]};

onMounted(() => {
  const hash = decodeURIComponent(location.hash.slice(1));
  const [page, anchor] = moved[hash] ?? ['models', ''];

  location.replace(
    withBase(`/ru/guide/${page}`) + (anchor ? `#${encodeURIComponent(anchor)}` : ''),
  );
});
</script>
