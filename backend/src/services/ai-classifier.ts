/**
 * Gemini AI Classifier — Production Grade
 * Uses enhanced rule-based pre-filtering + Google Gemini for uncertain cases.
 * Goal: 60-70% of messages handled by rules alone, minimising AI API calls.
 * Also supports Gemini Vision for WhatsApp image messages.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import log from './activity-log';
import clog from './console-logger';
import { classifyMessage as ruleBasedClassify, makeDecision } from '../classifier/rule-based';
import { initMLClassifier, classifyWithML, isMLClassifierReady, getMLClassifierStatus } from '../classifier/ml';
import { isDemoMode } from '../utils/demo-mode';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;

let genAI: GoogleGenerativeAI | null = null;
let model: any = null;
let visionModel: any = null; // Dedicated vision model instance

// Stats tracking
let aiCallCount = 0;
let ruleOnlyCount = 0;
let mlCallCount = 0;
let visionCallCount = 0;

// Initialize Gemini
export function initGemini() {
  if (!GEMINI_API_KEY) {
    if (!isDemoMode()) log.warning('Gemini API key not found', 'Using rule-based classification only');
    return false;
  }

  try {
    genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    model = genAI.getGenerativeModel({ model: 'gemini-3-flash-preview' });
    // gemini-3-flash-preview for vision — best image understanding + OCR accuracy
    visionModel = genAI.getGenerativeModel({ model: 'gemini-3-flash-preview' });
    log.success('Gemini AI initialized', 'text=gemini-3-flash-preview | vision=gemini-3-flash-preview');
    return true;
  } catch (error: any) {
    log.error('Failed to initialize Gemini', error.message);
    return false;
  }
}

// Action item extracted by AI
export interface ExtractedActionItem {
  title: string;
  description?: string;
  dueDate?: string;
  dueTime?: string;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  type: 'meeting' | 'deadline' | 'reminder' | 'task' | 'followup' | 'call' | 'other';
  assignee?: string;
}

// Classification result
export interface ClassificationResult {
  category: 'work' | 'study' | 'personal' | 'urgent' | 'casual' | 'spam';
  priority: 'high' | 'medium' | 'low' | 'none';
  decision: 'create' | 'review' | 'ignore';
  reasoning: string;
  suggestedTask?: string;
  deadline?: string;
  actionItems?: ExtractedActionItem[];
}

// Image analysis result from Gemini Vision
export interface ImageAnalysisResult {
  description: string;           // What is in the image
  extractedText: string;         // Any text/writing visible in the image
  combinedContent: string;       // Combined description + caption for classification
  hasActionableContent: boolean; // True if image contains tasks/deadlines/meetings
  suggestedCategory: string;     // Suggested message category
  mimeType: string;
}

// ============================================
// GEMINI VISION — Image Analysis
// ============================================

/**
 * Download and analyze an image via Gemini Vision.
 * Returns a full ImageAnalysisResult with description, OCR text, and combined content
 * ready to be fed straight into classifyWithAI.
 */
