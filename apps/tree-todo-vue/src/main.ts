import { allSettled, fork } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { createApp } from 'vue';
import { initialTodos, outline } from './model';
import App from './view/App.vue';

const scope = fork();
await allSettled(outline.set, { scope, params: initialTodos });

createApp(App).use(EffectorScopePlugin({ scope })).mount('#root');
