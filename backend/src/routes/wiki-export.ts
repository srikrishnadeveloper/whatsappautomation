/**
 * Wiki export API. Produces privacy-preserving markdown from daily summaries
 * and optionally writes it to the user's JOS wiki through server-side GitHub
 * credentials. Raw message bodies are never exported.
 */

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { buildDailySummary } from '../services/daily-summary';
import { buildWikiMarkdown, writeWikiMarkdownToGitHub, wikiPathForDate } from '../services/wiki-export';

const router = Router();

// Exporting can write to an external GitHub repository, so keep it much tighter
// than the general API limit even though every route is already authenticated.
router.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many wiki export requests. Please try again later.' },
}));

function boolParam(value: unknown): boolean {
  return value === true || value === 'true' || value === '1' || value === 'yes';
}

function optionsFrom(req: any) {
  const source = { ...(req.query || {}), ...(req.body || {}) };
  return {
    includeSenders: boolParam(source.includeSenders),
    includeTasks: boolParam(source.includeTasks),
    date: source.date as string | undefined,
    write: boolParam(source.write),
  };
}

router.get('/daily', async (req, res) => {
  try {
    const opts = optionsFrom(req);
    const summary = await buildDailySummary(req.userId, req.supabaseToken, opts.date);
    const markdown = buildWikiMarkdown(summary, opts);
    res.json({
      success: true,
      data: {
        markdown,
        path: wikiPathForDate(summary.date),
        privacy: {
          rawMessagesIncluded: false,
          sendersIncluded: opts.includeSenders,
          tasksIncluded: opts.includeTasks,
        },
      },
    });
  } catch (error: any) {
    console.error('Error building wiki export:', error);
    res.status(500).json({ success: false, error: 'Wiki export failed' });
  }
});

router.post('/daily', async (req, res) => {
  try {
    const opts = optionsFrom(req);
    const summary = await buildDailySummary(req.userId, req.supabaseToken, opts.date);
    const markdown = buildWikiMarkdown(summary, opts);

    if (!opts.write) {
      return res.json({
        success: true,
        data: { markdown, path: wikiPathForDate(summary.date), written: false },
      });
    }

    const allowedUser = (process.env.JOS_WIKI_ALLOWED_USER_ID || '').trim();
    if (!allowedUser) {
      return res.status(503).json({
        success: false,
        error: 'JOS wiki write is not configured. Set JOS_WIKI_ALLOWED_USER_ID, JOS_WIKI_GITHUB_TOKEN, and JOS_WIKI_REPO.',
      });
    }
    if (allowedUser !== req.userId) {
      return res.status(403).json({ success: false, error: 'This user is not allowed to write to the configured JOS wiki' });
    }

    const result = await writeWikiMarkdownToGitHub(markdown, summary.date);
    return res.json({ success: true, data: { ...result, written: true } });
  } catch (error: any) {
    console.error('Error writing wiki export:', error);
    if (error?.indeterminate) {
      return res.status(502).json({
        success: false,
        error: 'Wiki export outcome could not be verified. Retrying is safe because the same daily wiki path is reused.',
      });
    }
    return res.status(500).json({ success: false, error: 'Wiki export failed' });
  }
});

export default router;
