import type { APIRoute } from 'astro';
import { SITE_NAME, SITE_TAGLINE } from '../../site.constants.mjs';

export const GET: APIRoute = ({ site }) => {
  const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  const root = site ? new URL(base, site).href : base;
  const lines = [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_TAGLINE}`,
    '',
    '## Key pages',
    '',
    `- [Home](${root})`,
    `- [Build from source](${root}download/)`,
    `- [Documentation](${root}docs/)`,
    `- [Agent crews & orchestration](${root}docs/guides/orchestration/)`,
    `- [Providers, accounts & quotas](${root}docs/guides/providers/)`,
    `- [Git worktrees & lifecycle](${root}docs/guides/workspaces/)`,
    `- [Diffs, Git Graph & PR review](${root}docs/guides/git-and-review/)`,
    `- [soviff.yaml reference](${root}docs/reference/soviff-yaml/)`,
    `- [Keyboard shortcuts](${root}docs/reference/keyboard-shortcuts/)`,
    `- [Changelog](${root}changelog/)`,
    `- [Privacy & local storage](${root}privacy/)`,
  ];

  return new Response(`${lines.join('\n')}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
