import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const sharp = require('sharp');
const { startTempPreview } = require('../tests/lib/temp-preview.cjs');

const out = resolve(process.env.TOVVU_DOCS_SCREENSHOT_DIR || 'apps/web/src/assets/screenshots');
const only = new Set(process.argv.slice(2));
const viewport = { width: 1200, height: 780 };

const search = `import { index } from "./index";

export type Result = { id: string; title: string; score: number };

export const pageSize = 20;

export function normalize(query: string) {
  return query.trim();
}

export async function search(query: string, page = 0): Promise<Result[]> {
  const rows = await index.find(normalize(query));
  const start = page * pageSize;
  return rows.slice(start, start + pageSize);
}
`;
const files = {
  'README.md': '# Harbor\n\nSearch service for the Harbor catalog.\n\n## Start\n\n```bash\nnpm install\nnpm run dev\n```\n\n| Script | What it does |\n| --- | --- |\n| `npm test` | Unit tests |\n| `npm run dev` | Local server on port 5173 |\n',
  'package.json': '{\n  "name": "harbor",\n  "scripts": {\n    "dev": "vite",\n    "test": "vitest run"\n  }\n}\n',
  'tovvu.yaml': 'scripts:\n  setup: npm ci\n  archive: npm run clean\n\nsetupAgentStartupPolicy: wait-for-setup\n\ndefaultTabs:\n  - title: Dev server\n    command: npm run dev\n    color: "#2f9e78"\n\nworktree:\n  sharedDirectories:\n    - node_modules\n',
  'src/index.ts': 'export { search } from "./search";\n',
  'src/search.ts': search,
  'src/search.test.ts': 'import { expect, it } from "vitest";\nimport { pageSize } from "./search";\n\nit("returns one page", () => {\n  expect(pageSize).toBe(20);\n});\n',
  'src/server.ts': 'import { search } from "./search";\n\nexport function handler(url: URL) {\n  const query = url.searchParams.get("q") ?? "";\n  return search(query);\n}\n',
};
const edits = {
  'src/search.ts': search
    .replace('pageSize = 20', 'pageSize = 50')
    .replace('return query.trim();', 'return query.trim().toLowerCase();')
    .replace('  const start = page * pageSize;\n', '  if (page < 0) return [];\n  const start = page * pageSize;\n'),
  'src/search.test.ts': 'import { expect, it } from "vitest";\nimport { normalize, pageSize } from "./search";\n\nit("returns one page", () => {\n  expect(pageSize).toBe(50);\n});\n\nit("ignores case", () => {\n  expect(normalize(" Tea ")).toBe("tea");\n});\n',
  'src/server.ts': 'import { search } from "./search";\n\nexport function handler(url: URL) {\n  const query = url.searchParams.get("q") ?? "";\n  const page = Number(url.searchParams.get("page") ?? 0);\n  return search(query, page);\n}\n',
};
const skills = {
  'review-go': 'Review Go code before a pull request.',
  'release-notes': 'Draft release notes from merged pull requests.',
  'write-migration': 'Write a reversible SQL migration and its test.',
};