export async function analyzeImageWithGemini(
  imageBuffer: Buffer,
  mimeType: string = 'image/jpeg',
  caption: string = ''
): Promise<ImageAnalysisResult> {
  const fallback: ImageAnalysisResult = {
    description: caption || 'Image received (analysis pending)',
    extractedText: '',
    combinedContent: caption || '[Image received]',
    hasActionableContent: false,
    suggestedCategory: 'casual',
    mimeType,
  };

  if (!visionModel) {
    clog.logFallback('Vision model not initialized — returning caption only');
    return fallback;
  }

  try {
    const base64 = imageBuffer.toString('base64');

    const imagePart = {
      inlineData: {
        data: base64,
        mimeType,
      },
    } as any;

    const prompt = `You are analyzing an image received in a WhatsApp chat. Extract ALL information visible.

Return ONLY valid JSON:
{
  "description": "Detailed description of the image — what it shows, context, any objects/people/places visible. 2-4 sentences.",
  "extractedText": "EVERY piece of text visible in the image — numbers, dates, names, labels, handwriting, screenshots of text, watermarks, URLs. If no text, return empty string.",
  "hasActionableContent": true or false,
  "suggestedCategory": "work|study|personal|urgent|casual|spam"
}

Rules:
- If this is a screenshot of a conversation, extract the FULL conversation text
- If this is a document photo (invoice, receipt, ticket, ID), extract ALL text/numbers
- If this is a schedule/calendar, extract every event, date and time
- If this is a meme or social media post, describe it and extract any text overlay
- hasActionableContent = true if: tasks, deadlines, invoices, meeting info, tickets, assignments, medical info
- Be thorough — the extracted text will be used for search later
${caption ? `\nCaption from sender: "${caption}"` : ''}`;

    const result = await visionModel.generateContent([prompt, imagePart]);
    const response = await result.response;
    const text = response.text();

    visionCallCount++;

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      log.warning('Gemini Vision response unparseable', text.slice(0, 200));
      return {
        ...fallback,
        description: text.slice(0, 300),
        combinedContent: caption ? `${caption}\n[Image: ${text.slice(0, 200)}]` : `[Image: ${text.slice(0, 200)}]`,
      };
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const description: string  = parsed.description   || '';
    const extractedText: string = parsed.extractedText || '';
    const hasActionable: boolean = !!parsed.hasActionableContent;
    const suggestedCat: string  = parsed.suggestedCategory || 'casual';

    // Build the combined content that will be fed into the text classifier
    const parts: string[] = [];
    if (caption)       parts.push(`Caption: ${caption}`);
    if (description)   parts.push(`Image: ${description}`);
    if (extractedText) parts.push(`Text in image: ${extractedText}`);
    const combinedContent = parts.join('\n') || '[Image - no content extracted]';

    log.success('Gemini Vision analyzed image', 
      `${description.slice(0, 80)} | textLen=${extractedText.length} | actionable=${hasActionable} [vision #${visionCallCount}]`);
    clog.logGeminiResult(suggestedCat, hasActionable ? 'high' : 'low', hasActionable ? 'create' : 'review', 0, visionCallCount);

    return {
      description,
      extractedText,
      combinedContent,
      hasActionableContent: hasActionable,
      suggestedCategory: suggestedCat,
      mimeType,
    };
  } catch (error: any) {
    clog.logPipelineError('Gemini Vision', error.message);
    log.warning('Gemini Vision failed', error.message);
    return fallback;
  }
}

// ============================================
// GEMINI AUDIO TRANSCRIPTION — voice notes
// ============================================

/** Result from transcribing a voice note with Gemini */
export interface AudioAnalysisResult {
  transcript: string;         // Spoken words, verbatim where possible
  summary: string;            // 1-2 sentence summary
  combinedContent: string;    // Combined text for classification/search
  hasActionableContent: boolean;
  suggestedCategory: string;
  language: string;           // Detected language, e.g. "ta", "en", "ta+en"
  mimeType: string;
}

/**
 * Transcribe and analyze a voice note via Gemini's native audio support.
 * WhatsApp voice notes are typically audio/ogg (opus); Gemini accepts ogg,
 * mp3, wav, aac and flac inline. Long recordings are capped by size.
 */
