/**
 * Classification API Route
 * Classify message content using rule-based and AI classifiers
 */

import { Router } from 'express';
import { classifyWithML, isMLClassifierReady, getMLClassifierStatus } from '../classifier/ml';

const router = Router();

// Keyword lists for classification
const WORK_KEYWORDS = [
  'meeting', 'deadline', 'project', 'report', 'presentation', 'client',
  'budget', 'proposal', 'schedule', 'conference', 'task', 'deliverable',
  'sprint', 'review', 'approval', 'invoice', 'contract', 'urgent', 'asap', 'priority'
];

const STUDY_KEYWORDS = [
  'assignment', 'exam', 'homework', 'lecture', 'study', 'thesis', 'research',
  'paper', 'quiz', 'test', 'tutorial', 'class', 'course', 'semester', 'grade',
  'professor', 'submit', 'due date', 'chapter', 'textbook'
];

const IGNORE_KEYWORDS = [
  'good morning', 'good night', 'how are you', 'thanks', 'thank you', 'ok',
  'okay', 'lol', 'haha', 'nice', 'cool', 'awesome', 'congratulations',
  'happy birthday', 'good luck', 'take care', 'bye', 'see you', 'offer',
  'discount', 'sale', 'buy now', 'click here', 'forwarded', 'limited time'
];

const URGENCY_KEYWORDS = ['urgent', 'asap', 'immediately', 'emergency', 'critical', 'important', 'now', 'today'];

const ACTION_VERBS = ['send', 'submit', 'complete', 'finish', 'review', 'check', 'prepare', 'create', 'update'];

// Substring matching produced systematic false positives: "ok" matched inside
// "broken" (a facilities report silently ignored at 0.9 confidence), "now"
// inside "know" (every "I don't know" became urgent), "test" inside "latest".
// Match keywords on word boundaries instead; multi-word phrases keep their
// internal spaces literal.
const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const boundaryRegex = (keyword: string): RegExp =>
  new RegExp(`\\b${keyword.split(' ').map(escapeRegex).join('\\s+')}\\b`, 'i');
const matchesKeyword = (lowerContent: string, keyword: string): boolean =>
  boundaryRegex(keyword).test(lowerContent);

interface ClassificationResult {
  category: 'work' | 'study' | 'personal' | 'ignore';
  priority: 'urgent' | 'high' | 'medium' | 'low';
  confidence: number;
  keywords_matched: string[];
  has_deadline: boolean;
  has_action_verb: boolean;
  decision: 'create' | 'ignore' | 'review';
}

export function classifyMessage(content: string): ClassificationResult {
  const lowerContent = content.toLowerCase();
  
  const workMatches: string[] = [];
  const studyMatches: string[] = [];
  const ignoreMatches: string[] = [];
  const urgencyMatches: string[] = [];
  const actionMatches: string[] = [];

  // Check keywords
  WORK_KEYWORDS.forEach(k => { if (matchesKeyword(lowerContent, k)) workMatches.push(k); });
  STUDY_KEYWORDS.forEach(k => { if (matchesKeyword(lowerContent, k)) studyMatches.push(k); });
  IGNORE_KEYWORDS.forEach(k => { if (matchesKeyword(lowerContent, k)) ignoreMatches.push(k); });
  URGENCY_KEYWORDS.forEach(k => { if (matchesKeyword(lowerContent, k)) urgencyMatches.push(k); });
  ACTION_VERBS.forEach(k => { if (matchesKeyword(lowerContent, k)) actionMatches.push(k); });

  // Check for deadline patterns
  const deadlinePatterns = /tomorrow|today|by\s+\w+day|deadline|due|next week|end of/i;
  const has_deadline = deadlinePatterns.test(content);

  // Determine category
  let category: 'work' | 'study' | 'personal' | 'ignore';
  let confidence: number;
  let keywords_matched: string[];

  if (ignoreMatches.length > 0 && workMatches.length === 0 && studyMatches.length === 0) {
    category = 'ignore';
    confidence = 0.9;
    keywords_matched = ignoreMatches;
  } else if (workMatches.length > studyMatches.length) {
    category = 'work';
    confidence = Math.min(0.5 + workMatches.length * 0.1, 1);
    keywords_matched = workMatches;
  } else if (studyMatches.length > workMatches.length) {
    category = 'study';
    confidence = Math.min(0.5 + studyMatches.length * 0.1, 1);
    keywords_matched = studyMatches;
  } else if (workMatches.length > 0 && studyMatches.length > 0) {
    category = 'work';
    confidence = 0.6;
    keywords_matched = [...workMatches, ...studyMatches];
  } else {
    category = 'personal';
    confidence = 0.3;
    keywords_matched = [];
  }

  // Boost confidence for deadlines and action verbs
  if (has_deadline && category !== 'ignore') confidence = Math.min(confidence + 0.1, 1);
  if (actionMatches.length > 0 && category !== 'ignore') confidence = Math.min(confidence + 0.1, 1);

  // Determine priority
  let priority: 'urgent' | 'high' | 'medium' | 'low';
  if (urgencyMatches.length > 0) {
    priority = 'urgent';
  } else if (has_deadline) {
    priority = 'high';
  } else if (actionMatches.length > 0) {
    priority = 'medium';
  } else {
    priority = 'low';
  }

  // Make decision
  let decision: 'create' | 'ignore' | 'review';
  if (category === 'ignore' && confidence >= 0.7) {
    decision = 'ignore';
  } else if ((category === 'work' || category === 'study') && confidence >= 0.6) {
    decision = 'create';
  } else if (content.length < 10) {
    decision = 'ignore';
  } else {
    decision = 'review';
  }

  return {
    category,
    priority,
    confidence: Math.round(confidence * 100) / 100,
    keywords_matched,
    has_deadline,
    has_action_verb: actionMatches.length > 0,
    decision
  };
}