async function post(url, method, data = {}) {
  const response = await fetch(`${url}/api/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  if (!response.ok) throw new Error(`${method}: ${await response.text()}`);
  return response.json();
}

async function put(base, name, text) {
  const file = join(base, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function seed(url) {
  await post(url, 'settings/set', { patch: { uiLanguage: 'en', themeMode: 'light', orchestrationEnabled: true, terminalGPU: false, permissions: { allowedTools: [], disallowedTools: [], rules: [
    { tool: 'Bash', pattern: 'git push', action: 'deny', scope: 'all', source: 'user' },
    { tool: 'Write', pattern: '.env', action: 'deny', scope: 'all', source: 'user' },
  ] } } });
  await post(url, 'settings/set', { patch: { spaces: [{ id: 'default', name: 'Work', color: 'blue', icon: 'briefcase', accounts: { Jira: 'demo', GitLab: 'work' } }] } });
  const rows = (await Promise.all(['atlas', 'beacon', 'harbor'].map(projectId => post(url, 'workspaces/list', { projectId })))).flat();
  const repo = rows.find(row => row.id === 'harbor-main').path;
  const home = dirname(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Alex', '-c', 'user.email=alex@example.test', ...args]);
  const commit = async (message, changes) => {
    for (const [name, text] of Object.entries(changes)) await put(repo, name, text);
    git('add', '-A');
    git('commit', '-qm', message);
  };
  const { 'src/server.ts': server, 'src/search.test.ts': test, ...base } = files;
  await commit('Add the search module', base);
  git('switch', '-qc', 'http-handler');
  await commit('Add the HTTP handler', { 'src/server.ts': server });
  git('switch', '-q', 'main');
  await commit('Cover the page size with a test', { 'src/search.test.ts': test });
  git('merge', '-q', '--no-edit', 'http-handler');
  git('tag', 'v1.0.0');
  for (const [name, text] of Object.entries(edits)) await put(repo, name, text);
  git('add', 'src/search.test.ts');
  for (const [name, description] of Object.entries(skills)) {
    await put(join(home, '.agents/skills', name), 'SKILL.md', `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  }
}

const kept = "'chat:cyc-done','chat:cyc-live','chat:cyc-approval','chat:cyc-plan'";

async function seedStats(state) {
  const values = [];
  const now = Date.now();
  for (let day = 0; day < 30; day++) {
    for (const [i, [thread, provider, model]] of [['cyc-done', 'codex', 'gpt-5.5'], ['cyc-mail', 'claude', 'opus']].entries()) {
      if ((day + i) % 6 === 0) continue;
      const input = (1 + (day * 11 + i * 7) % 19) * (4210 + 900 * i);
      const ended = new Date(now - day * 86400000 - i * 60000).toISOString().replace(/\.\d+Z/, 'Z');
      values.push(`('docs-${i}-${day}','${thread}','${ended}','${provider}','${model}','${day % 3 ? 'harbor' : 'atlas'}',${input},${Math.round(input / 5)},${Math.round(input / 3)},${input / 90000})`);
    }
  }
  const [folder] = (await readdir(state)).filter(name => name.startsWith('demo-'));
  execFileSync('sqlite3', [join(state, folder, 'tovvu.db'), `PRAGMA busy_timeout=5000; INSERT INTO usage_turn(id,thread_id,ended,provider,model,project_id,input,output,cached,cost) VALUES ${values.join(',')};
    UPDATE workspace_layouts SET layout_json=json_set(layout_json,
      '$.tabs',(SELECT json_group_array(json(value)) FROM json_each(layout_json,'$.tabs') WHERE json_extract(value,'$.id') IN (${kept})),
      '$.groups[0].tabOrder',json_array(${kept})) WHERE workspace_id='harbor-main';`]);
}

const project = { id: 'harbor', key: 'HAR', name: 'Harbor' };
const issue = (number, title, type, [id, name, categoryKey], assignee, priority) => ({
  key: `HAR-${number}`, id: String(number), project, siteId: 'demo', title, url: `https://jira.example.test/browse/HAR-${number}`,
  labels: ['search'], issueType: { id: type, name: type }, status: { id, name, categoryKey },
  assignee: { accountId: assignee, displayName: assignee }, priority: { id: priority, name: priority },
  createdAt: '2026-12-01', updatedAt: '2026-12-22',
});
const todo = ['todo', 'To do', 'new'];
const active = ['active', 'In progress', 'indeterminate'];
const done = ['done', 'Done', 'done'];
const issues = [
  issue(42, 'Paginate search results', 'Story', active, 'Alex', 'High'),
  issue(43, 'Retry failed uploads', 'Bug', active, 'Sam', 'Medium'),
  issue(44, 'Cache repeated queries', 'Task', todo, 'Alex', 'Medium'),
  issue(45, 'Document the search API', 'Task', todo, 'Kim', 'Low'),
  issue(38, 'Ignore case in queries', 'Bug', done, 'Alex', 'High'),
];
async function mockJira(page) {
  const jira = { connected: true, sites: [{ id: 'demo', displayName: 'Harbor Jira · Sam Rivera', siteUrl: 'https://jira.example.test', email: '' }] };
  await page.route('**/api/integrations/jira/status', route => route.fulfill({ json: jira }));
  await page.route('**/api/integrations/status', async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), jira } });
  });
  await page.route('**/api/jira/**', route => {
    const method = route.request().url().split('/api/jira/')[1];
    return route.fulfill({ json: { projects: [project], issues, issue: issues[0], worklogs: { worklogs: [], hoursPerDay: 8 } }[method] ?? [] });
  });
}

