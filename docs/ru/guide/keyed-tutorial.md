---
search: false
---

# Учебник по списку задач

[Учебник по списку задач](./todo-tutorial)

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

onMounted(() => {
  location.replace(withBase('/ru/guide/todo-tutorial') + location.search + location.hash);
});
</script>
