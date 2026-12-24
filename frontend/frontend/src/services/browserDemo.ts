/**
 * Browser-local demo mode.
 *
 * When the backend is unreachable (free-tier suspension, cold starts, or a
 * visitor without credentials), the product used to degrade to an honest but
 * dead sign-in wall. This module carries the deterministic review dataset
 * browser-side instead: every read endpoint the app needs is answered from a
 * local fixture store, and task mutations persist to localStorage. The mode
 * is always visitor-initiated and always labeled — the badge says exactly
 * what it is, and nothing here ever pretends to be a live backend.
 *
 * The dataset mirrors backend/src/services/demo-data.ts. Because the browser
 * IS the visitor's own frame, date arithmetic uses plain local dates rather
 * than the server-side owner-offset reconstruction.
 */

const FLAG_KEY = 'mindline.browser-demo.active'
const STATE_KEY = 'mindline.browser-demo.state.v2'

export function isBrowserDemoActive(): boolean {
  try { return localStorage.getItem(FLAG_KEY) === '1' } catch { return false }
}

export function activateBrowserDemo() {
  try { localStorage.setItem(FLAG_KEY, '1') } catch {}
}

export function deactivateBrowserDemo() {
  try {
    localStorage.removeItem(FLAG_KEY)
    localStorage.removeItem(STATE_KEY)
  } catch {}
}

const DAY_MS = 24 * 60 * 60 * 1000

function daysAgo(days: number, hour = 10, minute = 0): string {
  const now = new Date()
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0)
  return new Date(base.getTime() - days * DAY_MS).toISOString()
}

