<script setup lang="ts">
import { computed } from 'vue';
import { withBase } from 'vitepress';

const props = withDefaults(
  defineProps<{
    /** Directory name in `apps/`. */
    app: string;
    /** Directory name in `src/view/`, for an app with several views. */
    view?: string;
    title: string;
    height?: number;
    openLabel?: string;
    sourceLabel?: string;
  }>(),
  { height: 520, openLabel: 'Open', sourceLabel: 'Source' },
);

const src = computed(() =>
  withBase(`/demos/${props.app}/${props.view ? `${props.view}/` : ''}`),
);
// Link to the exact sources used for this deployment.
const revision = import.meta.env.VITE_DOCS_COMMIT || 'main';
const source = computed(
  () =>
    `https://github.com/Olovyannikov/effector-kit/tree/${revision}/apps/${props.app}${props.view ? `/src/view/${props.view}` : ''}`,
);
</script>

<template>
  <figure class="demo">
    <figcaption class="demo-bar">
      <span class="demo-title">{{ title }}</span>
      <span class="demo-links">
        <a :href="src" target="_blank" rel="noreferrer">{{ openLabel }} ↗</a>
        <a :href="source" target="_blank" rel="noreferrer">{{ sourceLabel }} (GitHub)</a>
      </span>
    </figcaption>
    <!-- Loaded only on the client and only when scrolled into view. -->
    <ClientOnly>
      <iframe
        class="demo-frame"
        :src="src"
        :title="title"
        :style="{ height: `${height}px` }"
        loading="lazy"
      />
    </ClientOnly>
  </figure>
</template>

<style scoped>
.demo {
  margin: 16px 0 24px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  overflow: hidden;
  background: var(--vp-c-bg-soft);
}

.demo-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
  font-size: 13px;
}

.demo-title {
  color: var(--vp-c-text-2);
  font-weight: 500;
}

.demo-links {
  display: flex;
  gap: 14px;
}

.demo-frame {
  display: block;
  width: 100%;
  border: 0;
  /* `prefers-color-scheme` inside a frame follows the color scheme of the
     frame element, so the demos switch together with the site theme. */
  color-scheme: light;
}

:global(.dark) .demo-frame {
  color-scheme: dark;
}
</style>
