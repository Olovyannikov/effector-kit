import { defineConfig, type DefaultTheme } from 'vitepress';

const repository = 'https://github.com/Olovyannikov/effector-kit';

interface Labels {
  guide: string;
  examples: string;
  gettingStarted: string;
  why: string;
  models: string;
  lenses: string;
  composition: string;
  useModel: string;
  component: string;
  testing: string;
  caveats: string;
  current: string;
  legacy: string;
  keyedModels: string;
  keyedTutorial: string;
  keyedMigration: string;
  agents: string;
}

function nav(prefix: string, labels: Labels): DefaultTheme.NavItem[] {
  return [
    {
      text: labels.guide,
      link: `${prefix}/guide/keyed-models`,
      activeMatch: '/guide/',
    },
    { text: labels.examples, link: `${prefix}/examples` },
  ];
}

function sidebar(prefix: string, labels: Labels): DefaultTheme.SidebarItem[] {
  const page = (text: string, name: string) => ({
    text,
    link: `${prefix}/guide/${name}`,
  });

  return [
    {
      // The package developed and published from this repository.
      text: labels.current,
      items: [
        page(labels.keyedModels, 'keyed-models'),
        page(labels.keyedTutorial, 'keyed-tutorial'),
        page(labels.keyedMigration, 'keyed-migration'),
        page(labels.agents, 'agents'),
      ],
    },
    { text: labels.examples, link: `${prefix}/examples` },
    {
      // The original runtime: kept for reference, published from upstream.
      text: labels.legacy,
      collapsed: true,
      items: [
        page(labels.why, 'why'),
        page(labels.gettingStarted, 'getting-started'),
        page(labels.models, 'models'),
        page(labels.lenses, 'lenses'),
        page(labels.composition, 'composition'),
        page(labels.useModel, 'use-model'),
        page(labels.component, 'component'),
        page(labels.testing, 'testing'),
        page(labels.caveats, 'caveats'),
      ],
    },
  ];
}

const en: Labels = {
  guide: 'Guide',
  examples: 'Examples',
  gettingStarted: 'Getting started',
  why: 'Why dynamic models',
  models: 'Models and contracts',
  lenses: 'Lenses',
  composition: 'Child, ref, union',
  useModel: 'useModel',
  component: 'component',
  testing: 'Scope, tests and SSR',
  caveats: 'Status and caveats',
  current: 'effector-models',
  legacy: 'Original runtime: @effector-kit/models',
  keyedModels: 'Overview and reference',
  keyedTutorial: 'Tutorial: todo list',
  keyedMigration: 'Migrating from @effector-kit/models',
  agents: 'Working with AI agents',
};

const ru: Labels = {
  guide: 'Руководство',
  examples: 'Примеры',
  gettingStarted: 'Быстрый старт',
  why: 'Зачем нужны динамические модели',
  models: 'Модели и контракты',
  lenses: 'Линзы',
  composition: 'Child, ref, union',
  useModel: 'useModel',
  component: 'component',
  testing: 'Scope, тесты и SSR',
  caveats: 'Статус и ограничения',
  current: 'effector-models',
  legacy: 'Исходный рантайм: @effector-kit/models',
  keyedModels: 'Обзор и справочник',
  keyedTutorial: 'Учебник: список задач',
  keyedMigration: 'Переход с @effector-kit/models',
  agents: 'Работа с ИИ-агентами',
};

// https://vitepress.dev/reference/site-config
export default defineConfig({
  title: 'effector-kit',
  // GitHub Pages serves a project site from /<repository>/.
  base: process.env.DOCS_BASE ?? '/effector-kit/',
  cleanUrls: true,
  lastUpdated: true,

  locales: {
    root: {
      label: 'English',
      lang: 'en',
      description: 'Dynamic models for Effector',
      themeConfig: {
        nav: nav('', en),
        sidebar: sidebar('', en),
        editLink: {
          pattern: `${repository}/edit/main/docs/:path`,
          text: 'Edit this page on GitHub',
        },
      },
    },
    ru: {
      label: 'Русский',
      lang: 'ru',
      description: 'Динамические модели для Effector',
      themeConfig: {
        nav: nav('/ru', ru),
        sidebar: sidebar('/ru', ru),
        editLink: {
          pattern: `${repository}/edit/main/docs/:path`,
          text: 'Править страницу на GitHub',
        },
        outline: { label: 'На этой странице' },
        docFooter: { prev: 'Назад', next: 'Дальше' },
        lastUpdated: { text: 'Обновлено' },
        darkModeSwitchLabel: 'Тема',
        lightModeSwitchTitle: 'Включить светлую тему',
        darkModeSwitchTitle: 'Включить тёмную тему',
        sidebarMenuLabel: 'Меню',
        returnToTopLabel: 'Наверх',
        langMenuLabel: 'Язык',
      },
    },
  },

  themeConfig: {
    socialLinks: [{ icon: 'github', link: repository }],
    search: {
      provider: 'local',
      options: {
        locales: {
          ru: {
            translations: {
              button: { buttonText: 'Поиск', buttonAriaLabel: 'Поиск' },
              modal: {
                noResultsText: 'Ничего не найдено по запросу',
                resetButtonTitle: 'Сбросить',
                footer: {
                  selectText: 'выбрать',
                  navigateText: 'перейти',
                  closeText: 'закрыть',
                },
              },
            },
          },
        },
      },
    },
  },
});
