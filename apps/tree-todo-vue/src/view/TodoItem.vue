<script setup lang="ts">
import { ref, watch } from 'vue';
import { useModel } from '@effector-tools/models/vue';
import { useStoreMap, useUnit } from 'effector-vue/composition';
import {
  subtaskAdded,
  Todos,
  todos,
  $todoStats,
} from '@examples/tree-todo/src/model';

const props = defineProps<{ id: string; nesting: number }>();
const todo = useModel(Todos, () => props.id);
const subtaskIds = useStoreMap({
  store: todos.$idsByParent,
  keys: () => props.id,
  fn: (index, id) => (Object.hasOwn(index, id) ? index[id]! : null),
});
const stats = useStoreMap({
  store: $todoStats,
  keys: () => props.id,
  fn: (values, id) => values[id] ?? null,
});
const onSubtaskAdd = useUnit(subtaskAdded);
const editInput = ref<HTMLInputElement | null>(null);

// Wait for Vue to make the edit field visible before focusing it.
watch(
  () => todo.value?.editing,
  editing => {
    if (editing) editInput.value?.focus();
  },
  { flush: 'post' },
);
</script>

<template>
  <ul
    v-if="todo && stats?.visible"
    class="todo-list"
    :style="{ '--nesting': nesting }"
  >
    <li
      :data-completed="todo.completed || null"
      :data-editing="todo.editing || null"
    >
      <div class="view">
        <input
          class="toggle"
          type="checkbox"
          :aria-label="`Complete ${todo.title}`"
          :checked="todo.completed"
          @change="todo.toggled()"
        />
        <label @dblclick="todo.editStarted()">
          <span data-item-title>{{ todo.title }}</span>
          <span v-if="stats.subtasksTotal > 0" data-item-stats>
            {{ stats.subtasksVisible }} subtasks out of
            {{ stats.subtasksTotal }} are shown
          </span>
        </label>
        <button
          type="button"
          :aria-label="`Add a subtask to ${todo.title}`"
          data-item-button="+"
          @click="onSubtaskAdd(id)"
        />
        <button
          type="button"
          :aria-label="`Remove ${todo.title}`"
          data-item-button="×"
          @click="todo.instance.delete()"
        />
      </div>
      <input
        ref="editInput"
        class="edit"
        :aria-label="`Edit ${todo.title}`"
        :value="todo.titleDraft"
        @blur="todo.draftSaved()"
        @keydown.enter="!$event.isComposing && todo.draftSaved()"
        @keydown.esc="!$event.isComposing && todo.editCancelled()"
        @input="todo.draftChanged(($event.target as HTMLInputElement).value)"
      />
    </li>
    <TodoItem
      v-for="childId in subtaskIds"
      :key="childId"
      :id="childId"
      :nesting="nesting + 1"
    />
  </ul>
</template>
