import { GITHUB_SOURCE } from './site.constants.mjs';

const start = (label, slug) => ({ label, link: `/docs/getting-started/${slug}/` });
const guide = (label, slug) => ({ label, link: `/docs/guides/${slug}/` });
const reference = (label, slug) => ({ label, link: `/docs/reference/${slug}/` });

export const DOCS_HOME = '/docs/';

export function isDocumentationPath(path) {
  return path.startsWith(DOCS_HOME) || path.startsWith('/changelog/') || path === '/privacy/';
}

export function docsSectionPages(section) {
  return section.groups.flatMap(({ items }) => items);
}

export const DOCS_SECTIONS = [
  Object.freeze({
    label: 'Getting started',
    link: '/docs/getting-started/',
    icon: 'rocket',
    description: 'Build Soviff from source on macOS 15+, connect your local CLI agents and open your first worktree.',
    groups: [
      {
        label: 'Start using Soviff',
        items: [
          start('Build from source', 'installation'),
          start('First workspace', 'first-workspace'),
        ],
      },
    ],
  }),
  Object.freeze({
    label: 'Agents & crews',
    link: '/docs/agents/',
    icon: 'puzzle',
    description: 'Run Codex, Claude Code and Antigravity side by side, orchestrate worker crews and watch provider quotas.',
    groups: [
      {
        label: 'Coding agents',
        items: [
          guide('Agent crews & orchestration', 'orchestration'),
          guide('Providers, accounts & quotas', 'providers'),
        ],
      },
    ],
  }),
  Object.freeze({
    label: 'Workspaces & Git',
    link: '/docs/workspaces/',
    icon: 'code-branch',
    description: 'Isolate tasks in Git worktrees, edit diffs in place, stage hunks and review GitHub, GitLab and Jira.',
    groups: [
      {
        label: 'Code & review',
        items: [
          guide('Git worktrees & lifecycle', 'workspaces'),
          guide('Diffs, Git Graph & PR review', 'git-and-review'),
        ],
      },
    ],
  }),
  Object.freeze({
    label: 'Reference',
    link: '/docs/reference/',
    icon: 'open-book',
    description: 'Configure soviff.yaml hooks, learn every palette shortcut and check privacy details.',
    groups: [
      {
        label: 'Specs & shortcuts',
        items: [
          reference('soviff.yaml format', 'soviff-yaml'),
          reference('Keyboard shortcuts', 'keyboard-shortcuts'),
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
      ...groups,
    ],
  })),
];

export function docsSectionForPath(path) {
  return DOCS_SECTIONS.find(section =>
    section.link === path || docsSectionPages(section).some(item => item.link === path),
  );
}