async function mockHostedReviews(page, github = false) {
  await mockJira(page);
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const sha = 'a413902ff00b423e5315e92e31504ac4f7942572';
  const pipeline = { id: 501, status: 'failed', sha, ref: 'pagination', createdAt: ago(11), username: 'alex', canRetry: true, duration: 144 };
  const mr = {
    projectId: 'harbor', provider: 'GitLab', repo: 'team/harbor', id: '!42', number: 42, title: 'HAR-42 · Paginate search results',
    url: 'https://gitlab.example.test/team/harbor/-/merge_requests/42', kind: 'MR', author: 'alex', assignees: ['alex'],
    participants: { alex: { name: 'Alex Morgan' }, sam: { name: 'Sam Rivera' }, kim: { name: 'Kim Novak' } },
    reviewers: ['sam', 'kim'], labels: ['search', 'performance'], labelColors: { performance: 'e27710', search: '277ad4' },
    branch: 'pagination', targetBranch: 'main', checks: 'failed', pipelineId: pipeline.id, state: 'opened', openThreads: 1, notesCount: 3, updated: ago(7),
    body: 'Return up to **50 results** per page. Handle empty queries and keep the result order stable across pages.',
  };
  const details = {
    headRefName: 'pagination', reviewers: mr.reviewers, approvals: 1, approvedBy: ['kim'], approval: { sha, allowed: true, remaining: 1 },
    comments: [
      { id: 'a', path: 'src/search.ts', line: 12, context: 'Line 12', text: 'Check the page index.', messages: [
        { author: 'sam', name: 'Sam Rivera', body: 'What happens when the page index is negative?', createdAt: ago(18) },
        { author: 'alex', name: 'Alex Morgan', body: 'I added a guard in the latest commit. The new test covers that case.', createdAt: ago(8) },
      ] },
      { id: 'b', path: '', individual: true, text: 'Ready to review.', messages: [
        { author: 'kim', name: 'Kim Novak', body: 'The result order looks good. Please check the last failing test.', createdAt: ago(2) },
      ] },
    ],
  };
  if (!github) {
    details.mergeSettings = {
      title: mr.title, state: mr.state, updated: mr.updated, draft: false, squash: true, removeSourceBranch: true,
      allowCollaboration: false, forceRemove: false, discussionLocked: false, milestoneId: 0, mergeAfter: '',
    };
  }
  if (github) {
    await page.route('**/api/settings/get', async route => {
      const settings = await (await route.fetch()).json();
      settings.spaces[0].accounts.GitHub = 'hub';
      await route.fulfill({ json: settings });
    });
    Object.assign(mr, {
      provider: 'GitHub', kind: 'PR', id: '#42', state: 'open', created: ago(57), headSha: sha,
      url: 'https://github.com/team/harbor/pull/42', title: 'Paginate search results',
      body: '## Summary\n\nReturn up to **50 results** per page. Keep the order stable across pages.\n\n- [x] Handle empty queries\n- [x] Cover negative page numbers',
    });
    details.item = mr;
    details.comments[0].context = '@@ -10,2 +10,3 @@\n export function search(page: number) {\n+  if (page < 0) return []\n   return results.slice(page * pageSize, (page + 1) * pageSize)';
    details.pull = {
      commits: 2, changedFiles: 3, additions: 48, deletions: 7, conversationCount: 3,
      checks: [{ name: 'Build', status: 'success' }, { name: 'Unit tests', status: 'failed' }],
      canLabel: true, canAssign: true, canWrite: true,
      mergeState: 'BLOCKED', mergeMethods: ['squash', 'merge'], participants: ['alex', 'sam', 'kim'],
    };
  }
  const jobs = [['build','compile','success'], ['test','lint','success'], ['test','unit','failed'], ['test','api','success'], ['deploy','preview','skipped']]
    .map(([stage, name, status], i) => ({ stage, name, status, id: 420 + i }));
  await page.route('**/api/integrations/accounts', route => route.fulfill({ json: {
    accounts: [{ provider: 'GitLab', id: 'work', login: 'sam', host: 'gitlab.example.test' },
      ...(github ? [{ provider: 'GitHub', id: 'hub', login: 'sam', host: 'github.com' }] : [])],
  } }));
  await page.route('**/api/hosted/source', route => route.fulfill({ json: mr.provider }));
  await page.route('**/api/hosted/inbox**', route => route.fulfill({ json: {
    inbox: [mr], 'inbox/detail': details,
    'inbox/card': { reactions: [], unavailable: ['reactions', 'issues', 'participants'], members: {}, merge: { allowed: true, status: 'ci_must_pass', checks: [] } },
    'inbox/pipelines': { pipelines: [pipeline], canRun: true, headSha: sha, sourceBranch: 'pagination' },
    'inbox/pipeline/jobs': { jobs, pipeline },
    'inbox/pipeline/log': { text: '$ npm test\nPASS  src/index.test.ts\nFAIL  src/search.test.ts\n\n  Expected: 50\n  Received: 20\n\n  at src/search.test.ts:5:21\nTests: 1 failed, 12 passed' },
  }[route.request().url().split('/api/hosted/')[1]] ?? [] }));
}

