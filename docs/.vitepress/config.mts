import { defineConfig, type DefaultTheme } from 'vitepress';

const repository = 'https://github.com/Olovyannikov/effector-kit';

interface Labels {
  guide: string;
  examples: string;
  current: string;
  keyedModels: string;
  keyedTutorial: string;
  keyedMigration: string;
  agents: string;
  forms: string;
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
      text: labels.current,
      items: [
        page(labels.keyedModels, 'keyed-models'),
        page(labels.keyedTutorial, 'keyed-tutorial'),
        page(labels.forms, 'forms'),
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
  current: 'effector-models',
  keyedModels: 'Overview and reference',
  keyedTutorial: 'Tutorial: todo list',
  keyedMigration: 'Migrating from @effector-kit/models',
  agents: 'Working with AI agents',
  forms: 'Forms',
};

const ru: Labels = {
  guide: 'Руководство',
  examples: 'Примеры',
  current: 'effector-models',
  keyedModels: 'Обзор и справочник',
  keyedTutorial: 'Учебник: список задач',
  keyedMigration: 'Переход с @effector-kit/models',
  agents: 'Работа с ИИ-агентами',
  forms: 'Формы',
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