const isBoundedString = (value: unknown, maxLength = 10000): value is string =>
  typeof value === 'string' && value.length <= maxLength;

// POST /api/classify - Classify a message
router.post('/', async (req, res) => {
  try {
    const { content, sender, chat_name, method } = req.body;

    if (!isBoundedString(content, 20000) || content.trim().length === 0 ||
        (sender !== undefined && sender !== null && !isBoundedString(sender, 500)) ||
        (chat_name !== undefined && chat_name !== null && !isBoundedString(chat_name, 500)) ||
        (method !== undefined && method !== null && !isBoundedString(method, 50))) {
      return res.status(400).json({
        success: false,
        error: 'Valid bounded content and sender values are required'
      });
    }

    // If method=ml requested, try ML first
    if (method === 'ml' && isMLClassifierReady()) {
      const mlResult = classifyWithML(content);
      if (mlResult) {
        return res.json({
          success: true,
          data: {
            input: { content, sender: sender || null, chat_name: chat_name || null },
            classification: mlResult,
            method: 'ml',
            confidence_scores: mlResult.ml_confidence_scores,
            priority_scores: mlResult.ml_priority_scores,
            inference_time_ms: mlResult.inference_time_ms,
          }
        });
      }
    }

    const result = classifyMessage(content);

    res.json({
      success: true,
      data: {
        input: {
          content,
          sender: sender || null,
          chat_name: chat_name || null
        },
        classification: result,
        method: 'rule-based'
      }
    });
  } catch (error: any) {
    console.error('classify.ts request failed:', error);
    res.status(500).json({
      success: false,
      error: 'Classification request failed' });
  }
});

// GET /api/classify/ml-status - Get ML classifier status
router.get('/ml-status', (req, res) => {
  const status = getMLClassifierStatus();
  res.json({
    success: true,
    data: {
      ready: status.ready,
      error: status.error,
      model: status.meta,
    }
  });
});

// POST /api/classify/batch - Classify multiple messages
router.post('/batch', async (req, res) => {
  try {
    const { messages } = req.body;

    if (!messages || !Array.isArray(messages) || messages.length === 0 || messages.length > 100 ||
        messages.some((msg: any) => !msg || typeof msg !== 'object' || !isBoundedString(msg.content, 20000))) {
      return res.status(400).json({
        success: false,
        error: 'A bounded messages array with valid string content is required'
      });
    }

    const results = messages.map((msg: any) => ({
      input: msg,
      classification: classifyMessage(msg.content || ''),
      method: 'rule-based'
    }));

    res.json({
      success: true,
      data: results,
      count: results.length
    });
  } catch (error: any) {
    console.error('classify.ts request failed:', error);
    res.status(500).json({
      success: false,
      error: 'Classification request failed' });
  }
});

export default router;
