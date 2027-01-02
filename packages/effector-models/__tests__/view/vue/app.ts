import type { Scope } from 'effector';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { createApp, createSSRApp, type App, type Component } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { afterEach, beforeEach, expect, vi } from 'vitest';

/** Without a provider, strict mode throws instead of reading the global state. */
export const strict = { forceScope: true };

const apps = new Set<App>();
const messages: string[] = [];

beforeEach(() => {
  const log = (message: unknown) => {
    messages.push(String(message));
  };
  vi.spyOn(console, 'warn').mockImplementation(log);
  vi.spyOn(console, 'error').mockImplementation(log);
});

afterEach(() => {
  try {
    for (const app of apps) app.unmount();
    expect(messages).toEqual([]);
  } finally {
    apps.clear();
    document.body.replaceChildren();
    messages.length = 0;
    vi.restoreAllMocks();
  }
});

export function expectHydrationMismatch(): void {
  expect(messages.length).toBeGreaterThan(0);
  for (const message of messages)
    expect(message).toMatch(/hydration.*mismatch/i);
  messages.length = 0;
}

export function render(scope: Scope, root: Component): Promise<string> {
  return renderToString(createSSRApp(root).use(EffectorScopePlugin({ scope })));
}

/** Drop the comments that Vue leaves in the markup for its own needs. */
export const strip = (html: string): string =>
  html.replace(/<!--[\s\S]*?-->/g, '');

export function mount(
  scope: Scope,
  root: Component,
  props?: Record<string, unknown>,
  html?: string,
): { el: HTMLDivElement; unmount: () => void } {
  const el = document.body.appendChild(document.createElement('div'));
  const app =
    html === undefined ? createApp(root, props) : createSSRApp(root, props);
  if (html !== undefined) el.innerHTML = html;
  apps.add(app);
  app.use(EffectorScopePlugin({ scope })).mount(el);
  return {
    el,
    unmount() {
      apps.delete(app);
      app.unmount();
      el.remove();
    },
  };
}

export function hydrate(
  scope: Scope,
  root: Component,
  html: string,
): HTMLDivElement {
  return mount(scope, root, undefined, html).el;
}
