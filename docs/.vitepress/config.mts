import { defineConfig, type DefaultTheme } from 'vitepress';

const repository = 'https://github.com/Olovyannikov/effector-kit';

interface Labels {
  guide: string;
  examples: string;
  introduction: string;
  gettingStarted: string;
  why: string;
  core: string;
  models: string;
  lenses: string;
  composition: string;
  react: string;
  useModel: string;
  component: string;
  advanced: string;
  testing: string;
  caveats: string;
  next: string;
  keyedModels: string;
  keyedTutorial: string;
  keyedMigration: string;
  agents: string;
}

function nav(prefix: string, labels: Labels): DefaultTheme.NavItem[] {
  return [
    {
      text: labels.guide,
      link: `${prefix}/guide/getting-started`,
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
      text: labels.introduction,
      items: [
        page(labels.why, 'why'),
        page(labels.gettingStarted, 'getting-started'),
      ],
    },
    {
      text: labels.core,
      items: [
        page(labels.models, 'models'),
        page(labels.lenses, 'lenses'),
        page(labels.composition, 'composition'),
      ],
    },
    {
      text: labels.react,
      items: [
        page(labels.useModel, 'use-model'),
        page(labels.component, 'component'),
      ],
    },
    {
      text: labels.advanced,
      items: [
        page(labels.testing, 'testing'),
        page(labels.caveats, 'caveats'),
      ],
    },
    {
      text: labels.next,
      items: [
        page(labels.keyedModels, 'keyed-models'),
        page(labels.keyedTutorial, 'keyed-tutorial'),
        page(labels.keyedMigration, 'keyed-migration'),
        page(labels.agents, 'agents'),
      ],
    },
    { text: labels.examples, link: `${prefix}/examples` },
  ];
}

const en: Labels = {
  guide: 'Guide',
  examples: 'Examples',
  introduction: 'Introduction',
  gettingStarted: 'Getting started',
  why: 'Why dynamic models',
  core: 'Models',
  models: 'Models and contracts',
  lenses: 'Lenses',
  composition: 'Child, ref, union',
  react: 'React',
  useModel: 'useModel',
  component: 'component',
  advanced: 'More',
  testing: 'Scope, tests and SSR',
  caveats: 'Status and caveats',
  next: 'Next generation',
  keyedModels: 'Keyed models',
  keyedTutorial: 'Tutorial: todo list',
  keyedMigration: 'Migrating from @effector-kit/models',
  agents: 'Working with AI agents',
};

const ru: Labels = {
  guide: 'Руководство',
  examples: 'Примеры',
  introduction: 'Введение',
  gettingStarted: 'Быстрый старт',
  why: 'Зачем нужны динамические модели',
  core: 'Модели',
  models: 'Модели и контракты',
  lenses: 'Линзы',
  composition: 'Child, ref, union',
  react: 'React',
  useModel: 'useModel',
  component: 'component',
  advanced: 'Дополнительно',
  testing: 'Scope, тесты и SSR',
  caveats: 'Статус и ограничения',
  next: 'Следующее поколение',
  keyedModels: 'Модели с ключами',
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
