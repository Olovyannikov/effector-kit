import { defineConfig, type DefaultTheme } from 'vitepress';

const repository = 'https://github.com/Olovyannikov/effector-kit';

interface Labels {
  guide: string;
  examples: string;
  current: string;
  models: string;
  whyModels: string;
  collections: string;
  todoTutorial: string;
  upgrade: string;
  originalMigration: string;
  agents: string;
  forms: string;
  design: string;
  lenses: string;
  formsGroup: string;
  formsReference: string;
  formsTutorial: string;
  api: string;
  recipes: string;
  transactions: string;
  more: string;
}

function nav(prefix: string, labels: Labels): DefaultTheme.NavItem[] {
  return [
    {
      text: labels.guide,
      link: `${prefix}/guide/models`,
      activeMatch: '/guide/(?!forms|examples)',
    },
    {
      text: labels.forms,
      link: `${prefix}/guide/forms`,
      activeMatch: '/guide/forms(?!-examples)',
    },
    {
      text: labels.examples,
      link: `${prefix}/guide/examples`,
      activeMatch: '/guide/(forms-)?examples',
    },
  ];
}

function sidebar(prefix: string, labels: Labels): DefaultTheme.SidebarItem[] {
  const page = (text: string, name: string) => ({
    text,
    link: `${prefix}/guide/${name}`,
  });

  return [
    {
      text: labels.current,
      items: [
        page(labels.models, 'models'),
        page(labels.whyModels, 'why-models'),
        page(labels.collections, 'collections'),
        page(labels.api, 'api'),
        page(labels.todoTutorial, 'todo-tutorial'),
        page(labels.lenses, 'lenses'),
        page(labels.recipes, 'recipes'),
        page(labels.design, 'design'),
        page(labels.transactions, 'transactions'),
        page(labels.upgrade, 'migration-0-13'),
        page(labels.originalMigration, 'from-effector-kit'),
        page(labels.examples, 'examples'),
      ],
    },
    {
      text: labels.formsGroup,
      items: [
        page(labels.formsReference, 'forms'),
        page(labels.api, 'forms-api'),
        page(labels.formsTutorial, 'forms-tutorial'),
        page(labels.examples, 'forms-examples'),
      ],
    },
    {
      text: labels.more,
      items: [page(labels.agents, 'agents')],
    },
  ];
}

const en: Labels = {
  guide: 'Guide',
  examples: 'Examples',
  current: '@effector-tools/models',
  models: 'Models',
  whyModels: 'Why use models?',
  collections: 'Object models',
  todoTutorial: 'Tutorial: todo list',
  upgrade: 'Upgrade Models',
  originalMigration: 'Migrating from @effector-kit/models',
  agents: 'Working with AI agents',
  forms: 'Forms',
  design: 'How it works: concepts',
  lenses: 'Selections',
  formsGroup: '@effector-tools/forms',
  formsReference: 'Overview',
  formsTutorial: 'Tutorial: order form',
  api: 'API reference',
  recipes: 'Recipes',
  transactions: 'Several models in one action',
  more: 'More',
};

const ru: Labels = {
  guide: 'Руководство',
  examples: 'Примеры',
  current: '@effector-tools/models',
  models: 'Модели',
  whyModels: 'Зачем нужны модели',
  collections: 'Объектные модели',
  todoTutorial: 'Учебник: список задач',
  upgrade: 'Обновление Models',
  originalMigration: 'Переход с @effector-kit/models',
  agents: 'Работа с ИИ-агентами',
  forms: 'Формы',
  design: 'Как устроено: концепции',
  lenses: 'Выборки',
  formsGroup: '@effector-tools/forms',
  formsReference: 'Обзор',
  formsTutorial: 'Учебник: форма заказа',
  api: 'Справочник по API',
  recipes: 'Рецепты',
  transactions: 'Несколько моделей в одном действии',
  more: 'Дополнительно',
};

// https://vitepress.dev/reference/site-config
export default defineConfig({
  title: 'effector-tools',
  // GitHub Pages serves a project site from /<repository>/.
  base: process.env.DOCS_BASE ?? '/effector-kit/',
  cleanUrls: true,
  lastUpdated: true,
  // Files for agents and decision records live next to the site sources,
  // but they are not pages of the site.
  srcExclude: ['agents/**', 'adr/**', 'public/skills/**'],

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
