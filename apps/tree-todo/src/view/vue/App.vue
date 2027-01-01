<script setup lang="ts">
import { computed } from 'vue';
import { useUnit } from 'effector-vue/composition';

import {
  $allCompleted,
  $rootIds,
  $sortByTitle,
  $todoDraft,
  allToggled,
  completedRemoved,
  draftEdited,
  sortChanged,
  todoAdded,
} from '../../model';
import TodoCount from './TodoCount.vue';
import TodoFilters from './TodoFilters.vue';
import TodoItem from './TodoItem.vue';
import '../main.css';

const [rootIds, draft, isAllCompleted, isSorted] = useUnit([
  $rootIds,
  $todoDraft,
  $allCompleted,
  $sortByTitle,
]);
const [editDraft, addTodo, removeCompleted, toggleAll, changeSort] = useUnit([
  draftEdited,
  todoAdded,
  completedRemoved,
  allToggled,
  sortChanged,
]);

// `v-model` reads the store and writes through the event of the model.
const newTitle = computed({
  get: () => draft.value,
  set: title => editDraft(title),
});
const isSortedByTitle = computed({
  get: () => isSorted.value,
  set: isEnabled => changeSort(isEnabled),
});

// While composing, Enter confirms the text in the IME: leave the key to it.
const submitDraft = (event: KeyboardEvent) => {
  if (event.isComposing) return;
  event.preventDefault();
  addTodo();
};

// An empty list ignores the command. Vue skips an unchanged `:checked`, so the
// browser would keep the box checked: return it to the state.
const syncToggleAll = ({ target }: Event) => {
  toggleAll();
  if (target instanceof HTMLInputElement) target.checked = isAllCompleted.value;
};
</script>

<template>
  <section class="todoapp">
    <div>
      <header class="header">
        <h1>TodoApp</h1>
        <input
          class="new-todo"
          placeholder="What needs to be done?"
          aria-label="New todo"
          v-model="newTitle"
          @keydown.enter="submitDraft"
        />
      </header>
      <section class="main">
        <input
          type="checkbox"
          class="toggle-all"
          id="toggle-all"
          aria-label="Toggle all"
          :checked="isAllCompleted"
          @change="syncToggleAll"
        />
        <label for="toggle-all"></label>
        <label class="root-order">
          <input type="checkbox" v-model="isSortedByTitle" />
          Sort root tasks by title
        </label>
        <TodoItem v-for="id in rootIds" :key="id" :id="id" :nesting="0" />
      </section>
      <footer class="footer">
        <TodoCount />
        <TodoFilters />
        <button
          type="button"
          class="clear-completed"
          @click="removeCompleted()"
        >
          Clear completed
        </button>
      </footer>
    </div>
  </section>
</template>