function dateInDays(daysFromToday: number): string {
  const now = new Date()
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromToday)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function isRealCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function isoDate(iso: string): string {
  const d = new Date(iso)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface DemoMessage {
  id: string
  sender: string
  chat_name: string | null
  timestamp: string
  content: string
  message_type: string
  classification: string
  decision: string
  priority: string
  ai_reasoning: string
  created_at: string
  metadata?: Record<string, unknown>
}

interface DemoAction {
  id: string
  messageId: string
  title: string
  description: string
  sender: string
  chatName: string | null
  priority: string
  status: string
  category: string
  dueDate: string
  dueTime: string | null
  recurrence: string | null
  tags: string[]
  originalMessage: string
  aiConfidence: number
  completedAt: string | null
  source: string
  createdAt: string
  updatedAt: string
  spawnedFromId?: string | null
}

function seedMessages(): DemoMessage[] {
  const seeds = [
    {
      sender: 'Priya Raman', chat_name: 'Product Studio', timestamp: daysAgo(0, 9, 18),
      content: 'Release freeze moved to 7 PM\nPlease finish the payment-retry patch and post the signed build link before 6 PM.',
      message_type: 'text', classification: 'work', decision: 'create', priority: 'urgent',
      ai_reasoning: 'Contains a same-day release deadline, an owner, and a concrete deliverable.',
    },
    {
      sender: 'HR Team', chat_name: 'Internship Loop', timestamp: daysAgo(0, 8, 42),
      content: 'Interview confirmation\nYour final systems-design interview is tomorrow at 10:30 AM. Reply with your preferred joining location today.',
      message_type: 'text', classification: 'work', decision: 'create', priority: 'urgent',
      ai_reasoning: 'Interview scheduling requires a same-day response and has an explicit meeting time.',
    },
    {
      sender: 'Arun Kumar', chat_name: 'ML Study Group', timestamp: daysAgo(0, 7, 55),
      content: 'Solar filament dataset is ready\nCan you review the validation split and augmentations before our evening call?',
      message_type: 'text', classification: 'study', decision: 'create', priority: 'high',
      ai_reasoning: 'Study-group collaboration with a review request tied to an evening call.',
    },
    {
      sender: 'Sprint Bot', chat_name: 'Product Studio', timestamp: daysAgo(1, 18, 10),
      content: 'Sprint retro notes.pdf\nPlease review the action items before tomorrow\'s planning call.',
      message_type: 'document', classification: 'work', decision: 'review', priority: 'high',
      ai_reasoning: 'Document contains meeting follow-ups, but a human should verify the extracted owners.',
      metadata: {
        mediaType: 'document',
        document: { fileName: 'Sprint retro notes.pdf', mimeType: 'application/pdf', fileSize: 674, pageCount: 1 },
      },
    },
    {
      sender: 'Amma', chat_name: null, timestamp: daysAgo(1, 19, 30),
      content: 'Call when you are free\nAlso remember to renew the hostel insurance before Sunday.',
      message_type: 'text', classification: 'personal', decision: 'create', priority: 'medium',
      ai_reasoning: 'Personal reminder with a clear renewal deadline.',
    },
    {
      sender: 'Dr. Meena Krishnan', chat_name: 'Scholarship Mentors', timestamp: daysAgo(2, 16, 40),
      content: 'Scholarship statement feedback\nTighten the systems-project evidence and send the final version by Friday.',
      message_type: 'text', classification: 'study', decision: 'create', priority: 'high',
      ai_reasoning: 'Mentor feedback includes an explicit Friday deliverable.',
    },
    {
      sender: 'Vishal', chat_name: 'Weekend Riders', timestamp: daysAgo(3, 21, 15),
      content: 'Voice note\nThe Sunday ride starts at 6 AM from the usual gate; bring the spare toolkit.',
      message_type: 'audio', classification: 'personal', decision: 'review', priority: 'low',
      ai_reasoning: 'Social plan with weak actionability; keep for review rather than creating a task automatically.',
      metadata: {
        mediaType: 'audio',
        audioAnalysis: {
          transcript: 'The Sunday ride starts at 6 AM from the usual gate; bring the spare toolkit.',
          summary: 'Sunday ride logistics and toolkit reminder.',
          language: 'en',
          hasActionable: true,
          mimeType: 'audio/wav',
        },
      },
    },
    {
      sender: 'DevNews Digest', chat_name: null, timestamp: daysAgo(4, 8, 5),
      content: 'This week in developer tools\nAI coding agents, TypeScript performance, and a new release radar.',
      message_type: 'text', classification: 'ignore', decision: 'ignore', priority: 'low',
      ai_reasoning: 'Newsletter content is informational and does not require action.',
    },
    {
      sender: 'Nisha', chat_name: 'Hackathon Team', timestamp: daysAgo(5, 14, 12),
      content: 'Prototype rehearsal moved\nCan you own the demo script and record a backup video before Saturday noon?',
      message_type: 'text', classification: 'work', decision: 'create', priority: 'medium',
      ai_reasoning: 'Clear ownership and deadline for demo preparation.',
    },
    {
      sender: 'Library Notice', chat_name: 'SSN Library', timestamp: daysAgo(6, 11, 0),
      content: 'Book due reminder\n“Designing Data-Intensive Applications” is due tomorrow. Renew or return it at the circulation desk.',
      message_type: 'text', classification: 'study', decision: 'create', priority: 'medium',
      ai_reasoning: 'Library due-date reminder has a concrete return/renewal action.',
    },
  ]
  // insertion order: chronological — ids stable per seed position
  return seeds
    .map((seed, index) => ({ seed, index }))
    .sort((a, b) => a.seed.timestamp.localeCompare(b.seed.timestamp))
    .map(({ seed, index }) => ({
      ...seed,
      id: `demo-msg-${index}`,
      created_at: seed.timestamp,
    }))
}

function seedActions(messages: DemoMessage[]): DemoAction[] {
  const specs = [
    {
      messageIndex: 0, title: 'Finish the payment-retry patch before 6 PM',
      description: 'Post the signed build link in Product Studio before the release freeze.',
      priority: 'urgent', status: 'pending', category: 'work',
      dueDate: dateInDays(0), dueTime: '18:00', recurrence: null,
      tags: ['release', 'payment'], aiConfidence: 0.94, createdAt: daysAgo(0, 9, 21), completedAt: null,
    },
    {
      messageIndex: 1, title: 'Confirm the interview joining location',
      description: 'Reply to HR today with the preferred joining location for tomorrow\'s systems-design interview.',
      priority: 'urgent', status: 'pending', category: 'work',
      dueDate: dateInDays(0), dueTime: '17:00', recurrence: null,
      tags: ['interview'], aiConfidence: 0.91, createdAt: daysAgo(0, 8, 45), completedAt: null,
    },
    {
      messageIndex: 2, title: 'Review the solar filament validation split',
      description: 'Check augmentations and leakage risks before the ML study-group evening call.',
      priority: 'high', status: 'in_progress', category: 'study',
      dueDate: dateInDays(1), dueTime: '18:30', recurrence: null,
      tags: ['ml', 'dataset'], aiConfidence: 0.88, createdAt: daysAgo(0, 8, 2), completedAt: null,
    },
    {
      messageIndex: 4, title: 'Renew the hostel insurance',
      description: 'Complete the renewal before Sunday and keep the receipt.',
      priority: 'medium', status: 'pending', category: 'personal',
      dueDate: dateInDays(4), dueTime: null, recurrence: null,
      tags: ['personal', 'admin'], aiConfidence: 0.82, createdAt: daysAgo(1, 19, 33), completedAt: null,
    },
    {
      messageIndex: 5, title: 'Send the final scholarship statement',
      description: 'Tighten the systems-project evidence and send the final version to Dr. Meena.',
      priority: 'high', status: 'pending', category: 'study',
      dueDate: dateInDays(2), dueTime: '12:00', recurrence: null,
      tags: ['scholarship', 'writing'], aiConfidence: 0.9, createdAt: daysAgo(2, 16, 44), completedAt: null,
    },
    {
      messageIndex: 8, title: 'Record the backup hackathon demo video',
      description: 'Own the demo script and record a backup video before Saturday noon.',
      priority: 'medium', status: 'completed', category: 'work',
      dueDate: dateInDays(-1), dueTime: '12:00', recurrence: null,
      tags: ['hackathon', 'demo'], aiConfidence: 0.84, createdAt: daysAgo(5, 14, 16), completedAt: daysAgo(1, 12, 20),
    },
    {
      messageIndex: 2, title: 'Review the day\'s ML flashcards',
      description: 'Spaced-repetition deck for the end-sem — recurrence demo: completing this spawns tomorrow\'s instance automatically.',
      priority: 'medium', status: 'pending', category: 'study',
      dueDate: dateInDays(0), dueTime: '21:00', recurrence: 'daily',
      tags: ['ml', 'revision'], aiConfidence: 0.9, createdAt: daysAgo(3, 20, 5), completedAt: null,
    },
    {
      messageIndex: 2, title: 'Submit the weekly DDIA reading summary',
      description: 'Post the chapter summary in the study-group thread every week.',
      priority: 'medium', status: 'pending', category: 'study',
      dueDate: dateInDays(3), dueTime: '20:00', recurrence: 'weekly',
      tags: ['study-group', 'ddia'], aiConfidence: 0.87, createdAt: daysAgo(4, 11, 30), completedAt: null,
    },
  ]
  // messageIndex here refers to the ORIGINAL seed ordering — the ids are
  // positional after chronological sort, so resolve by seed position.
  return specs.map((spec, i) => {
    const sourceMessage = messages[spec.messageIndex]
    return {
      id: `demo-action-${i}`,
      messageId: sourceMessage.id,
      title: spec.title,
      description: spec.description,
      sender: sourceMessage.sender,
      chatName: sourceMessage.chat_name,
      priority: spec.priority,
      status: spec.status,
      category: spec.category,
      dueDate: spec.dueDate,
      dueTime: spec.dueTime,
      recurrence: spec.recurrence,
      tags: spec.tags,
      originalMessage: sourceMessage.content,
      aiConfidence: spec.aiConfidence,
      completedAt: spec.completedAt,
      source: 'whatsapp',
      createdAt: spec.createdAt,
      updatedAt: spec.completedAt || spec.createdAt,
    }
  })
}

interface DemoState {
  messages: DemoMessage[]
  actions: DemoAction[]
  seededAt: string
}

function freshState(): DemoState {
  // Re-seed when the fixture has drifted off today — the review evidence must
  // always read as current, same rebasing contract the backend harness carries.
  const messages = seedMessages()
  return { messages, actions: seedActions(messages), seededAt: new Date().toISOString() }
}

function readState(): DemoState {
  try {
    const raw = localStorage.getItem(STATE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as DemoState
      // Shape validation before trust: a parseable-but-wrong state (schema
      // drift across deploys, partial writes, visitor tampering) must not
      // crash surfaces mid-render — reseed cleanly instead, same contract
      // the RTLMS demo carries.
      if (!Array.isArray(parsed.messages) || !Array.isArray(parsed.actions)) throw new Error('bad demo state')
      // Freshness rebase fires only on time-stale fixtures — messages exist
      // but none is recent. An emptied collection is a VALID visitor action
      // (the clear endpoints): resurrecting it would silently undo what the
      // visitor deliberately did, so empty state is honored as-is.
      if (parsed.messages.length === 0) return parsed
      const newest = Math.max(...parsed.messages.map((m) => new Date(m.timestamp).getTime()))
      const freshEnough = newest > Date.now() - 2 * 86400000
      if (freshEnough) return parsed
    }
  } catch {}
  const state = freshState()
  writeState(state)
  return state
}

function writeState(state: DemoState) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)) } catch {}
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function notFound(): Response {
  return jsonResponse({ success: false, error: 'Not found in the browser-local demo dataset' }, 404)
}

