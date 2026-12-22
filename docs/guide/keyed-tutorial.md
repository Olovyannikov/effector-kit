---
search: false
---

# Todo tutorial

[Todo tutorial](./todo-tutorial)

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

onMounted(() => {
  location.replace(withBase('/guide/todo-tutorial') + location.search + location.hash);
});
</script>