const home = '/#screen=workspaces&ws=harbor-main';
const chat = id => `${home}&tab=chat:${id}`;
const settings = id => `/#screen=settings&sec=${id}`;
const press = keys => page => page.keyboard.press(keys);
const seen = text => page => page.getByText(text).first().waitFor();
const cropDialog = page => page.getByRole('dialog').first();

async function openChanges(page) {
  const side = page.getByRole('complementary', { name: 'Right sidebar' });
  await side.getByRole('button', { name: 'Git', exact: true }).click();
  await side.locator('[data-file="src/server.ts"]').first().waitFor();
}

const shots = {
  'chat': { to: chat('cyc-done'), act: seen(/merged the duplicated/) },
  'chat-approval': { focus: true, to: chat('cyc-approval'), act: seen('npm install --save-dev vitest') },
  'chat-question': { focus: true, to: chat('cyc-question'), act: seen(/How many retries/) },
  'chat-plan': { focus: true, to: chat('cyc-plan'), act: seen(/Split the tokenizer/) },
  'chat-queue': { focus: true, to: chat('cyc-queue'), act: seen(/Also mention the new page size/) },
  'chat-limit': { focus: true, to: chat('cyc-limit'), act: seen('Claude limit hit') },
  'chat-subagents': { focus: true, to: chat('cyc-agents'), act: seen(/split the audit/) },
  'permissions': { focus: true, to: chat('cyc-done'), act: page => page.getByRole('button', { name: /^Permissions:/ }).click() },
  'activity': { to: chat('cyc-done'), act: page => page.getByRole('button', { name: 'Activity inbox', exact: true }).first().click() },
  'source-control': { to: chat('cyc-done'), act: openChanges },
  'diff': { to: chat('cyc-done'), act: async page => {
    await openChanges(page);
    await page.locator('.right-sidebar [data-file="src/server.ts"] .rs-path').first().click();
    await page.locator('.monaco-diff-editor').first().waitFor();
    await page.waitForTimeout(1500);
  } },
  'git-graph': { to: chat('cyc-done'), act: async page => {
    await openChanges(page);
    await page.getByRole('button', { name: 'More source control actions' }).click();
    await page.getByRole('menuitem', { name: 'Open Git Graph' }).click();
    await page.getByRole('region', { name: 'Git Graph' }).getByText('Add the HTTP handler').first().click();
  } },
  'editor': { to: chat('cyc-done'), act: async page => {
    await page.keyboard.press('Meta+p');
    await page.keyboard.type('server.ts');
    await page.getByRole('option', { name: /server\.ts/ }).first().click();
    await page.locator('.monaco-editor').first().waitFor();
  } },
  'terminal': { to: '/#screen=workspaces&ws=pagination&tab=terminal', act: async page => {
    await page.locator('.xterm-screen').first().waitFor();
    await page.waitForTimeout(2500);
    await page.locator('.xterm-screen').first().click();
    await page.keyboard.type('git status --short && git --no-pager log --oneline -3', { delay: 15 });
    await page.keyboard.press('Enter');
  } },
  'new-workspace': { to: chat('cyc-done'), act: press('Meta+Shift+n'), crop: cropDialog },
  'jump-palette': { to: chat('cyc-done'), act: press('Meta+j'), crop: cropDialog },
  'command-palette': { to: chat('cyc-done'), act: press('Meta+k'), crop: cropDialog },
  'workspace-menu': { to: chat('cyc-done'), act: page => page.locator('.ws-sidebar').getByText('retry-checks', { exact: true }).click({ button: 'right' }) },
  'usage': { to: chat('cyc-done'), act: page => page.getByRole('button', { name: /usage/i }).first().click() },
  'jira-board': { to: '/#screen=tasks&source=Jira', mock: mockJira, act: seen('Cache repeated queries') },
  'github-review': { to: '/#screen=tasks&source=GitHub', mock: page => mockHostedReviews(page, true), act: async page => {
    await page.locator('.gl-table-title').first().click();
    await page.locator('.review-code-line').first().waitFor();
  } },
  'gitlab-review': { to: '/#screen=tasks&source=GitLab', mock: mockHostedReviews, act: async page => {
    await page.locator('.gl-table-title').first().click();
    await page.locator('.review-thread').first().waitFor();
  } },
  'gitlab-pipeline': { to: '/#screen=tasks&source=GitLab', mock: mockHostedReviews, act: async page => {
    await page.locator('.gl-quick-ci').first().click();
    await page.locator('.gl-job-log pre').waitFor();
  } },
  'stats': { to: settings('stats'), crop: cropDialog },
  'skills': { to: settings('skills'), crop: cropDialog, act: seen('review-go') },
  'home': { to: chat('cyc-done'), act: page => page.getByRole('button', { name: 'Home', exact: true }).first().click() },
  'onboarding': { to: '/#/welcome', fresh: true },
  'settings-providers': { to: settings('agents'), crop: cropDialog },
  'settings-agent-rules': { to: settings('agents'), crop: cropDialog, act: page => page.locator('#agent-rules').scrollIntoViewIfNeeded() },
  'settings-orchestration': { to: settings('orchestration'), crop: cropDialog },
  'settings-team': { to: settings('orchestration'), crop: cropDialog, act: async page => {
    await page.getByRole('radio', { name: 'Teams', exact: true }).click();
    await page.getByRole('button', { name: 'Create team' }).first().click();
    await page.locator('.team-name-field input').first().fill('Development');
  } },
  'settings-appearance': { to: settings('appearance'), crop: cropDialog },
  'settings-shortcuts': { to: settings('shortcuts'), crop: cropDialog },
  'settings-workspaces': { to: settings('workspace-cleanup'), crop: cropDialog },
  'settings-integrations': { to: settings('integrations'), crop: cropDialog, mock: async page => {
    await mockHostedReviews(page);
    await page.route('**/api/integrations/project-hosts', route => route.fulfill({ json: Object.fromEntries(['atlas', 'beacon', 'harbor'].map(id => [id, 'gitlab.example.test'])) }));
  } },
  'settings-notifications': { to: settings('notifications'), crop: cropDialog },
};

