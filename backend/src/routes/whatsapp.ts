/**
 * WhatsApp Routes - Full Integration with WhatsApp Service
 * Handles QR code, connection, status, and real-time events
 * Single-owner model: only one user can control the WhatsApp session at a time
 */

import { Router, Request, Response } from 'express';
import { EventEmitter } from 'events';
import { subscribeToLogs, unsubscribeFromLogs } from '../services/console-logger';
import { getMediaFromCache, redownloadMedia } from '../services/whatsapp-integrated';

const router = Router();

// A WhatsApp session contains private messages, media, phone-number identity,
// logs, and control of the linked device. In this single-owner deployment only
// the authenticated owner may inspect or control it once ownership exists.
router.use((req: Request, res: Response, next) => {
  if (process.env.DEMO_BYPASS === '1') return next();
  const owner = getSessionOwnerFn ? getSessionOwnerFn() : null;
  if (owner && owner !== req.userId) {
    return res.status(423).json({
      success: false,
      error: 'WhatsApp session is owned by another user. Wait for them to disconnect.'
    });
  }

  // An ownerless service may still hold an auto-restored WhatsApp session and
  // private logs/media. Only the explicit start action may claim ownership;
  // never expose session state merely because ownership has not been set yet.
  if (!owner && !(req.method === 'POST' && req.path === '/start')) {
    return res.status(409).json({
      success: false,
      error: 'WhatsApp session has no owner yet. Start it to claim this session.'
    });
  }
  next();
});

// Import startWhatsApp and stopWhatsApp functions
let startWhatsAppFn: ((force?: boolean) => Promise<void>) | null = null;
let stopWhatsAppFn: (() => Promise<void>) | null = null;
let logoutWhatsAppFn: (() => Promise<void>) | null = null;
let setSessionOwnerFn: ((userId: string, jwt?: string) => void) | null = null;
let getSessionOwnerFn: (() => string | null) | null = null;

// Set the WhatsApp functions (called from index.ts after import)
export function setWhatsAppFunctions(
  start: (force?: boolean) => Promise<void>,
  stop: () => Promise<void>,
  logout?: () => Promise<void>,
  setOwner?: (userId: string, jwt?: string) => void,
  getOwner?: () => string | null
) {
  startWhatsAppFn = start;
  stopWhatsAppFn = stop;
  logoutWhatsAppFn = logout || null;
  setSessionOwnerFn = setOwner || null;
  getSessionOwnerFn = getOwner || null;
}

// WhatsApp State Types
interface WhatsAppState {
  status: 'initializing' | 'qr_ready' | 'connecting' | 'authenticating' | 'loading_chats' | 'connected' | 'disconnected' | 'error';
  qrCode: string | null;
  user: { name: string; phone: string } | null;
  lastUpdate: string;
  error: string | null;
  messagesProcessed: number;
  progress: number; // 0-100 for loading progress
  progressText: string; // e.g., "Loading your chats [33%]"
  connectionStartTime: number | null; // For timing
}

// In-memory state
let whatsappState: WhatsAppState = {
  status: 'disconnected',
  qrCode: null,
  user: null,
  lastUpdate: new Date().toISOString(),
  error: null,
  messagesProcessed: 0,
  progress: 0,
  progressText: '',
  connectionStartTime: null
};

// Event emitter for SSE
const whatsappEvents = new EventEmitter();

// Store connected SSE clients
const sseClients: Set<Response> = new Set();

// Broadcast to all clients
function broadcastState() {
  const data = `data: ${JSON.stringify(whatsappState)}\n\n`;
  sseClients.forEach(client => {
    try {
      client.write(data);
    } catch (e) {
      sseClients.delete(client);
    }
  });
}

// Update state helper (exported for WhatsApp service to use)
export function updateWhatsAppState(updates: Partial<WhatsAppState>) {
  whatsappState = {
    ...whatsappState,
    ...updates,
    lastUpdate: new Date().toISOString()
  };
  broadcastState();
}

export function getWhatsAppState() {
  return whatsappState;
}

function demoWhatsAppState(): WhatsAppState {
  return {
    status: 'connected',
    qrCode: null,
    user: { name: 'Mindline Demo', phone: '+91 90000 00000' },
    lastUpdate: new Date().toISOString(),
    error: null,
    messagesProcessed: 10,
    progress: 100,
    progressText: 'Demo inbox ready',
    connectionStartTime: null,
  };
}

