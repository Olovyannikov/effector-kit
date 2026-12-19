---
search: false
---

# Переход с @effector-kit/models

[Переход с @effector-kit/models](./from-effector-kit)

<script setup>
import { onMounted } from 'vue';
import { withBase } from 'vitepress';

onMounted(() => {
  location.replace(withBase('/ru/guide/from-effector-kit') + location.search + location.hash);
});
</script>
