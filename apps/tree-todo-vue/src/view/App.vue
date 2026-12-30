<script setup lang="ts">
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
} from '@examples/tree-todo/src/model';
import TodoCount from './TodoCount.vue';
import TodoFilters from './TodoFilters.vue';
import TodoItem from './TodoItem.vue';
import '@examples/tree-todo/src/view/main.css';

const {
  roots,
  sorted,
  onSort,
  draft,
  allCompleted,
  onDraftEdit,
  onTodoAdd,
  onCompletedRemove,
  onAllToggle,
} = useUnit({
  roots: $rootIds,
  sorted: $sortByTitle,
  onSort: sortChanged,
  draft: $todoDraft,
  allCompleted: $allCompleted,
  onDraftEdit: draftEdited,
  onTodoAdd: todoAdded,
  onCompletedRemove: completedRemoved,
  onAllToggle: allToggled,
});

// While composing, Enter confirms the text in the IME: leave the key to it.
const onDraftEnter = (event: KeyboardEvent) => {
  if (event.isComposing) return;
  event.preventDefault();
  onTodoAdd();
};

// An empty list ignores the command. Vue skips an unchanged `:checked`, so the
// browser would keep the box checked: return it to the state.
const onAllChange = (event: Event) => {
  onAllToggle();
  (event.target as HTMLInputElement).checked = allCompleted.value;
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
          :value="draft"
          @input="onDraftEdit(($event.target as HTMLInputElement).value)"
          @keydown.enter="onDraftEnter"
        />
      </header>
      <section class="main">
        <input
          type="checkbox"
          class="toggle-all"
          id="toggle-all"
          aria-label="Toggle all"
          :checked="allCompleted"
          @change="onAllChange"
        />
        <label for="toggle-all"></label>
        <label class="root-order">
          <input
            type="checkbox"
            :checked="sorted"
            @change="onSort(($event.target as HTMLInputElement).checked)"
          />
          Sort root tasks by title
        </label>
        <TodoItem v-for="id in roots" :key="id" :id="id" :nesting="0" />
      </section>
      <footer class="footer">
        <TodoCount />
        <TodoFilters />
        <button
          type="button"
          class="clear-completed"
          @click="onCompletedRemove()"
        >
          Clear completed
        </button>
      </footer>
    </div>
  </section>
</template>
