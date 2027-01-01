<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue';
import { useModel } from '@effector-tools/models/vue';
import { useStoreMap, useUnit } from 'effector-vue/composition';

import { subtaskAdded, Todos, todos, $todoStats } from '../../model';

interface Props {
  id: string;
  nesting: number;
}

const { id, nesting } = defineProps<Props>();

const todo = useModel(Todos, () => id);
const subtaskIds = useStoreMap({
  store: todos.$idsByParent,
  keys: () => id,
  fn: (idsByParent, parentId) =>
    Object.hasOwn(idsByParent, parentId) ? idsByParent[parentId]! : null,
});
const stats = useStoreMap({
  store: $todoStats,
  keys: () => id,
  fn: (statsById, todoId) => statsById[todoId] ?? null,
});
const addSubtask = useUnit(subtaskAdded);

const isEditing = computed(() => todo.value?.editing ?? false);
// `v-model` reads the draft and writes through the command of the instance.
const titleDraft = computed({
  get: () => todo.value?.titleDraft ?? '',
  set: title => todo.value?.draftChanged(title),
});

const editInput = useTemplateRef('editInput');

// The field is hidden until Vue updates the DOM: focus it after that.
watch(
  isEditing,
  isStarted => {
    if (isStarted) editInput.value?.focus();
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
            Showing {{ stats.subtasksVisible }} of {{ stats.subtasksTotal }}
            {{ stats.subtasksTotal === 1 ? 'subtask' : 'subtasks' }}
          </span>
        </label>
        <button
          type="button"
          :aria-label="`Add a subtask to ${todo.title}`"
          data-item-button="+"
          @click="addSubtask(id)"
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
        v-model="titleDraft"
        @blur="todo.draftSaved()"
        @keydown.enter="!$event.isComposing && todo.draftSaved()"
        @keydown.esc="!$event.isComposing && todo.editCancelled()"
      />
    </li>
    <TodoItem
      v-for="subtaskId in subtaskIds"
      :key="subtaskId"
      :id="subtaskId"
      :nesting="nesting + 1"
    />
  </ul>
</template>