function computeStats(state: DemoState) {
  const now = Date.now()
  const recent = state.messages.filter((m) => now - new Date(m.timestamp).getTime() < 24 * 3600000)
  const byClassification: Record<string, number> = {}
  const byDecision: Record<string, number> = {}
  const byPriority: Record<string, number> = {}
  for (const m of state.messages) {
    if (m.classification) byClassification[m.classification] = (byClassification[m.classification] || 0) + 1
    if (m.decision) byDecision[m.decision] = (byDecision[m.decision] || 0) + 1
    if (m.priority) byPriority[m.priority] = (byPriority[m.priority] || 0) + 1
  }
  return {
    overview: {
      total_messages: state.messages.length,
      recent_24h: recent.length,
      tasks_created: state.actions.length,
      pending_review: state.actions.filter((a) => a.status === 'pending').length,
    },
    by_classification: byClassification,
    by_decision: byDecision,
    by_priority: byPriority,
  }
}

// Exact port of backend stats-hybrid /timeline + buildContinuousSeries:
// rows are {date, total, work, study, ignore} — the Analytics chart reads
// `total` and derives "other" by subtraction. The first demo implementation
// invented `count`/`personal` keys, and the chart silently rendered zeros —
// the shape-diff harness caught the misrender.
function computeTimeline(state: DemoState, days: number) {
  const span = Math.max(1, Math.min(90, days || 7))
  const out: Array<{ date: string; total: number; work: number; study: number; ignore: number }> = []
  for (let i = span - 1; i >= 0; i--) {
    const dayStr = dateInDays(-i)
    const dayMessages = state.messages.filter((m) => isoDate(m.timestamp) === dayStr)
    out.push({
      date: dayStr,
      total: dayMessages.length,
      work: dayMessages.filter((m) => m.classification === 'work').length,
      study: dayMessages.filter((m) => m.classification === 'study').length,
      ignore: dayMessages.filter((m) => m.classification === 'ignore').length,
    })
  }
  return out
}

function computeTopSenders(state: DemoState, limit: number) {
  const counts = new Map<string, { sender: string; count: number }>()
  // Iteration order is observable in tie ordering (stable sort keeps
  // first-seen order): the backend iterates its store newest-first, so
  // equal-count senders rank by recency there. State here is oldest-first —
  // iterate a newest-first copy or ties invert.
  const newestFirst = state.messages.slice().sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  for (const m of newestFirst) {
    const entry = counts.get(m.sender) || { sender: m.sender, count: 0 }
    entry.count += 1
    counts.set(m.sender, entry)
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit)
}

function searchMessages(state: DemoState, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const terms = q.split(/\s+/).filter((w) => w.length > 1)
  // Backend parity (hybrid-message-store messageMatchesSearch): the search
  // blob spans every indexed metadata field, not just sender/content — a
  // visitor searching 'pdf' or a transcript word must hit the same messages
  // the live product would.
  return state.messages.filter((m) => {
    const meta = (m as any).metadata || {}
    const haystack = [
      m.content,
      m.sender,
      m.chat_name || '',
      meta.document?.fileName || '',
      meta.imageAnalysis?.description || '',
      meta.imageAnalysis?.extractedText || '',
      meta.documentAnalysis?.summary || '',
      meta.documentAnalysis?.extractedText || '',
      meta.audioAnalysis?.transcript || '',
      meta.audioAnalysis?.summary || '',
    ].join(' ').toLowerCase()
    return terms.some((t) => haystack.includes(t))
  })
}

interface DemoChatMessage {
  role: 'user' | 'assistant'
  content: string
  timestamp: string
  sources?: unknown[]
}

interface DemoChatSession {
  sessionId: string
  title: string
  createdAt: string
  lastMessageAt: string
  messageCount: number
  messages: DemoChatMessage[]
}

const CHAT_KEY = 'mindline.browser-demo.chat.v1'

