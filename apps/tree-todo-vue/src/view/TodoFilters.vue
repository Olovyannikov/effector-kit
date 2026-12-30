<script setup lang="ts">
import { useUnit } from 'effector-vue/composition';
import {
  $filterMode,
  filterModeChanged,
  type FilterMode,
} from '@examples/tree-todo/src/model';

const filters: { mode: FilterMode; label: string }[] = [
  { mode: 'all', label: 'All' },
  { mode: 'active', label: 'Active' },
  { mode: 'completed', label: 'Completed' },
];
const { mode, onChange } = useUnit({
  mode: $filterMode,
  onChange: filterModeChanged,
});
</script>

<template>
  <ul :data-filter-mode="mode">
    <template v-for="(filter, index) in filters" :key="filter.mode">
      <li>
        <a
          role="button"
          tabindex="0"
          :aria-pressed="mode === filter.mode"
          :data-filter="filter.mode"
          @click="onChange(filter.mode)"
          @keydown.enter="onChange(filter.mode)"
        >
          {{ filter.label }}
        </a>
      </li>
      <!-- Preserve the space after the first filter in the reference markup. -->
      <span v-if="index === 0">{{ ' ' }}</span>
    </template>
  </ul>
</template>
