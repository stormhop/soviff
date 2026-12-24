import { getCollection } from 'astro:content';
import { DOCS_HOME, DOCS_SECTIONS, docsSectionPages, docsTopicPages, isDocumentationPath } from '../../docs.sidebar.mjs';
import { SITE_NAME } from '../../site.constants.mjs';
import { absolute } from '../../site.config.mjs';

type SidebarItem = { label: string; link: string };

export type LlmsPage = { group: string; label: string; link: string; url: string; mdPath: string; mdUrl: string; description: string; body: string };

export const LLMS_SUMMARY =
  'Soviff is an open-source (Apache-2.0) desktop workspace for the coding agents installed on your computer. It runs Codex, Claude Code and Antigravity side by side in Git worktrees and reviews their changes in one window. No Soviff account, no cloud.';

export const LLMS_DETAILS = [
  'Each workspace is a checkout or a Git worktree with its own chats, terminals and tabs. Agents are local CLIs that use your own sign-ins. Soviff adds approvals, agent rules, turn undo, teams with a coordinator and a reviewer, usage limits, an editable diff, Git Graph and GitHub, GitLab and Jira.',
  'Soviff is in beta. Ready-made builds for macOS 15 or later and an early Windows 11 preview are at https://github.com/stormhop/soviff/releases/latest.',
];

export function markdownPath(link: string): string {
  const clean = link.replace(/^\/+|\/+$/g, '');
  return clean ? `/${clean}.md` : '/index.md';
}

export function formatLlmsPage(page: Pick<LlmsPage, 'label' | 'url' | 'description' | 'body'>): string {
  return [
    `# ${page.label}`,
    '',
    `Source: ${page.url}`,
    '',
    ...(page.description ? [`> ${page.description}`, ''] : []),
    page.body,
    '',
  ].join('\n');
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&amp;': '&' };

function removeTags(text: string): string {
  let previous;
  do {
    previous = text;
    text = text.replace(/<\/?[A-Za-z][A-Za-z0-9.-]*(\s[^<>]*)?\/?>/g, '');
  } while (text !== previous);
  return text;
}

function stripTags(line: string): string {
  const withCode = line.replace(/<code>([\s\S]*?)<\/code>/g, (_, code: string) => `\`${code}\``);
  return withCode
    .split(/(`[^`]*`)/)
    .map(part => (part.startsWith('`') ? part : removeTags(part)))
    .join('')
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, entity => ENTITIES[entity]);
}

export function cleanBody(body: string): string {
  let fenced = false;
  const lines: string[] = [];
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      lines.push(line);
      continue;
    }
    if (fenced) {
      lines.push(line);
      continue;
    }
    if (/^\s*import\s.+from\s/.test(line) || /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line)) continue;
    const text = stripTags(line);
    if (text.trim() === '' && line.trim() !== '') continue;
    lines.push(text === line ? line : text.trim());
  }
  return lines
    .join('\n')
    .replace(/\]\(\/(?!\/)/g, `](${absolute('/')}`)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function pageLink(id: string): string {
  const slug = id.replace(/(^|\/)index$/, '').replace(/\/$/, '');
  return slug ? `/${slug}/` : '/';
}

export async function llmsPages(): Promise<LlmsPage[]> {
  const entries = await getCollection('docs');
  const byLink = new Map(entries.map(entry => [pageLink(entry.id), entry]));
  const pages: LlmsPage[] = [];
  const add = (group: string, item: SidebarItem) => {
    if (!item.link.startsWith('/')) return;
    const entry = byLink.get(item.link);
    if (!entry) return;
    const topics: SidebarItem[] = docsTopicPages(item.link);
    const cleaned = cleanBody(entry.body ?? '');
    const section = DOCS_SECTIONS.find(s => s.link === item.link);
    const childLinks: SidebarItem[] = section
      ? section.groups.flatMap(g => g.items as SidebarItem[]).filter(child => child.link.startsWith('/'))
      : topics;
    const topicLines = childLinks.map(topic => {
      const desc = byLink.get(topic.link)?.data.description ?? '';
      return `- [${topic.label}](${absolute(markdownPath(topic.link))})${desc ? `: ${desc}` : ''}`;
    });
    const listHeading = section ? '## In this section' : '## In this guide';
    const body = topicLines.length
      ? [cleaned, listHeading, topicLines.join('\n')].filter(Boolean).join('\n\n')
      : cleaned;
    const mdPath = markdownPath(item.link);
    pages.push({
      group,
      label: item.label,
      link: item.link,
      url: absolute(item.link),
      mdPath,
      mdUrl: absolute(mdPath),
      description: entry.data.description ?? '',
      body,
    });
  };
  add('Docs', { label: 'Overview', link: DOCS_HOME });
  for (const section of DOCS_SECTIONS) {
    add(section.label, { label: section.label, link: section.link });
    for (const item of docsSectionPages(section)) add(section.label, item);
  }
  return pages;
}

export async function markdownPages(): Promise<LlmsPage[]> {
  const listed = await llmsPages();
  const seen = new Set(listed.map(page => page.link));
  const entries = await getCollection('docs');
  const extra: LlmsPage[] = [];
  for (const entry of entries) {
    const link = pageLink(entry.id);
    if (seen.has(link) || !isDocumentationPath(link)) continue;
    const mdPath = markdownPath(link);
    extra.push({
      group: 'Docs',
      label: entry.data.title,
      link,
      url: absolute(link),
      mdPath,
      mdUrl: absolute(mdPath),
      description: entry.data.description ?? '',
      body: cleanBody(entry.body ?? ''),
    });
  }
  return [...listed, ...extra];
}

export function markdownResponse(body: string): Response {
  return new Response(`${body.trim()}\n`, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}

export function textResponse(body: string): Response {
  return new Response(`${body.trim()}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

export function llmsHeader(): string {
  return [`# ${SITE_NAME}`, '', `> ${LLMS_SUMMARY}`, '', ...LLMS_DETAILS.flatMap(line => [line, ''])].join('\n');
}