function readChatSessions(): DemoChatSession[] {
  try {
    const raw = localStorage.getItem(CHAT_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {}
  return []
}

function writeChatSessions(sessions: DemoChatSession[]) {
  try { localStorage.setItem(CHAT_KEY, JSON.stringify(sessions)) } catch {}
}

function publicSession(s: DemoChatSession) {
  return {
    sessionId: s.sessionId,
    title: s.title,
    createdAt: s.createdAt,
    lastMessageAt: s.lastMessageAt,
    messageCount: s.messageCount,
  }
}

// ── Offline chat fallback — exact port of the backend implementation ──
// The live product's offline path (ai-chat.ts) is stopword-filtered,
// hit-count-ranked and extractively composed. The demo must mirror THAT —
// not the older loose fallbackSearch — because visitors judge the product's
// degraded-mode quality by what they see here.
const AI_STOP_WORDS = new Set([
  'the','a','an','is','are','was','were','be','been','being','have','has','had',
  'do','does','did','will','would','could','should','may','might','shall','can',
  'to','of','in','for','on','with','at','by','from','as','into','through','during',
  'before','after','above','below','between','out','off','over','under','again',
  'further','then','once','here','there','when','where','why','how','all','each',
  'every','both','few','more','most','other','some','such','no','nor','not','only',
  'own','same','so','than','too','very','just','because','but','and','or','if',
  'while','about','what','which','who','whom','this','that','these','those','am',
  'it','its','my','your','his','her','our','their','me','him','us','them','i',
  'you','he','she','we','they','tell','show','find','get','give','bring','make',
  'know','take','see','look','think','want','need','use','try','ask','say','also',
  'well','much','many','like','please','help','let','still','really','actually',
  'anything','everything','something','nothing','recent','going',
])

function extractKeywords(queryText: string): string[] {
  return queryText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !AI_STOP_WORDS.has(w))
}

function rankForFallback(keywords: string[], messages: DemoState['messages']): DemoState['messages'] {
  const scored: Array<{ msg: DemoState['messages'][number]; hits: number }> = []
  for (const m of messages) {
    const blob = [
      m.sender, m.chat_name ?? '', m.content,
      (m as any).metadata?.document?.fileName ?? '',
      (m as any).metadata?.audioAnalysis?.transcript ?? '',
    ].join(' ').toLowerCase()
    let hits = 0
    for (const kw of keywords) {
      if (kw && blob.includes(kw)) hits++
    }
    if (hits > 0) scored.push({ msg: m, hits })
  }
  scored.sort((a, b) =>
    b.hits !== a.hits
      ? b.hits - a.hits
      : new Date(b.msg.timestamp).getTime() - new Date(a.msg.timestamp).getTime()
  )
  return scored.map((r) => r.msg)
}

// Exact port of the backend's buildExtractiveFallback.
function buildExtractiveFallback(userQuery: string, evidence: DemoState['messages']): string {
  if (evidence.length === 0) {
    return `I couldn't find direct message evidence for "${userQuery}". Try a sender name, deadline phrase, file name or topic keyword.`
  }
  const newestFirst = evidence.slice().sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
  const primary = newestFirst[0]
  const quote = primary.content.length > 220 ? `${primary.content.slice(0, 220)}…` : primary.content
  const chatName = primary.chat_name || 'direct chat'

  let reply = `I found **${evidence.length}** direct evidence ${evidence.length === 1 ? 'match' : 'matches'}. The clearest one is from **${primary.sender}** in **${chatName}**:

> ${quote}`
  if (newestFirst.length > 1) {
    reply += `

Other matching evidence:
${newestFirst.slice(1, 3).map((m) => `- **${m.sender}**: "${m.content.slice(0, 110)}${m.content.length > 110 ? '…' : ''}"`).join('\n')}`
  }
  reply += `

_AI synthesis is unavailable in this demo environment, so this answer is extractive evidence rather than a generated summary._`
  return reply
}

function keywordAnswer(state: DemoState, queryText: string) {
  const keywords = extractKeywords(queryText)
  const ranked = keywords.length ? rankForFallback(keywords, state.messages) : []
  const answer = buildExtractiveFallback(queryText, ranked)
  return { hits: ranked, answer }
}

/**
 * The demo endpoint router. Mirrors the backend response envelopes exactly —
 * { success, data, ... } — so pages render identically whether the data comes
 * from mongo or from this fixture. Anything the demo does not implement gets
 * an honest error, never a fabricated success.
 */
export function demoHandle(url: string, options: RequestInit = {}): Response | null {
  const state = readState()
  const method = (options.method || 'GET').toUpperCase()
  let path: string
  try {
    path = new URL(url, window.location.origin).pathname + new URL(url, window.location.origin).search
  } catch {
    return null
  }
  const pathname = path.split('?')[0]
  const query = new URLSearchParams(path.includes('?') ? path.split('?')[1] : '')

  // ── health ──
  if (pathname === '/api/health') {
    return jsonResponse({
      status: 'ok',
      services: { api: 'ok', supabase: 'browser-local demo', gemini: 'not configured' },
      demo: 'browser-local',
    })
  }

  // ── messages ──
  if (pathname === '/api/messages' && method === 'GET') {
    let rows = [...state.messages]
    const classification = query.get('classification')
    const decision = query.get('decision')
    const priority = query.get('priority')
    const search = query.get('search')
    if (classification) rows = rows.filter((m) => m.classification === classification)
    if (decision) rows = rows.filter((m) => m.decision === decision)
    if (priority) rows = rows.filter((m) => m.priority === priority)
    if (search) rows = searchMessages({ ...state, messages: rows }, search)
    rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    const limit = parseInt(query.get('limit') || '100', 10)
    const offset = parseInt(query.get('offset') || '0', 10) || 0
    const total = rows.length
    // Backend envelope parity: pagination carries limit/offset/hasMore and
    // every row carries user_id; no top-level total key exists in the real
    // product (surfaced by the shape-diff parity harness).
    const page = rows.slice(offset, offset + limit).map((m) => ({ ...m, user_id: 'demo-user' }))
    return jsonResponse({
      success: true,
      data: page,
      pagination: { total, limit, offset, hasMore: offset + limit < total },
      storage: 'browser-local',
    })
  }

  const messageMatch = pathname.match(/^\/api\/messages\/([^/]+)$/)
  if (messageMatch && method === 'GET') {
    const found = state.messages.find((m) => m.id === messageMatch[1])
    return found ? jsonResponse({ success: true, data: found }) : notFound()
  }

  // ── stats ──
  if (pathname === '/api/stats' && method === 'GET') {
    return jsonResponse({
      success: true,
      data: { ...computeStats(state), timestamp: new Date().toISOString() },
      storage: 'browser-local',
    })
  }
  if (pathname === '/api/stats/timeline' && method === 'GET') {
    const days = parseInt(query.get('days') || '7', 10) || 7
    return jsonResponse({ success: true, data: computeTimeline(state, days), storage: 'browser-local' })
  }
  if (pathname === '/api/stats/top-senders' && method === 'GET') {
    const limit = parseInt(query.get('limit') || '10', 10) || 10
    return jsonResponse({ success: true, data: computeTopSenders(state, limit), storage: 'browser-local' })
  }

  // ── action items ──
  if (pathname === '/api/actions' && method === 'GET') {
    let rows = [...state.actions]
    const status = query.get('status')
    if (status) rows = rows.filter((a) => a.status === status)
    rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    const limit = parseInt(query.get('limit') || '200', 10)
    const data = rows.slice(0, limit).map((a) => ({ ...a, userId: 'demo-user' }))
    return jsonResponse({
      success: true,
      data,
      total: rows.length,
      filters: status ? { status } : {},
      storage: 'browser-local',
    })
  }
  if (pathname === '/api/actions' && method === 'POST') {
    try {
      const body = JSON.parse((options.body as string) || '{}')
      if (typeof body.title !== 'string' || !body.title.trim()) {
        return jsonResponse({ success: false, error: 'title is required and must be a string' }, 400)
      }
      if (body.dueDate && !isRealCalendarDate(body.dueDate)) {
        return jsonResponse({ success: false, error: 'dueDate must be a real calendar date (YYYY-MM-DD)' }, 400)
      }
      const now = new Date().toISOString()
      const item: DemoAction = {
        id: `demo-action-${Date.now().toString(36)}`,
        messageId: '',
        title: body.title.trim(),
        description: typeof body.description === 'string' ? body.description : '',
        sender: 'You',
        chatName: null,
        priority: typeof body.priority === 'string' ? body.priority : 'medium',
        status: 'pending',
        category: typeof body.category === 'string' ? body.category : 'personal',
        dueDate: body.dueDate || dateInDays(0),
        dueTime: typeof body.dueTime === 'string' ? body.dueTime : null,
        recurrence: typeof body.recurrence === 'string' ? body.recurrence : null,
        tags: Array.isArray(body.tags) ? body.tags.slice(0, 12) : [],
        originalMessage: '',
        aiConfidence: 1,
        completedAt: null,
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      }
      state.actions.push(item)
      writeState(state)
      return jsonResponse({ success: true, data: item })
    } catch {
      return jsonResponse({ success: false, error: 'Malformed body' }, 400)
    }
  }

  if (pathname === '/api/actions/stats' && method === 'GET') {
    // Exact port of the backend computation (hybrid-action-items getStats):
    // camelCase keys, priority/category facets, date-only comparison with
    // slice defense. The first demo implementation emitted snake_case and
    // dropped the facets — the Analytics page's inProgress/todayDue figures
    // read undefined. Surfaced by the shape-diff parity harness.
    const todayStr = dateInDays(0)
    const stats: Record<string, unknown> = {
      total: state.actions.length,
      pending: state.actions.filter((a) => a.status === 'pending').length,
      inProgress: state.actions.filter((a) => a.status === 'in_progress').length,
      completed: state.actions.filter((a) => a.status === 'completed').length,
      cancelled: state.actions.filter((a) => a.status === 'cancelled').length,
      byPriority: {} as Record<string, number>,
      byCategory: {} as Record<string, number>,
      todayDue: 0,
      overdue: 0,
    }
    const byPriority = stats.byPriority as Record<string, number>
    const byCategory = stats.byCategory as Record<string, number>
    for (const item of state.actions) {
      if (item.priority) byPriority[item.priority] = (byPriority[item.priority] || 0) + 1
      if (item.category) byCategory[item.category] = (byCategory[item.category] || 0) + 1
      if (item.dueDate && item.status !== 'completed') {
        const dueStr = String(item.dueDate).slice(0, 10)
        if (dueStr < todayStr) {
          stats.overdue = (stats.overdue as number) + 1
        } else if (dueStr === todayStr) {
          stats.todayDue = (stats.todayDue as number) + 1
        }
      }
    }
    return jsonResponse({ success: true, data: stats, storage: 'browser-local' })
  }

  // Runtime logs — the backend's log buffer is connection-runtime events,
  // and the demo never connects: honest empty. The DELETE matters beyond
  // cosmetics: the clear-all-data sweep hits messages/clear + actions/clear
  // + logs together, and a 501 here left the panel inconsistent.
  if (pathname === '/api/logs' && method === 'GET') {
    return jsonResponse({ success: true, data: [], count: 0 })
  }
  if (pathname === '/api/logs' && method === 'DELETE') {
    return jsonResponse({ success: true, message: 'Logs cleared' })
  }

  if (pathname === '/api/actions/clear' && method === 'DELETE') {
    const count = state.actions.length
    state.actions = []
    writeState(state)
    return jsonResponse({ success: true, message: `Cleared ${count} action items`, count, storage: 'browser-local' })
  }
  if (pathname === '/api/messages/clear' && method === 'DELETE') {
    const count = state.messages.length
    state.messages = []
    writeState(state)
    return jsonResponse({ success: true, message: `Cleared ${count} messages`, count, storage: 'browser-local' })
  }

  const actionMatch = pathname.match(/^\/api\/actions\/([^/]+)$/)
  if (actionMatch && (method === 'PATCH' || method === 'PUT')) {
    const id = actionMatch[1]
    const idx = state.actions.findIndex((a) => a.id === id)
    if (idx < 0) return notFound()
    try {
      const body = JSON.parse((options.body as string) || '{}')
      // Whitelist, not spread: caller-controlled bodies must never overwrite
      // identity fields (id, messageId, createdAt, source) — the same mass-
      // assignment discipline the backend enforces, even though the blast
      // radius here is only the visitor's own browser.
      const EDITABLE = ['status', 'title', 'description', 'priority', 'category', 'dueDate', 'dueTime', 'recurrence', 'tags']
      const patch: Record<string, unknown> = {}
      for (const key of EDITABLE) {
        if (key in body) patch[key] = body[key]
      }
      if (patch.dueDate !== undefined && patch.dueDate !== null && !isRealCalendarDate(patch.dueDate)) {
        return jsonResponse({ success: false, error: 'dueDate must be a real calendar date (YYYY-MM-DD)' }, 400)
      }
      // Strict timestamp ordering, exactly the backend's guarantee: the
      // despawn logic treats createdAt !== updatedAt as proof the visitor
      // touched the spawn, and a same-millisecond create+edit would erase
      // that proof. Never let updatedAt tie or precede createdAt.
      let stamp = new Date().toISOString()
      if (stamp <= state.actions[idx].createdAt) {
        stamp = new Date(new Date(state.actions[idx].createdAt).getTime() + 1).toISOString()
      }
      const updated = { ...state.actions[idx], ...patch, updatedAt: stamp }
      // Backend parity (hybrid-action-items update): leaving the completed
      // state clears completedAt — otherwise re-completion can never spawn
      // again and the digest counts the task completed forever.
      if (body.status !== undefined && body.status !== 'completed' && patch.completedAt === undefined) {
        updated.completedAt = null
      }
      if (body.status === 'completed' && !state.actions[idx].completedAt) {
        updated.completedAt = new Date().toISOString()
        // Recurrence — exact port of the backend contract (recurrence-spawn.ts):
        // explicit field inheritance with spawnedFromId provenance, re-complete
        // dedup, and a due date rolled forward past today in whole intervals.
        if (updated.recurrence === 'daily' || updated.recurrence === 'weekly') {
          const intervalDays = updated.recurrence === 'daily' ? 1 : 7
          const baseStr = /^\d{4}-\d{2}-\d{2}/.test(updated.dueDate) ? updated.dueDate.slice(0, 10) : dateInDays(0)
          const [by, bm, bd] = baseStr.split('-').map(Number)
          const [ty, tm, td] = dateInDays(0).split('-').map(Number)
          const startOfTodayMs = Date.UTC(ty, tm - 1, td)
          let ms = Date.UTC(by, bm - 1, bd) + intervalDays * 86400000
          while (ms <= startOfTodayMs) ms += intervalDays * 86400000
          const nextDue = new Date(ms).toISOString().slice(0, 10)
          // Dedup: re-completing must not duplicate the series — only
          // spawnedFromId provenance is proof, never title similarity.
          const dupe = state.actions.find((c) => c.id !== updated.id && c.spawnedFromId === updated.id && c.status === 'pending')
          if (!dupe) {
            const birth = new Date().toISOString()
            state.actions.push({
              id: `demo-action-${Date.now().toString(36)}-spawn`,
              messageId: updated.messageId,
              title: updated.title,
              description: updated.description,
              sender: updated.sender || 'Manual',
              chatName: updated.chatName || null,
              priority: updated.priority,
              status: 'pending',
              category: updated.category,
              dueDate: nextDue,
              dueTime: updated.dueTime,
              recurrence: updated.recurrence,
              tags: updated.tags || [],
              originalMessage: updated.originalMessage || updated.title,
              aiConfidence: updated.aiConfidence ?? null,
              completedAt: null,
              source: updated.source,
              createdAt: birth,
              updatedAt: birth,
              spawnedFromId: updated.id,
            })
          }
        }
      }
      // Despawn on uncomplete — exact backend contract: retract only untouched
      // spawns (createdAt === updatedAt); a spawn the visitor edited is their
      // own data now and is left alone.
      if (body.status && body.status !== 'completed' && state.actions[idx].status === 'completed' && state.actions[idx].recurrence) {
        state.actions = state.actions.filter((c) => {
          if (c.spawnedFromId !== updated.id) return true
          if (c.createdAt !== c.updatedAt) return true // visitor touched it — hands off
          return false
        })
      }
      state.actions[idx] = updated
      writeState(state)
      return jsonResponse({ success: true, data: updated })
    } catch {
      return jsonResponse({ success: false, error: 'Malformed update body' }, 400)
    }
  }
  if (actionMatch && method === 'DELETE') {
    const before = state.actions.length
    state.actions = state.actions.filter((a) => a.id !== actionMatch[1])
    if (state.actions.length === before) return notFound()
    writeState(state)
    return jsonResponse({ success: true, message: 'Action item deleted' })
  }

  // ── daily digest — derived from the same fixture data with the same
  // bucketing and narrative arithmetic as the backend builder; the browser
  // is the visitor's own frame so local dates are plain local dates ──
// ── wiki-export — exact port of backend services/wiki-export.ts pure builders.
// Raw message bodies never enter the markdown; emails/URLs/phones redact. ──
function redactSensitive(value: string): string {
  return String(value || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/https?:\/\/[^\s)]+/gi, '[url]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[phone/number]')
    .replace(/\b\d{8,}\b/g, '[number]')
}

function yamlQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function wikiDayKey(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? dateInDays(0) : isoDate(d.toISOString())
}

function wikiPathForDate(dateIso: string): string {
  return `wiki/personal/whatsapp-daily-${wikiDayKey(dateIso)}.md`
}

function buildWikiMarkdown(data: ReturnType<typeof computeDailySummary>, options: { includeSenders?: boolean; includeTasks?: boolean }): string {
  const date = wikiDayKey(data.date)
  const now = new Date().toISOString()
  const longDate = new Date(data.date).toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
  const s = data.stats
  let narrative: string
  if (s.totalMessages === 0) {
    narrative = `On ${longDate}, no WhatsApp or Gmail messages were recorded by the automation system.`
  } else {
    const parts = [
      `On ${longDate}, the automation system recorded ${s.totalMessages} messages across ${s.totalSenders} ${s.totalSenders === 1 ? 'conversation' : 'conversations'}.`,
    ]
    if (s.urgentMessages) parts.push(`${s.urgentMessages} ${s.urgentMessages === 1 ? 'message was' : 'messages were'} high priority.`)
    if (s.tasksCreated) parts.push(`${s.tasksCreated} new ${s.tasksCreated === 1 ? 'task was' : 'tasks were'} created.`)
    if (s.tasksCompleted) parts.push(`${s.tasksCompleted} ${s.tasksCompleted === 1 ? 'task was' : 'tasks were'} completed.`)
    narrative = parts.join(' ')
  }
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
    narrative,
    '',
    '> Privacy note: raw message bodies are intentionally omitted. Contact names and task titles are included only when selected at export time, with emails, URLs, phone numbers, and long numeric identifiers redacted.',
    '',
    '## Statistics',
    '',
    '| Metric | Value |',
    '|--------|-------|',
    `| Messages | ${s.totalMessages} |`,
    `| Conversations | ${s.totalSenders} |`,
    `| High-priority messages | ${s.urgentMessages} |`,
    `| Tasks created | ${s.tasksCreated} |`,
    `| Tasks completed | ${s.tasksCompleted} |`,
  ]
  const categories = Object.entries(s.categories || {}).sort((a, b) => b[1] - a[1])
  if (categories.length) {
    lines.push('', '## Categories', '', '| Category | Messages |', '|----------|----------|')
    for (const [category, count] of categories) lines.push(`| ${redactSensitive(category)} | ${count} |`)
  }
  if (data.highlights.length) {
    lines.push('', '## Highlights', '')
    for (const highlight of data.highlights) lines.push(`- ${redactSensitive(highlight)}`)
  }
  if (options.includeSenders && s.topSenders.length) {
    lines.push('', '## Most Active Contacts', '', '| Contact | Messages |', '|---------|----------|')
    for (const row of s.topSenders) lines.push(`| ${redactSensitive(row.sender)} | ${row.count} |`)
  }
  if (options.includeTasks) {
    if (data.tasks.created.length) {
      lines.push('', '## Tasks Created', '')
      for (const task of data.tasks.created) lines.push(`- [ ] ${redactSensitive(task.title)}${task.priority ? ` (${task.priority})` : ''}`)
    }
    if (data.tasks.completed.length) {
      lines.push('', '## Tasks Completed', '')
      for (const task of data.tasks.completed) lines.push(`- [x] ${redactSensitive(task.title)}${task.priority ? ` (${task.priority})` : ''}`)
    }
  }
  lines.push('', '---', '', `Exported from whatsappautomation at ${now}.`, '')
  return lines.join('\n')
}

