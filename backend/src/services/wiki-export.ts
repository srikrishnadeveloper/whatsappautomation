/**
 * Privacy-preserving export of daily automation summaries to a markdown wiki.
 * Raw WhatsApp/Gmail message bodies are never included in generated markdown.
 */

import type { DailySummaryData } from './daily-summary';
import { fetchWithTimeout } from '../utils/with-timeout';
import { localDateString, localTodayString } from './local-date';


export class GitHubWriteTimeoutError extends Error {
  readonly indeterminate = true;

  constructor() {
    super('GitHub contents write timed out after the outcome became indeterminate');
    this.name = 'GitHubWriteTimeoutError';
  }
}

export interface WikiExportOptions {
  includeSenders?: boolean;
  includeTasks?: boolean;
}

export interface GitHubWriteResult {
  path: string;
  url?: string;
  commitUrl?: string;
}

const GITHUB_API = 'https://api.github.com';

export function redactSensitive(value: string): string {
  return String(value || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/https?:\/\/[^\s)]+/gi, '[url]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[phone/number]')
    .replace(/\b\d{8,}\b/g, '[number]');
}

function yamlQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function dayKey(iso: string): string {
  // Owner-local day buckets: the wiki export is a diary of the owner's days,
  // and UTC boundaries would scatter late-evening/early-morning IST activity
  // across the wrong dates.
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? localTodayString() : localDateString(d);
}

function privateNarrative(data: DailySummaryData): string {
  const date = new Date(data.date).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  });
  const s = data.stats;
  if (s.totalMessages === 0) {
    return `On ${date}, no WhatsApp or Gmail messages were recorded by the automation system.`;
  }
  const parts = [
    `On ${date}, the automation system recorded ${s.totalMessages} messages across ${s.totalSenders} ${s.totalSenders === 1 ? 'conversation' : 'conversations'}.`,
  ];
  if (s.urgentMessages) parts.push(`${s.urgentMessages} ${s.urgentMessages === 1 ? 'message was' : 'messages were'} high priority.`);
  if (s.tasksCreated) parts.push(`${s.tasksCreated} new ${s.tasksCreated === 1 ? 'task was' : 'tasks were'} created.`);
  if (s.tasksCompleted) parts.push(`${s.tasksCompleted} ${s.tasksCompleted === 1 ? 'task was' : 'tasks were'} completed.`);
  return parts.join(' ');
}

export function buildWikiMarkdown(data: DailySummaryData, options: WikiExportOptions = {}): string {
  const date = dayKey(data.date);
  const now = new Date().toISOString();
  const lines: string[] = [
    '---',
    `title: ${yamlQuote(`WhatsApp Daily Summary — ${date}`)}`,
    'tags: [whatsapp, automation, daily-summary]',
    `created: ${date}`,
    `updated: ${now.slice(0, 10)}`,
    'sources: [whatsappautomation]',
    '---',
    '',
    `# WhatsApp Daily Summary — ${date}`,
    '',
    privateNarrative(data),
    '',
    '> Privacy note: raw message bodies are intentionally omitted. Contact names and task titles are included only when selected at export time, with emails, URLs, phone numbers, and long numeric identifiers redacted.',
    '',
    '## Statistics',
    '',
    '| Metric | Value |',
    '|--------|-------|',
    `| Messages | ${data.stats.totalMessages} |`,
    `| Conversations | ${data.stats.totalSenders} |`,
    `| High-priority messages | ${data.stats.urgentMessages} |`,
    `| Tasks created | ${data.stats.tasksCreated} |`,
    `| Tasks completed | ${data.stats.tasksCompleted} |`,
  ];

  const categories = Object.entries(data.stats.categories || {}).sort((a, b) => b[1] - a[1]);
  if (categories.length) {
    lines.push('', '## Categories', '', '| Category | Messages |', '|----------|----------|');
    for (const [category, count] of categories) {
      lines.push(`| ${redactSensitive(category)} | ${count} |`);
    }
  }

  if (data.highlights.length) {
    lines.push('', '## Highlights', '');
    for (const highlight of data.highlights) {
      lines.push(`- ${redactSensitive(highlight)}`);
    }
  }

  if (options.includeSenders && data.stats.topSenders.length) {
    lines.push('', '## Most Active Contacts', '', '| Contact | Messages |', '|---------|----------|');
    for (const row of data.stats.topSenders) {
      lines.push(`| ${redactSensitive(row.sender)} | ${row.count} |`);
    }
  }

  if (options.includeTasks) {
    if (data.tasks.created.length) {
      lines.push('', '## Tasks Created', '');
      for (const task of data.tasks.created) {
        lines.push(`- [ ] ${redactSensitive(task.title)}${task.priority ? ` (${task.priority})` : ''}`);
      }
    }
    if (data.tasks.completed.length) {
      lines.push('', '## Tasks Completed', '');
      for (const task of data.tasks.completed) {
        lines.push(`- [x] ${redactSensitive(task.title)}${task.priority ? ` (${task.priority})` : ''}`);
      }
    }
  }

  lines.push('', '---', '', `Exported from whatsappautomation at ${now}.`, '');
  return lines.join('\n');
}

export function wikiPathForDate(dateIso: string): string {
  return `wiki/personal/whatsapp-daily-${dayKey(dateIso)}.md`;
}

function validateRepo(repo: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
}

async function githubError(res: Response): Promise<Error> {
  let message = `GitHub API returned ${res.status}`;
  try {
    const json: any = await res.json();
    if (json?.message && typeof json.message === 'string') {
      message += `: ${json.message}`;
    }
  } catch {
    // Keep the status-only message.
  }
  return new Error(message);
}

export async function writeWikiMarkdownToGitHub(markdown: string, dateIso: string): Promise<GitHubWriteResult> {
  const token = (process.env.JOS_WIKI_GITHUB_TOKEN || '').trim();
  const repo = (process.env.JOS_WIKI_REPO || '').trim();
  const branch = (process.env.JOS_WIKI_BRANCH || 'master').trim() || 'master';
  if (!token || !repo) {
    throw new Error('JOS wiki export is not configured: set JOS_WIKI_GITHUB_TOKEN and JOS_WIKI_REPO');
  }
  if (!validateRepo(repo)) {
    throw new Error('JOS_WIKI_REPO must be in owner/repository form');
  }

  const relPath = wikiPathForDate(dateIso);
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'whatsappautomation-wiki-export',
  };

  let sha: string | undefined;
  const existing = await fetchWithTimeout(`${GITHUB_API}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, { headers });
  if (existing.ok) {
    const json: any = await existing.json();
    sha = json.sha;
  } else if (existing.status !== 404) {
    throw await githubError(existing);
  }

  let put: Response;
  try {
    put = await fetchWithTimeout(`${GITHUB_API}/repos/${repo}/contents/${encodedPath}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: `whatsapp automation: daily summary ${dayKey(dateIso)}`,
        content: Buffer.from(markdown, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });
  } catch (error: any) {
    // Aborting the client does not prove GitHub did not accept the contents
    // write. Retrying remains safe because this route always reads and updates
    // the same deterministic daily path, but the caller must not report a
    // possibly successful write as a clean failure.
    if (error?.name === 'TimeoutError') throw new GitHubWriteTimeoutError();
    throw error;
  }
  if (!put.ok) {
    throw await githubError(put);
  }
  const json: any = await put.json();
  return {
    path: relPath,
    url: json?.content?.html_url,
    commitUrl: json?.commit?.html_url,
  };
}