// GET /api/whatsapp/status
router.get('/status', (req: Request, res: Response) => {
  res.json({
    success: true,
    data: process.env.DEMO_BYPASS === '1' ? demoWhatsAppState() : whatsappState
  });
});

// POST /api/whatsapp/start - Start WhatsApp (trigger connection)
router.post('/start', async (req: Request, res: Response) => {
  if (process.env.DEMO_BYPASS === '1') {
    return res.json({ success: true, message: 'Demo WhatsApp session is already connected', data: demoWhatsAppState() });
  }

  // Check for force parameter from request body
  const forceConnect = req.body?.force === true;
  
  // Single-owner enforcement: only one user can own the session
  const currentOwner = getSessionOwnerFn ? getSessionOwnerFn() : null;
  if (currentOwner && currentOwner !== req.userId) {
    return res.status(423).json({
      success: false,
      error: 'WhatsApp session is owned by another user. Wait for them to disconnect.',
      data: whatsappState
    });
  }
  
  // Claim ownership BEFORE any early return: the auto-started session is often
  // already initializing/qr_ready, and returning early without claiming leaves
  // the session permanently ownerless — every status/QR poll then 403s and the
  // user can never connect.
  if (setSessionOwnerFn && req.userId) {
    setSessionOwnerFn(req.userId, req.supabaseToken);
  }

  if (whatsappState.status === 'connected' && !forceConnect) {
    return res.json({
      success: true,
      message: 'WhatsApp is already connected',
      data: whatsappState
    });
  }

  // Allow restart if status is error or if force is requested
  // This helps users recover from stuck states
  if (!forceConnect && (whatsappState.status === 'initializing' || whatsappState.status === 'qr_ready')) {
    return res.json({
      success: true,
      message: 'WhatsApp is already starting',
      data: whatsappState
    });
  }


  // Actually start WhatsApp with force=true since this is user-initiated
  if (startWhatsAppFn) {
    // Start asynchronously - always use force=true for user actions
    startWhatsAppFn(true).catch(err => {
      console.error('WhatsApp start error:', err);
      updateWhatsAppState({ 
        status: 'error', 
        error: err.message 
      });
    });

    res.json({
      success: true,
      message: 'Starting WhatsApp... Watch for QR code.',
      data: { ...whatsappState, status: 'initializing' }
    });
  } else {
    res.status(500).json({
      success: false,
      error: 'WhatsApp service not initialized'
    });
  }
});

// POST /api/whatsapp/stop
router.post('/stop', async (req: Request, res: Response) => {
  try {
    if (stopWhatsAppFn) {
      await stopWhatsAppFn();
    }
  } catch (e) {
    // Ignore stop errors
  }
  
  updateWhatsAppState({
    status: 'disconnected',
    qrCode: null,
    user: null,
    error: null,
    progress: 0,
    progressText: '',
    connectionStartTime: null
  });

  res.json({
    success: true,
    message: 'WhatsApp disconnected'
  });
});

// POST /api/whatsapp/logout - Full logout and clear session
router.post('/logout', async (req: Request, res: Response) => {
  try {
    // Use the logout function which clears Supabase session
    if (logoutWhatsAppFn) {
      await logoutWhatsAppFn();
    } else if (stopWhatsAppFn) {
      // Fallback to stop if logout not available
      await stopWhatsAppFn();
    }
  } catch (e) {
    console.error('Logout error:', e);
  }
  
  updateWhatsAppState({
    status: 'disconnected',
    qrCode: null,
    user: null,
    error: null,
    progress: 0,
    progressText: '',
    connectionStartTime: null
  });

  res.json({
    success: true,
    message: 'Logged out and session cleared'
  });
});

// GET /api/whatsapp/qr
router.get('/qr', (req: Request, res: Response) => {
  if (whatsappState.status === 'connected') {
    return res.json({
      success: true,
      data: {
        status: 'connected',
        user: whatsappState.user,
        message: 'WhatsApp is already connected'
      }
    });
  }

  if (whatsappState.qrCode) {
    return res.json({
      success: true,
      data: {
        status: 'qr_ready',
        qrCode: whatsappState.qrCode,
        message: 'Scan this QR code with WhatsApp'
      }
    });
  }

  return res.json({
    success: true,
    data: {
      status: whatsappState.status,
      message: whatsappState.status === 'disconnected'
        ? 'Click "Connect" to start WhatsApp'
        : 'Waiting for QR code...'
    }
  });
});

