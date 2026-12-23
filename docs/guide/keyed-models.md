---
title: Functional and object models
search: false
---

# Functional and object models

The overview is now two pages: [Models](./models) and [Object models](./collections). This page sends you to the right one.

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

// Every anchor of the old overview, with the page and the heading it moved to.
const moved = {"setup-at": ["models", "setup-at"], "setup-emitted": ["models", "commands"], "setup-component": ["models", "setup-component"], "setup-effect-key": ["models", "setup-effect-key"], "examples": ["models", "examples"], "installation": ["models", "installation"], "limits": ["models", "limits"], "server-rendering": ["models", "ssr"], "setup": ["models", "setup"], "setup-effect": ["models", "setup-effect"], "setup-effect-how": ["models", "setup-effect-how"], "setup-effect-queries": ["models", "setup-queries-inside"], "setup-nesting": ["models", "setup-nesting"], "setup-queries-inside": ["models", "setup-queries-inside"], "setup-spawn": ["models", "setup-spawn"], "setup-stateless": ["models", "setup-stateless"], "tests-and-ssr": ["models", "ssr"], "aliases": ["collections", "aliases"], "child": ["collections", "child"], "collection": ["collections", "collection"], "computed-values": ["collections", "computed-values"], "lenses": ["collections", "lenses"], "react": ["collections", "react"], "ref": ["collections", "ref"], "relations": ["collections", "relations"], "solid": ["collections", "solid"], "union": ["collections", "union"], "vue": ["collections", "vue"], "when": ["collections", "when"], "model": ["collections", "collection"], "tasks": ["models", "setup-effect"], "task-abort": ["models", "setup-effect"]};

onMounted(() => {
  const hash = decodeURIComponent(location.hash.slice(1));
  const [page, anchor] = moved[hash] ?? ['models', ''];

  location.replace(
    withBase(`/guide/${page}`) + (anchor ? `#${encodeURIComponent(anchor)}` : ''),
  );
});
</script>