async function capture(browser, url, name, shot) {
  const size = shot.focus ? { width: 900, height: 560 } : viewport;
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-US', reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  try {
    await page.route('**/api/**', async route => {
      if (/events|stream/.test(route.request().url())) return route.fallback();
      const response = await route.fetch().catch(() => null);
      if (!response) return route.abort().catch(() => {});
      const body = await response.text();
      await route.fulfill({ response, body: body.replaceAll('Fake Agent Model', 'GPT-5.5').replaceAll('1796385600', String(Math.floor(Date.now() / 1000) + 8100)) }).catch(() => {});
    }, { times: 1e6 });
    if (shot.mock) await shot.mock(page);
    await page.goto(url + shot.to);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1800);
    if (shot.focus) {
      await page.keyboard.press('Meta+b');
      if (await page.locator('.right-sidebar').isVisible()) await page.keyboard.press('Meta+Alt+b');
      await page.waitForTimeout(400);
    }
    await shot.act?.(page);
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) walker.currentNode.data = walker.currentNode.data.replace(/\/\S*\/tovvu-docs-[^/]+\/state\/demo-\d+/g, '~/Library/Application Support/Tovvu');
    });
    const box = shot.crop && await shot.crop(page).boundingBox();
    const pad = 26;
    const x = box && Math.max(0, box.x - pad);
    const y = box && Math.max(0, box.y - pad);
    const clip = box ? { x, y, width: Math.min(size.width, box.x + box.width + pad) - x, height: Math.min(size.height, box.y + box.height + pad) - y } : undefined;
    const image = await page.screenshot({ clip, animations: 'disabled', caret: 'hide' });
    await sharp(image).png({ palette: true, quality: 92 }).toFile(join(out, `${name}.png`));
    console.log(`saved ${name}`);
    return true;
  } catch (error) {
    console.error(`failed ${name}: ${error.message.split('\n')[0]}`);
    if (process.env.TOVVU_DOCS_DEBUG) await page.screenshot({ path: join(process.env.TOVVU_DOCS_DEBUG, `${name}.png`) });
    return false;
  } finally {
    await context.close();
  }
}