function computeDailySummary(state: DemoState, dayStr: string) {
    const dayStart = new Date(`${dayStr}T00:00:00`)
    const dayEnd = new Date(dayStart.getTime() + DAY_MS)
    const inDay = (iso: string) => {
      const t = new Date(iso).getTime()
      return t >= dayStart.getTime() && t < dayEnd.getTime()
    }
    const messages = state.messages.filter((m) => inDay(m.timestamp))
    const createdTasks = state.actions.filter((a) => inDay(a.createdAt))
    const completedTasks = state.actions.filter((a) => a.completedAt && inDay(a.completedAt))
    const senders = [...new Set(messages.map((m) => m.sender))]
    const categories: Record<string, number> = {}
    let urgentCount = 0
    for (const m of messages) {
      if (m.classification) categories[m.classification] = (categories[m.classification] || 0) + 1
      if (m.priority === 'urgent' || m.priority === 'high') urgentCount++
    }
    const isToday = dayStr === dateInDays(0)
    const dayLabel = isToday ? 'Today' : `On ${dayStart.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`
    let narrative: string
    if (messages.length === 0) {
      narrative = 'It was a quiet day with no messages received.'
    } else if (messages.length === 1) {
      narrative = `${dayLabel}, you received 1 message from ${senders[0]}.`
    } else if (messages.length < 5) {
      narrative = `${dayLabel}, you received ${messages.length} messages from ${senders.length} ${senders.length === 1 ? 'person' : 'people'}.`
    } else {
      narrative = `${dayLabel}, you had a moderately active day with ${messages.length} messages across ${senders.length} conversations.`
    }
    const topCategory = Object.entries(categories).sort((a, b) => b[1] - a[1])[0]
    if (topCategory && categories[topCategory[0]] > messages.length * 0.3) {
      const pct = Math.round((categories[topCategory[0]] / messages.length) * 100)
      narrative += ` Most of your communication (${pct}%) was ${topCategory[0]}-related.`
    }
    const highlights: string[] = []
    if (messages.length > 0) highlights.push(`${messages.length} messages from ${senders.length} ${senders.length === 1 ? 'contact' : 'contacts'}`)
    if (urgentCount > 0) highlights.push(`${urgentCount} high-priority ${urgentCount === 1 ? 'message' : 'messages'}`)
    if (createdTasks.length > 0) highlights.push(`${createdTasks.length} new ${createdTasks.length === 1 ? 'task created' : 'tasks created'}`)
    if (completedTasks.length > 0) highlights.push(`${completedTasks.length} ${completedTasks.length === 1 ? 'task completed' : 'tasks completed'}`)
    if (topCategory) highlights.push(`Most messages were ${topCategory[0]}`)
    const senderCounts: Record<string, number> = {}
    for (const m of messages) senderCounts[m.sender] = (senderCounts[m.sender] || 0) + 1
    const topSenders = Object.entries(senderCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([sender, count]) => ({ sender, count }))
    return {
        date: dayStart.toISOString(),
        narrative,
        highlights,
        stats: {
          totalMessages: messages.length,
          totalSenders: senders.length,
          urgentMessages: urgentCount,
          tasksCreated: createdTasks.length,
          tasksCompleted: completedTasks.length,
          categories,
          topSenders,
        },
        tasks: {
          created: createdTasks.map((t) => ({ id: t.id, title: t.title, priority: t.priority, status: t.status })),
          completed: completedTasks.map((t) => ({ id: t.id, title: t.title, priority: t.priority, completedAt: t.completedAt })),
        },
        // Backend parity: the digest carries the day's 5 most recent messages
        // in projected form — the digest surface renders them and the demo
        // was omitting the array entirely (shape-diff harness).
        recentMessages: messages
          .slice()
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, 5)
          .map((m) => ({
            id: m.id,
            sender: m.sender,
            content: m.content,
            classification: m.classification,
            priority: m.priority,
            timestamp: m.timestamp,
          })),
    }
  }


  if (pathname === '/api/daily-summary' && method === 'GET') {
    const dayStr = query.get('date') || dateInDays(0)
    return jsonResponse({ success: true, data: computeDailySummary(state, dayStr), storage: 'browser-local' })
  }

  if (pathname === '/api/wiki-export/daily' && method === 'POST') {
    const body = JSON.parse((options.body as string) || '{}')
    const write = body.write === true
    if (write) {
      // The GitHub write needs the owner's configured backend credentials —
      // honestly refused here, exactly mirroring the backend's own 503 when
      // unconfigured. The download path is the complete visitor experience.
      return jsonResponse({ success: false, error: 'Writing to the JOS wiki needs the live backend with the owner\'s GitHub credentials. In the demo, use Download instead — the markdown is identical.' }, 503)
    }
    const dayStr = typeof body.date === 'string' && body.date ? body.date : dateInDays(0)
    const summary = computeDailySummary(state, dayStr)
    const markdown = buildWikiMarkdown(summary, { includeSenders: body.includeSenders === true, includeTasks: body.includeTasks === true })
    return jsonResponse({ success: true, data: { markdown, path: wikiPathForDate(summary.date), written: false } })
  }

  if (pathname === '/api/daily-summary/week' && method === 'GET') {
    const summaries = []
    for (let i = 0; i < 7; i++) {
      const dayStr = dateInDays(-i)
      const dayStart = new Date(`${dayStr}T00:00:00`)
      const dayEnd = new Date(dayStart.getTime() + DAY_MS)
      const inDay = (iso: string) => {
        const t = new Date(iso).getTime()
        return t >= dayStart.getTime() && t < dayEnd.getTime()
      }
      summaries.push({
        date: dayStr,
        messageCount: state.messages.filter((m) => inDay(m.timestamp)).length,
        tasksCompleted: state.actions.filter((a) => a.completedAt && inDay(a.completedAt)).length,
      })
    }
    return jsonResponse({ success: true, data: summaries, storage: 'browser-local' })
  }

  // ── whatsapp state — honestly disconnected. A browser-local demo has no
  // real WhatsApp link, and claiming one (even as 'Demo User') would be the
  // exact fabrication this product exists to avoid. The Connect surface shows
  // the real linking UI; connect actions honestly refuse as demo-inapplicable. ──
  if (pathname === '/api/whatsapp/status' && method === 'GET') {
    return jsonResponse({
      success: true,
      data: {
        status: 'disconnected',
        qrCode: null,
        user: null,
        lastUpdate: new Date().toISOString(),
        error: null,
        messagesProcessed: state.messages.length,
        progress: 0,
        progressText: 'Not connected — the browser-local demo never links a real account',
        connectionStartTime: null,
      },
    })
  }

  // ── AI chat, browser-local edition. The demo has no model behind it, so
  // the engine is the same keyword search the backend itself falls back to —
  // with the provenance and limitation disclosed in every answer rather than
  // dressed up as synthesis. Sessions persist to localStorage. ──
  if (pathname === '/api/chat/models' && method === 'GET') {
    return jsonResponse({
      success: true,
      data: {
        models: [{ id: 'browser-local-keyword', name: 'Keyword search (browser-local demo)', description: 'No AI model in the demo — exact keyword matching over the fixture data' }],
        currentModel: 'browser-local-keyword',
      },
    })
  }

  if (pathname === '/api/chat/sessions' && method === 'GET') {
    const sessions = readChatSessions()
    return jsonResponse({ success: true, data: sessions.map(publicSession) })
  }
  if (pathname === '/api/chat/sessions' && method === 'POST') {
    // Backend parity (chat.ts): explicit titles validate bounded-nonempty,
    // the default is 'New Chat'.
    let requestedTitle = ''
    try {
      const body = JSON.parse((options.body as string) || '{}')
      if (body.title !== undefined && body.title !== null) {
        if (typeof body.title !== 'string' || body.title.trim().length === 0 || body.title.length > 200) {
          return jsonResponse({ success: false, error: 'Invalid session title' }, 400)
        }
        requestedTitle = body.title.trim()
      }
    } catch {}
    const sessions = readChatSessions()
    const session: DemoChatSession = {
      sessionId: `demo-session-${Date.now().toString(36)}`,
      title: requestedTitle || 'New Chat',
      createdAt: new Date().toISOString(),
      lastMessageAt: new Date().toISOString(),
      messageCount: 0,
      messages: [],
    }
    sessions.unshift(session)
    writeChatSessions(sessions)
    return jsonResponse({ success: true, data: publicSession(session) })
  }
  const sessionMatch = pathname.match(/^\/api\/chat\/sessions\/([^/]+)$/)
  if (sessionMatch && method === 'DELETE') {
    // Backend parity: deleting nothing must not report success — a silent
    // no-op tells the visitor the session is gone when nothing happened.
    const existing = readChatSessions()
    if (!existing.some((s) => s.sessionId === sessionMatch[1])) {
      return jsonResponse({ success: false, error: 'Session not found or access denied' }, 403)
    }
    writeChatSessions(existing.filter((s) => s.sessionId !== sessionMatch[1]))
    return jsonResponse({ success: true })
  }
  if (sessionMatch && method === 'PATCH') {
    // Rename — exact port: bounded-nonempty title required, 403 for unknown.
    let title = ''
    try { title = JSON.parse((options.body as string) || '{}').title } catch {}
    if (typeof title !== 'string' || title.trim().length === 0 || title.length > 200) {
      return jsonResponse({ success: false, error: 'A valid bounded title is required' }, 400)
    }
    const sessions = readChatSessions()
    const target = sessions.find((s) => s.sessionId === sessionMatch[1])
    if (!target) {
      return jsonResponse({ success: false, error: 'Session not found or access denied' }, 403)
    }
    target.title = title.trim()
    writeChatSessions(sessions)
    return jsonResponse({ success: true })
  }

  if (pathname === '/api/chat/history' && method === 'GET') {
    const sid = query.get('sessionId')
    const session = readChatSessions().find((s) => s.sessionId === sid)
    return jsonResponse({ success: true, data: { messages: session ? session.messages : [] } })
  }

  if (pathname === '/api/chat/stream' && method === 'POST') {
    let queryText = ''
    let sessionId = ''
    try {
      const body = JSON.parse((options.body as string) || '{}')
      queryText = body.message || body.query || ''
      sessionId = body.sessionId || ''
    } catch {}
    const { hits, answer } = keywordAnswer(state, queryText)
    const disclosure = '\n\n—\n*Browser-local demo: answers come from exact keyword matching over the fixture data, not AI synthesis. The live product uses Gemini with the same evidence citations.*'
    const fullText = answer + disclosure

    // persist into the session
    const sessions = readChatSessions()
    let session = sessions.find((s) => s.sessionId === sessionId)
    if (!session) {
      session = {
        sessionId: `demo-session-${Date.now().toString(36)}`,
        title: queryText.slice(0, 50) || 'New Chat',
        createdAt: new Date().toISOString(),
        lastMessageAt: new Date().toISOString(),
        messageCount: 0,
        messages: [],
      }
      sessions.unshift(session)
    }
    session.messages.push({ role: 'user', content: queryText, timestamp: new Date().toISOString() })
    session.messages.push({ role: 'assistant', content: fullText, timestamp: new Date().toISOString() })
    session.messageCount = session.messages.length
    session.lastMessageAt = new Date().toISOString()
    if (session.title === 'New Chat' && queryText) session.title = queryText.slice(0, 50)
    writeChatSessions(sessions)

    const sources = hits.slice(0, 5).map((m) => ({
      messageId: m.id,
      sender: m.sender,
      chatName: m.chat_name || 'Unknown',
      content: m.content,
      timestamp: m.timestamp,
      matchReason: 'Keyword match',
    }))
    // SSE framing: delta chunks then the done chunk, exactly the contract the
    // page's stream reader consumes.
    const encoder = new TextEncoder()
    const chunks: string[] = []
    const step = Math.max(1, Math.floor(fullText.length / 6))
    for (let i = 0; i < fullText.length; i += step) {
      chunks.push(`data: ${JSON.stringify({ delta: fullText.slice(i, i + step) })}\n\n`)
    }
    chunks.push(`data: ${JSON.stringify({
      done: true,
      sessionId: session.sessionId,
      sessionTitle: session.title,
      sources,
      suggestions: ['Summarize today', 'Find my tasks', 'Create task: Review release notes'],
      stats: { messagesSearched: state.messages.length, sourcesFound: hits.length },
      model: 'browser-local-keyword',
    })}\n\n`)
    const body = chunks.join('')
    return new Response(encoder.encode(body) as unknown as BodyInit, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  }

  // ── privacy/blocked — the demo fixture carries no ignored contacts, and an
  // empty successful list is the honest representation of that ──
  if (pathname === '/api/privacy/blocked' && method === 'GET') {
    return jsonResponse({ success: true, data: [] })
  }
  if (pathname === '/api/privacy/blocked' && method === 'POST') {
    return jsonResponse({ success: false, error: 'Ignoring contacts changes capture rules — that needs the live backend. In the demo, the privacy list stays empty.' }, 501)
  }
  if (pathname.startsWith('/api/privacy/blocked/') && method === 'DELETE') {
    return jsonResponse({ success: false, error: 'Not part of the browser-local demo — this surface needs the live backend' }, 501)
  }

  // ── gmail messages — the same small deterministic set the backend fixture
  // carries, so the inbox's Gmail lane is real rather than empty ──
  // Gmail status/sync — exact port of the backend's own demo-mode behavior
  // (gmail.ts): connected with the obviously-demo identity demo@mindline.local,
  // sync an honest no-op that discloses "already current". Without these the
  // lane never renders and the fixture messages are dead data.
  if (pathname === '/api/gmail/status' && method === 'GET') {
    return jsonResponse({
      success: true,
      data: {
        connected: true,
        email: 'demo@mindline.local',
        lastSyncAt: new Date().toISOString(),
        totalSynced: 2,
        syncEnabled: true,
      },
    })
  }
  if (pathname === '/api/gmail/sync' && method === 'POST') {
    return jsonResponse({
      success: true,
      data: { synced: 0, total: 2, demo: true, message: 'Demo Gmail dataset is already current' },
    })
  }

  if (pathname === '/api/gmail/messages' && method === 'GET') {
    const gmail = [
      {
        id: 'demo-gmail-1', gmail_id: 'demo-gmail-1',
        from_email: 'priya@productstudio.example', from_name: 'Priya Raman',
        subject: 'Release freeze moved to 7 PM',
        snippet: 'QA accepts one more candidate tonight — finish the payment-retry patch and post the signed build link before 6 PM.',
        body_text: 'Please finish the payment-retry patch and post the signed build link before 6 PM. QA will only accept one more candidate tonight.',
        labels: ['INBOX', 'IMPORTANT'], gmail_timestamp: daysAgo(0, 9, 20),
        is_read: false, has_attachments: false,
        classification: 'work', decision: 'create', priority: 'urgent',
      },
      {
        id: 'demo-gmail-2', gmail_id: 'demo-gmail-2',
        from_email: 'mentor@ssn.example', from_name: 'Dr. Meena Krishnan',
        subject: 'Scholarship statement feedback',
        snippet: 'Your draft is strong. Tighten the systems-project evidence and send the final version by Friday.',
        body_text: 'Your draft is strong. Tighten the systems-project evidence and send the final version by Friday.',
        labels: ['INBOX'], gmail_timestamp: daysAgo(1, 16, 45),
        is_read: true, has_attachments: true,
        classification: 'study', decision: 'create', priority: 'high',
      },
      {
        id: 'demo-gmail-3', gmail_id: 'demo-gmail-3',
        from_email: 'digest@devnews.example', from_name: 'DevNews Digest',
        subject: 'This week in developer tools',
        snippet: 'AI coding agents, TypeScript performance, and a new release radar.',
        body_text: 'AI coding agents, TypeScript performance, and a new release radar.',
        labels: ['INBOX', 'PROMOTIONS'], gmail_timestamp: daysAgo(2, 8, 5),
        is_read: true, has_attachments: false,
        classification: 'ignore', decision: 'ignore', priority: 'low',
      },
    ]
    const limit = parseInt(query.get('limit') || '100', 10)
    return jsonResponse({ success: true, data: gmail.slice(0, limit), total: gmail.length })
  }

  // anything else: not implemented in the demo. The refusal is explicit rather
  // than a network fall-through because in demo mode nothing should touch the
  // network at all — the visitor is unauthenticated and the backend may be
  // suspended; a fast honest error exercises the same degradation paths the
  // product already carries for backend-down, instead of a slow certain failure.
  return jsonResponse({
    success: false,
    error: 'Not part of the browser-local demo — this surface needs the live backend',
    demo: 'browser-local',
  }, 501)
}