export async function analyzeAudioWithGemini(
  audioBuffer: Buffer,
  mimeType: string = 'audio/ogg'
): Promise<AudioAnalysisResult> {
  // Gemini wants the bare mime type without codec parameters.
  const cleanMime = (mimeType || 'audio/ogg').split(';')[0].trim() || 'audio/ogg';
  const fallback: AudioAnalysisResult = {
    transcript: '',
    summary: 'Voice note received (transcription pending)',
    combinedContent: '[Voice note - transcription unavailable]',
    hasActionableContent: false,
    suggestedCategory: 'casual',
    language: 'unknown',
    mimeType: cleanMime,
  };

  if (!visionModel) {
    clog.logFallback('Vision model not initialized — skipping audio transcription');
    return fallback;
  }

  // Skip very large audio (>15 MB — roughly 15+ minutes of opus voice)
  if (audioBuffer.length > 15 * 1024 * 1024) {
    log.info('🎙️ Voice note too large for transcription', `${(audioBuffer.length / 1024 / 1024).toFixed(1)} MB — skipping`);
    return fallback;
  }

  const supported = ['audio/ogg', 'audio/mp3', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/flac', 'audio/mp4', 'audio/m4a', 'audio/x-m4a'];
  if (!supported.includes(cleanMime)) {
    log.info('🎙️ Unsupported audio type for transcription', cleanMime);
    return fallback;
  }

  try {
    const base64 = audioBuffer.toString('base64');
    const audioPart = {
      inlineData: {
        data: base64,
        mimeType: cleanMime,
      },
    } as any;

    const prompt = `You are transcribing a voice note received in a WhatsApp chat. The audio may be in any language, including Tamil, English, or code-switched Tamil-English.

Return ONLY valid JSON:
{
  "transcript": "Verbatim transcription of everything spoken. Preserve the original language(s) — write Tamil speech in Tamil script and English speech in Latin letters. Do not translate.",
  "summary": "A 1-2 sentence summary of what the speaker wants or says, in English.",
  "language": "primary language code, e.g. \"ta\", \"en\", \"ta+en\", \"hi\"",
  "hasActionableContent": true or false,
  "suggestedCategory": "work|study|personal|urgent|casual|spam"
}

Rules:
- Transcribe exactly what is said; do not invent content
- If parts are unintelligible, mark them as [unclear]
- hasActionableContent = true if: tasks, deadlines, requests, meetings, instructions, important information
- If the audio is silent or unintelligible, return an empty transcript`;

    const result = await visionModel.generateContent([prompt, audioPart]);
    const response = await result.response;
    const text = response.text();

    visionCallCount++;

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      log.warning('Gemini audio response unparseable', text.slice(0, 200));
      return fallback;
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const transcript: string = parsed.transcript || '';
    const summary: string = parsed.summary || '';
    const language: string = parsed.language || 'unknown';
    const hasActionable: boolean = !!parsed.hasActionableContent;
    const suggestedCat: string = parsed.suggestedCategory || 'casual';

    if (!transcript.trim()) {
      return { ...fallback, summary: summary || fallback.summary };
    }

    const parts: string[] = [];
    parts.push(`Voice note transcript: ${transcript}`);
    if (summary) parts.push(`Summary: ${summary}`);
    const combinedContent = parts.join('\n');

    log.success('🎙️ Voice note transcribed',
      `lang=${language} | len=${transcript.length} | actionable=${hasActionable} [vision #${visionCallCount}]`);

    return {
      transcript,
      summary,
      combinedContent,
      hasActionableContent: hasActionable,
      suggestedCategory: suggestedCat,
      language,
      mimeType: cleanMime,
    };
  } catch (error: any) {
    clog.logPipelineError('Gemini Audio', error.message);
    log.warning('🎙️ Voice note transcription failed', error.message);
    return fallback;
  }
}

// ============================================
// GEMINI DOCUMENT ANALYSIS — PDF / text docs
// ============================================

/** Result from analyzing a document with Gemini */
export interface DocumentAnalysisResult {
  summary: string;            // Short summary of the document
  extractedText: string;      // Key text/data from the document
  combinedContent: string;    // Combined text for classification
  hasActionableContent: boolean;
  suggestedCategory: string;
  documentType: string;       // e.g. "invoice", "assignment", "report", "notes"
  keyEntities: string[];      // Names, dates, amounts, etc.
}

/**
 * Analyze a document buffer via Gemini.
 * Only works for text-based documents (PDF, DOCX-ish, TXT, CSV, etc.)
 * Large images inside PDFs are skipped — this is text extraction.
 */
export async function analyzeDocumentWithGemini(
  docBuffer: Buffer,
  mimeType: string,
  fileName: string
): Promise<DocumentAnalysisResult> {
  const fallback: DocumentAnalysisResult = {
    summary: `Document: ${fileName}`,
    extractedText: '',
    combinedContent: `[Document: ${fileName}]`,
    hasActionableContent: false,
    suggestedCategory: 'casual',
    documentType: 'unknown',
    keyEntities: [],
  };

  // Only attempt analysis for supported MIME types
  const supportedTypes = [
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/json',
    'text/html',
    'text/markdown',
  ];

  if (!visionModel) {
    clog.logFallback('Vision model not initialized — skipping document analysis');
    return fallback;
  }

  // Skip very large documents (>5 MB text analysis is unreliable)
  if (docBuffer.length > 5 * 1024 * 1024) {
    log.info('📄 Document too large for AI analysis', `${(docBuffer.length / 1024 / 1024).toFixed(1)} MB — skipping`);
    return fallback;
  }

  const isSupported = supportedTypes.some(t => mimeType.startsWith(t.split('/')[0]) || mimeType === t);
  // For PDFs, send as inline data (Gemini supports PDF natively)
  // For text files, send raw text content
  const isPDF = mimeType === 'application/pdf';

  try {
    let prompt: string;
    let parts: any[];

    if (isPDF) {
      // Gemini 2.0 flash supports PDF as inline data
      const base64 = docBuffer.toString('base64');
      parts = [
        {
          inlineData: {
            data: base64,
            mimeType: 'application/pdf',
          },
        } as any,
      ];
      prompt = `Analyze this PDF document thoroughly. Extract ALL meaningful content.

Return ONLY valid JSON:
{
  "summary": "Comprehensive 3-5 sentence summary of the document — what it is, its purpose, key findings/content.",
  "extractedText": "ALL key content: names, dates, deadlines, amounts, action items, headings, conclusions, important paragraphs — exact as written. Max 2000 chars.",
  "hasActionableContent": true or false,
  "suggestedCategory": "work|study|personal|urgent|casual|spam",
  "documentType": "invoice|assignment|report|notes|letter|form|schedule|presentation|spreadsheet|contract|receipt|ticket|resume|syllabus|manual|other",
  "keyEntities": ["every important name", "date", "amount", "deadline", "organization", "phone number", "email address"]
}

Rules:
- extractedText should capture EVERYTHING important — this text will be searchable later
- keyEntities = every name, date, monetary amount, deadline, organization, contact info
- For assignments/homework: extract questions, due dates, instructions
- For invoices/receipts: extract amounts, vendor names, dates, items
- For schedules: extract every event with date and time
- For reports: extract key findings, conclusions, recommendations
- hasActionableContent = true if document contains tasks, deadlines, things to do, payments due
- Be as thorough as possible`;
    } else if (isSupported || mimeType.startsWith('text/')) {
      // For text files, convert buffer to string
      const textContent = docBuffer.toString('utf-8').slice(0, 8000); // Truncate for token safety
      parts = [];
      prompt = `Analyze this document content thoroughly and extract ALL meaningful information.

DOCUMENT NAME: ${fileName}
DOCUMENT CONTENT:
${textContent}

Return ONLY valid JSON:
{
  "summary": "Comprehensive 3-5 sentence summary — what the document is, its purpose, key content.",
  "extractedText": "ALL key content: names, dates, deadlines, amounts, action items, headings, conclusions, important sections — exact as written. Max 2000 chars.",
  "hasActionableContent": true or false,
  "suggestedCategory": "work|study|personal|urgent|casual|spam",
  "documentType": "invoice|assignment|report|notes|letter|form|schedule|presentation|spreadsheet|contract|receipt|ticket|resume|syllabus|manual|other",
  "keyEntities": ["every important name", "date", "amount", "deadline", "organization"]
}

Rules:
- extractedText should include all important content — it will be searchable later
- For code files: describe what the code does, key functions, imports
- For spreadsheets/CSV: describe columns, key data points, totals
- For presentations: extract slide titles and key bullet points
- keyEntities = every name, date, amount, deadline, organization mentioned
- hasActionableContent = true if document contains tasks, deadlines, things to do`;
    } else {
      // Unsupported type — return just filename-based fallback
      return fallback;
    }

    const result = await visionModel.generateContent(parts.length > 0 ? [prompt, ...parts] : [prompt]);
    const response = await result.response;
    const text = response.text();

    visionCallCount++;

    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      log.warning('Gemini Document analysis unparseable', text.slice(0, 200));
      return { ...fallback, summary: text.slice(0, 300), combinedContent: `[Document: ${fileName}] ${text.slice(0, 200)}` };
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const summary: string       = parsed.summary || '';
    const extractedText: string = parsed.extractedText || '';
    const hasActionable: boolean = !!parsed.hasActionableContent;
    const suggestedCat: string  = parsed.suggestedCategory || 'casual';
    const documentType: string  = parsed.documentType || 'other';
    const keyEntities: string[] = parsed.keyEntities || [];

    const combinedParts: string[] = [];
    combinedParts.push(`Document: ${fileName}`);
    if (summary) combinedParts.push(`Summary: ${summary}`);
    if (extractedText) combinedParts.push(`Content: ${extractedText}`);
    const combinedContent = combinedParts.join('\n');

    log.success('📄 Document analyzed',
      `${fileName} | type=${documentType} | actionable=${hasActionable} | entities=${keyEntities.length} [vision #${visionCallCount}]`);

    return {
      summary,
      extractedText,
      combinedContent,
      hasActionableContent: hasActionable,
      suggestedCategory: suggestedCat,
      documentType,
      keyEntities,
    };
  } catch (error: any) {
    clog.logPipelineError('Gemini Document', error.message);
    log.warning('Gemini Document analysis failed', error.message);
    return fallback;
  }
}

// ============================================
// ENHANCED AI PROMPT (token-optimised)
// ============================================

function buildPrompt(content: string, sender: string): string {
  return `Classify this WhatsApp message and extract action items.

FROM: ${sender}
MSG: ${content}

Return ONLY JSON:
{
  "category": "work|study|personal|urgent|casual|spam",
  "priority": "high|medium|low|none",
  "decision": "create|review|ignore",
  "reasoning": "1 sentence why",
  "suggestedTask": "task title or null",
  "deadline": "extracted deadline string or null",
  "actionItems": [{"title":"...","description":"...","dueDate":"YYYY-MM-DD","dueTime":"HH:MM","priority":"urgent|high|medium|low","type":"meeting|deadline|reminder|task|followup|call|other","assignee":"..."}]
}

Rules:
- work = meetings, reports, deadlines, professional, client
- study = exams, assignments, lectures, academic
- personal = errands, reminders, appointments, health, bills
- urgent = ASAP/emergency/critical/same-day
- casual = greetings, jokes, memes, social chat
- spam = promotions, forwarded chains, marketing
- decision: "create" if actionable, "review" if uncertain, "ignore" if casual/spam
- Extract EVERY actionable item (meetings, deadlines, calls, reminders, tasks)
- Multiple actions in one message = multiple items in array
- If no actions, return empty actionItems array`;
}

// ============================================
// HYBRID CLASSIFY — rules first, AI only when needed
// ============================================

export async function classifyWithAI(content: string, sender: string): Promise<ClassificationResult> {
  // ---- STEP 1: Enhanced rule-based pre-filter ----
  const ruleResult = ruleBasedClassify(content);
  const decision = makeDecision(ruleResult, content.length);

  // Map enhanced rule-based categories to service categories
  const categoryMap: Record<string, ClassificationResult['category']> = {
    'work': 'work',
    'study': 'study',
    'personal': 'personal',
    'urgent': 'urgent',
    'spam': 'spam',
    'ignore': 'casual',
  };

  const priorityMap: Record<string, ClassificationResult['priority']> = {
    'urgent': 'high',
    'high': 'high',
    'medium': 'medium',
    'low': 'low',
  };

  // Rule-based runs first to extract signals (keywords, priority, deadlines)
  // but we ALWAYS pass to Gemini for the final word — no confidence bypass.
  // Short messages and media-only are the only exceptions (no point sending to AI).

  // Short messages (< 12 chars) — rules are enough
  if (content.length < 12) {
    ruleOnlyCount++;
    clog.logRuleBasedResult(categoryMap[ruleResult.category] || 'casual', priorityMap[ruleResult.priority] || 'low', decision, ruleResult.confidence, ['short msg']);
    return {
      category: categoryMap[ruleResult.category] || 'casual',
      priority: decision === 'ignore' ? 'none' : (priorityMap[ruleResult.priority] || 'low'),
      decision,
      reasoning: `Rule-based (short message, ${ruleResult.confidence.toFixed(2)})`,
      actionItems: [],
    };
  }

  // Media-only messages — skip AI
  if (content === '[Media/No Content]' || content === '[Media]') {
    ruleOnlyCount++;
    clog.logIgnored('Media-only message — no text to classify');
    return {
      category: 'casual',
      priority: 'none',
      decision: 'review',
      reasoning: 'Media message without text',
      actionItems: [],
    };
  }

  // ---- STEP 2: Try ML classifier (free, fast, ~97% accuracy) ----
  if (isMLClassifierReady()) {
    const mlResult = classifyWithML(content);
    if (mlResult && mlResult.confidence >= 0.80) {
      mlCallCount++;
      const mlCategory = categoryMap[mlResult.category] || 'casual';
      const mlPriority = priorityMap[mlResult.priority] || 'low';
      const mlDecision = mlResult.has_action_verb || mlResult.has_deadline
        ? 'create' as const
        : mlResult.confidence >= 0.9
          ? (mlResult.category === 'ignore' ? 'ignore' as const : 'create' as const)
          : 'review' as const;

      // Extract basic action items from ML classification
      const mlActionItems: ExtractedActionItem[] = [];
      if (mlDecision === 'create' && content.length > 15) {
        mlActionItems.push({
          title: content.slice(0, 80),
          priority: mlPriority === 'high' ? 'high' : 'medium',
          type: mlResult.has_deadline ? 'deadline' : 'task',
        });
      }

      clog.logMLResult(mlCategory, mlPriority, mlDecision, mlResult.confidence, mlResult.inference_time_ms, mlCallCount);
      log.info('ML Classification',
        `${mlCategory} | ${mlPriority} | ${mlDecision} | conf=${mlResult.confidence.toFixed(2)} | ${mlResult.inference_time_ms}ms [ML call #${mlCallCount}]`);

      return {
        category: mlCategory,
        priority: mlDecision === 'ignore' ? 'none' : mlPriority,
        decision: mlDecision,
        reasoning: `ML model (${mlResult.confidence.toFixed(2)}): ${mlResult.keywords_matched.slice(0, 5).join(', ') || 'pattern match'}`,
        suggestedTask: mlDecision === 'create' ? content.slice(0, 80) : undefined,
        deadline: mlResult.has_deadline ? 'detected' : undefined,
        actionItems: mlActionItems,
      };
    }
  }

  // ---- STEP 3: Call Gemini AI for uncertain cases ----
  if (!model) {
    // No AI available — use ML or rule result as-is
    const mlFallback = isMLClassifierReady() ? classifyWithML(content) : null;
    if (mlFallback) {
      mlCallCount++;
      clog.logFallback(`No Gemini — using ML fallback (conf=${mlFallback.confidence.toFixed(2)})`);
      return {
        category: categoryMap[mlFallback.category] || 'personal',
        priority: priorityMap[mlFallback.priority] || 'low',
        decision,
        reasoning: `ML fallback (no Gemini, conf=${mlFallback.confidence.toFixed(2)}): ${mlFallback.keywords_matched.join(', ')}`,
        actionItems: [],
      };
    }
    clog.logFallback('No Gemini, no ML — using rule-based fallback');
    ruleOnlyCount++;
    return {
      category: categoryMap[ruleResult.category] || 'personal',
      priority: priorityMap[ruleResult.priority] || 'low',
      decision,
      reasoning: `Rule-based fallback (no AI): ${ruleResult.keywords_matched.join(', ')}`,
      actionItems: [],
    };
  }

  try {
    aiCallCount++;
    clog.logEscalatingToGemini(`rule conf=${ruleResult.confidence.toFixed(2)}, ML low/unavailable`);
    const prompt = buildPrompt(content, sender);

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text();

    // Parse JSON from response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      
      const actionItemCount = parsed.actionItems?.length || 0;
      clog.logGeminiResult(parsed.category || 'casual', parsed.priority || 'low', parsed.decision || 'review', actionItemCount, aiCallCount);
      log.info('AI Classification', 
        `${parsed.category} | ${parsed.priority} | ${parsed.decision} | ${actionItemCount} actions [AI call #${aiCallCount}]`);
      
      return {
        category: parsed.category || 'casual',
        priority: parsed.priority || 'low',
        decision: parsed.decision || 'review',
        reasoning: parsed.reasoning || 'AI classified',
        suggestedTask: parsed.suggestedTask,
        deadline: parsed.deadline,
        actionItems: parsed.actionItems || [],
      };
    }
  } catch (error: any) {
    clog.logPipelineError('Gemini', error.message);
    log.warning('AI classification failed', error.message);
  }

  // ---- STEP 4: Fallback to ML then rules if AI fails ----
  const mlLastResort = isMLClassifierReady() ? classifyWithML(content) : null;
  if (mlLastResort) {
    mlCallCount++;
    clog.logFallback(`Gemini failed — ML rescue (conf=${mlLastResort.confidence.toFixed(2)})`);
    return {
      category: categoryMap[mlLastResort.category] || 'personal',
      priority: priorityMap[mlLastResort.priority] || 'low',
      decision,
      reasoning: `ML fallback (AI failed, conf=${mlLastResort.confidence.toFixed(2)}): ${mlLastResort.keywords_matched.join(', ')}`,
      actionItems: [],
    };
  }

  ruleOnlyCount++;
  clog.logFallback('All classifiers failed — using rule-based fallback');
  return {
    category: categoryMap[ruleResult.category] || 'personal',
    priority: priorityMap[ruleResult.priority] || 'low',
    decision,
    reasoning: `Rule-based fallback (AI failed): ${ruleResult.keywords_matched.join(', ')}`,
    actionItems: [],
  };
}