// GET /api/whatsapp/qr-image - Proxy QR image from popup server
router.get('/qr-image', async (req: Request, res: Response) => {
  try {
    // Try to fetch from wa-automate's popup server
    const response = await fetch('http://localhost:3333/qr');
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (contentType) {
        res.setHeader('Content-Type', contentType);
      }
      const buffer = await response.arrayBuffer();
      res.send(Buffer.from(buffer));
    } else {
      res.status(404).json({ success: false, error: 'QR not available' });
    }
  } catch (error: any) {
    // Popup server not running or no QR available
    res.status(503).json({ 
      success: false, 
      error: 'QR server not available',
      details: error.message 
    });
  }
});

// GET /api/whatsapp/events - SSE for real-time updates
// GET /api/whatsapp/logs   - SSE stream of every console log line
router.get('/logs', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.write(`data: ${JSON.stringify({ line: '── log stream connected ──\n' })}\n\n`);
  subscribeToLogs(res);
  const heartbeat = setInterval(() => {
    try { res.write(`: heartbeat\n\n`); } catch { clearInterval(heartbeat); unsubscribeFromLogs(res); }
  }, 25000);
  req.on('close', () => { clearInterval(heartbeat); unsubscribeFromLogs(res); });
});

// GET /api/whatsapp/events - SSE for real-time updates
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Send initial state
  res.write(`data: ${JSON.stringify(process.env.DEMO_BYPASS === '1' ? demoWhatsAppState() : whatsappState)}\n\n`);

  // Add to clients
  sseClients.add(res);

  // Heartbeat every 30 seconds
  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch (e) {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 30000);

  // Cleanup on close
  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});


function createDemoWav(): Buffer {
  const sampleRate = 8000;
  const seconds = 0.8;
  const samples = Math.floor(sampleRate * seconds);
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i++) {
    const envelope = 1 - i / samples;
    const value = Math.round(Math.sin((i / sampleRate) * Math.PI * 2 * 520) * 12000 * envelope);
    buffer.writeInt16LE(value, 44 + i * 2);
  }
  return buffer;
}

function createDemoPdf(): Buffer {
  const text = 'BT /F1 18 Tf 72 720 Td (Mindline demo sprint retrospective) Tj 0 -28 Td (Action items: release, interview, dataset review.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function getDemoMedia(messageKey: string) {
  if (process.env.DEMO_BYPASS !== '1') return null;
  if (messageKey === 'demo-wa-ride-audio') {
    const buffer = createDemoWav();
    return { buffer, mimeType: 'audio/wav', fileName: 'weekend-ride-voice-note.wav', size: buffer.length };
  }
  if (messageKey === 'demo-wa-retro-doc') {
    const buffer = createDemoPdf();
    return { buffer, mimeType: 'application/pdf', fileName: 'Sprint retro notes.pdf', size: buffer.length };
  }
  return null;
}

// GET /api/whatsapp/media/:messageKey - Stream a cached media buffer to the client
// Tries in-memory → disk → on-demand re-download from WhatsApp servers
router.get('/media/:messageKey', async (req: Request, res: Response) => {
  const { messageKey } = req.params;

  // Demo mode serves tiny deterministic local fixtures for seeded media cards.
  let entry = getDemoMedia(messageKey) as any;

  // 1) Check in-memory + disk cache
  if (!entry) entry = getMediaFromCache(messageKey);

  // 2) If not cached, attempt on-demand re-download from WhatsApp servers
  if (!entry) {
    try {
      entry = await redownloadMedia(messageKey);
    } catch { /* swallow — will 404 below */ }
  }

  if (!entry) {
    return res.status(404).json({
      success: false,
      error: 'Media not found. The file may have expired on WhatsApp servers.'
    });
  }

  // Safe filename — strip any path traversal chars
  const safeName = entry.fileName.replace(/[^a-zA-Z0-9._\- ]/g, '_');

  // Images and stickers are served inline so <img> tags can display them directly
  const isInlineMedia = entry.mimeType.startsWith('image/');
  const disposition   = isInlineMedia ? `inline; filename="${safeName}"` : `attachment; filename="${safeName}"`;

  res.setHeader('Content-Type', entry.mimeType);
  res.setHeader('Content-Disposition', disposition);
  res.setHeader('Content-Length', entry.size.toString());
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.send(entry.buffer);
});

export default router;
