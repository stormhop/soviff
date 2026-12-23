import { GITHUB_SOURCE } from './site.constants.mjs';
import { DOCS_TOPICS } from './docs.topics.mjs';

const start = (label, slug, expanded = false) => ({ label, link: `/docs/getting-started/${slug}/`, expanded });
const guide = (label, slug, expanded = false) => ({ label, link: `/docs/guides/${slug}/`, expanded });
const reference = (label, slug, expanded = false) => ({ label, link: `/docs/reference/${slug}/`, expanded });

export const DOCS_HOME = '/docs/';

export function isDocumentationPath(path) {
  return path.startsWith(DOCS_HOME) || path.startsWith('/changelog/') || path === '/privacy/';
}

export function docsTopicPages(link) {
  return (DOCS_TOPICS[link] ?? []).map(([slug, label]) => ({ label, link: `${link}${slug}/` }));
}

export function docsSectionPages(section) {
  return section.groups.flatMap(({ items }) => items.flatMap(item => [item, ...docsTopicPages(item.link)]));
}

export function docsParentTopic(path, section) {
  return section?.groups.flatMap(group => group.items).find(item =>
    docsTopicPages(item.link).some(page => page.link === path),
  );
}

function sidebarItem({ expanded = false, ...item }) {
  const pages = docsTopicPages(item.link);
  if (!pages.length) return item;
  return {
    label: item.label,
    collapsed: !expanded,
    items: [{ ...item, label: 'Overview' }, ...pages],
  };
}

export const DOCS_SECTIONS = [
  Object.freeze({
    label: 'Getting started',
    link: '/docs/getting-started/',
    icon: 'rocket',
    description: 'Build Soviff, sign in to your agents, open a project and follow step-by-step tutorials.',
    groups: [
      {
        label: 'Start using Soviff',
        items: [
          start('Installation', 'installation', true),
          start('Your first workspace', 'first-workspace'),
          start('A tour of the window', 'window'),
          start('Tutorials', 'tutorials', true),
        ],
      },
    ],
  }),
  Object.freeze({
    label: 'Agents',
    link: '/docs/agents/',
    icon: 'comment-alt',
    description: 'Chat with Codex, Claude Code and Antigravity, decide what they may do and watch your limits.',
    groups: [
      {
        label: 'Work with an agent',
        items: [
          guide('Chat', 'chat', true),
          guide('Skills and MCP servers', 'skills-and-mcp'),
        ],
      },
      {
        label: 'Providers',
        items: [guide('Providers, accounts & limits', 'providers', true)],
      },
    ],
  }),
  Object.freeze({
    label: 'Teams',
    link: '/docs/teams/',
    icon: 'puzzle',
    description: 'Save a coordinator, a worker and a reviewer, then hand them a task in plain language.',
    groups: [
      {
        label: 'Work as a team',
        items: [guide('Teams and orchestration', 'orchestration', true)],
      },
    ],
  }),
  Object.freeze({
    label: 'Workspaces & Git',
    link: '/docs/workspaces/',
    icon: 'code-branch',
    description: 'Give every task its own Git worktree, edit diffs in place, commit and open the pull request.',
    groups: [
      {
        label: 'Code & review',
        items: [
          guide('Workspaces', 'workspaces', true),
          guide('Git and review', 'git-and-review', true),
        ],
      },
      {
        label: 'Issues & pull requests',
        items: [guide('GitHub, GitLab & Jira', 'integrations', true)],
      },
    ],
  }),
  Object.freeze({
    label: 'Reference',
    link: '/docs/reference/',
    icon: 'open-book',
    description: 'Look up the editor and terminal, settings, shortcuts, soviff.yaml and the soviff command.',
    groups: [
      {
        label: 'Desktop app',
        items: [
          guide('Editor, terminal & palettes', 'tools', true),
          reference('Keyboard shortcuts', 'keyboard-shortcuts'),
          reference('Settings', 'settings', true),
        ],
      },
      {
        label: 'Files & commands',
        items: [
          reference('soviff.yaml', 'soviff-yaml'),
          reference('soviff CLI', 'cli'),
          reference('Glossary', 'glossary'),
        ],
      },
    ],
  }),
  Object.freeze({
    label: 'Help',
    link: '/docs/help/',
    icon: 'question-circle',
    description: 'Fix common problems, read the FAQ and see where your data lives.',
    groups: [
      {
        label: 'Get support',
        items: [
          { label: 'Troubleshooting', link: '/docs/troubleshooting/', expanded: true },
          { label: 'FAQ', link: '/docs/faq/' },
        ],
      },
      {
        label: 'About Soviff',
        items: [
          { label: 'Privacy & local storage', link: '/privacy/' },
          { label: 'Changelog', link: '/changelog/' },
          { label: 'GitHub repository', link: GITHUB_SOURCE, attrs: { target: '_blank' } },
        ],
      },
    ],
  }),
];

export const DOCS_SIDEBAR = [
  { label: 'Overview', link: DOCS_HOME },
  ...DOCS_SECTIONS.map(({ label, link, groups }) => ({
    label,
    collapsed: true,
    items: [
      { label: 'Overview', link },
      ...groups.map(group => ({ ...group, items: group.items.map(sidebarItem) })),
    ],
  })),
];

export function docsSectionForPath(path) {
  return DOCS_SECTIONS.find(section =>
    section.link === path || docsSectionPages(section).some(item => item.link === path),
  );
}