await mkdir(out, { recursive: true });
const selected = Object.entries(shots).filter(([name]) => !only.size || only.has(name));
const cleanHome = await mkdtemp(join(tmpdir(), 'tovvu-docs-home-'));
const browser = await chromium.launch();
let failed = 0;
try {
  for (const fresh of [false, true]) {
    const group = selected.filter(([, shot]) => Boolean(shot.fresh) === fresh);
    if (!group.length) continue;
    const env = { ...process.env, HOME: cleanHome, GOPATH: execFileSync('go', ['env', 'GOPATH'], { encoding: 'utf8' }).trim(), GOCACHE: execFileSync('go', ['env', 'GOCACHE'], { encoding: 'utf8' }).trim() };
    delete env.CODEX_HOME;
    delete env.CLAUDE_CONFIG_DIR;
    const preview = await startTempPreview('tovvu-docs-', env, fresh ? {} : { fixture: 'agent-cycle' });
    try {
      if (fresh) await post(preview.url, 'settings/set', { patch: { uiLanguage: 'en', themeMode: 'light' } });
      else {
        await seed(preview.url);
        await seedStats(preview.state);
      }
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let next = group.shift(); next; next = group.shift()) if (!await capture(browser, preview.url, ...next)) failed++;
      }));
    } finally {
      await preview.close();
    }
  }
} finally {
  await browser.close();
  await rm(cleanHome, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