// Pure rule-based classification (for use when AI is explicitly unwanted)
export function classifyWithRules(content: string): ClassificationResult {
  const ruleResult = ruleBasedClassify(content);
  const decision = makeDecision(ruleResult, content.length);

  const categoryMap: Record<string, ClassificationResult['category']> = {
    'work': 'work', 'study': 'study', 'personal': 'personal', 'urgent': 'urgent', 'spam': 'spam', 'ignore': 'casual',
  };
  const priorityMap: Record<string, ClassificationResult['priority']> = {
    'urgent': 'high', 'high': 'high', 'medium': 'medium', 'low': 'low',
  };

  return {
    category: categoryMap[ruleResult.category] || 'casual',
    priority: decision === 'ignore' ? 'none' : (priorityMap[ruleResult.priority] || 'low'),
    decision,
    reasoning: `Rule-based (${ruleResult.confidence.toFixed(2)}): [${ruleResult.keywords_matched.join(', ')}]`,
    suggestedTask: decision === 'create' ? content.slice(0, 80) : undefined,
    actionItems: [],
  };
}

// Get classifier stats
export function getClassifierStats() {
  return {
    aiCalls: aiCallCount,
    mlCalls: mlCallCount,
    ruleOnly: ruleOnlyCount,
    visionCalls: visionCallCount,
    total: aiCallCount + mlCallCount + ruleOnlyCount,
    mlStatus: getMLClassifierStatus(),
  };
}

// Initialize ML classifier (call at startup)
export { initMLClassifier } from '../classifier/ml';

export default { initGemini, classifyWithAI, classifyWithRules, getClassifierStats };
