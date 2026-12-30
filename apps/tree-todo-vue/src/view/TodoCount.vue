<script setup lang="ts">
import { useUnit } from 'effector-vue/composition';
import { $totalSize } from '@examples/tree-todo/src/model';

const count = useUnit($totalSize);
</script>

<template>
  <span class="todo-count">
    <strong>{{ count }}</strong>
    <span>&nbsp;{{ count === 1 ? 'item' : 'items' }}</span>
  </span>
</template>
