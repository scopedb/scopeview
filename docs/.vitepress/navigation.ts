import type { DefaultTheme } from 'vitepress';

// Keep primary guides and gallery scannable at a glance; collapse secondary sections by default.
export const sidebar = [
  {
    text: 'Guide',
    items: [
      { text: 'Overview', link: '/overview' },
      { text: 'Getting started', link: '/getting-started' },
      { text: 'Composed views · Preview', link: '/composition' },
      { text: 'Agent handoff', link: '/agents' },
      { text: 'Chart families', link: '/charts' },
      { text: 'Data format', link: '/data' },
      { text: 'Styling', link: '/styling' }
    ]
  },
  {
    text: 'Examples',
    items: [
      { text: 'View playground', link: '/playground' },
      { text: 'Chart gallery', link: '/examples' },
      { text: 'CLI example', link: '/cli-example' }
    ]
  },
  {
    text: 'Integration',
    collapsed: true,
    items: [
      { text: 'Frameworks', link: '/frameworks' },
      { text: 'SVG export', link: '/svg' },
      { text: 'HTML export', link: '/embedding' },
      { text: 'Metric charts', link: '/chart-component' },
      { text: 'Trace timeline', link: '/trace-component' },
      { text: 'Flame graph', link: '/flame-component' }
    ]
  },
  {
    text: 'API reference',
    collapsed: true,
    items: [
      { text: 'Headless API', link: '/headless' },
      { text: 'View API · Preview', link: '/view-api' },
      { text: 'Document options', link: '/options' },
      { text: 'CLI reference', link: '/cli' },
      { text: 'Web Components', link: '/api' },
      { text: 'View state & coordination', link: '/view-state' },
      { text: 'Design tokens', link: '/design-tokens' },
      { text: 'Custom rendering', link: '/canvas-infra' }
    ]
  }
] satisfies DefaultTheme.SidebarItem[];

export const nav = [
  { text: 'Playground', link: '/playground' },
  {
    text: 'Guide',
    link: '/overview',
    activeMatch:
      '^/(overview|getting-started|data|charts|frameworks|styling|embedding|composition|agents|svg)(\\.|$)'
  },
  {
    text: 'Chart gallery',
    link: '/examples',
    activeMatch: '^/(examples|cli-example|chart-component|trace-component|flame-component)(\\.|$)'
  },
  {
    text: 'API reference',
    link: '/headless',
    activeMatch:
      '^/(headless|view-api|options|cli|api|view-state|design-tokens|canvas-infra)(\\.|$)'
  }
] satisfies DefaultTheme.NavItem[];
