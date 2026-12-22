/**
 * Backend Server Entry Point
 * WhatsApp Task Manager API with Integrated WhatsApp Client
 */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { isDemoMode } from './utils/demo-mode';

// Load environment variables from backend .env only
dotenv.config({ path: path.resolve(__dirname, '../.env') });

// Import auth middleware
import { requireAuth } from './middleware/auth-supabase';

// Import routes
import messagesRouter from './routes/messages-hybrid';
import classifyRouter from './routes/classify';
import statsRouter from './routes/stats-hybrid';
import healthRouter from './routes/health';
import whatsappRouter, { setWhatsAppFunctions } from './routes/whatsapp';
import logsRouter from './routes/logs';
import actionItemsRouter from './routes/action-items-hybrid';
import authRouter from './routes/auth-supabase';
import searchRouter from './routes/search';
import chatRouter from './routes/chat';
import dailySummaryRouter from './routes/daily-summary';
import gmailRouter from './routes/gmail';
import privacyRouter from './routes/privacy';
import wikiExportRouter from './routes/wiki-export';
import { systemState } from './services/system-state';
import { startGmailAutoSync, stopGmailAutoSync } from './services/gmail-auto-sync';
import { startDigestScheduler } from './services/digest-scheduler';

// Import WhatsApp service
import { startWhatsApp, stopWhatsApp, logoutWhatsApp, setSessionOwner, getSessionOwner, refreshSessionJwt } from './services/whatsapp-integrated';
import log from './services/activity-log';
import clog from './services/console-logger';
import { initMLClassifier } from './classifier/ml';
import { seedDemoData, ensureDemoDataFresh } from './services/demo-data';

// Wire up WhatsApp functions to routes
setWhatsAppFunctions(startWhatsApp, stopWhatsApp, logoutWhatsApp, setSessionOwner, getSessionOwner);

const app = express();
const PORT = process.env.PORT || 3001;
const AUTO_START_WHATSAPP = process.env.AUTO_START_WHATSAPP !== 'false';

// Trust proxy for rate limiting behind reverse proxies (Render, Heroku, etc.)
app.set('trust proxy', 1);

// Security middleware — allow cross-origin resource sharing for media endpoints
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      // The backend can serve the SPA same-origin. Browser auth and font
      // resource hints are connect operations, so the default-src fallback is
      // not enough; name the exact third-party connect surfaces instead of
      // letting combined deployments silently block sign-in/font loading.
      'connect-src': ["'self'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com', 'https://*.supabase.co'],
      'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'media-src': ["'self'", 'blob:'],
      'worker-src': ["'self'", 'blob:'],
      'frame-src': ["'none'"],
    },
  },
}));

// CORS - strict allowed origins
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://whatsappautomation-gamma.vercel.app',
  // NOTE: the bare whatsappautomation.vercel.app host is deliberately absent —
  // it serves a foreign unrelated app (verified 2026-12-21), so allowing it
  // here would extend credentialed API access to whatever runs there.
  process.env.FRONTEND_URL
].filter(Boolean) as string[];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, health checks)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    // Credential-free demo mode is loopback-only in practice. Allow any local
    // loopback dev-server port so POST/SSE browser requests are not dependent
    // on the exact Vite port that happened to be free.
    if (isDemoMode()) {
      try {
        const url = new URL(origin);
        if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
          return callback(null, true);
        }
      } catch {
        // Fall through to the explicit rejection below.
      }
    }
    // Allow only this project's generated Vercel preview URLs, never every
    // *.vercel.app site. A bare project-name prefix is still attacker-
    // registerable globally (whatsappautomation-evil.vercel.app); generated
    // team deployment hosts carry the owning team suffix.
    try {
      const url = new URL(origin);
      const host = url.hostname;
      if (
        url.protocol === 'https:'
        && host.startsWith('whatsappautomation-')
        && host.endsWith('-srikrishnadevelopers-projects.vercel.app')
      ) {
        return callback(null, true);
      }
    } catch {
      // Fall through to the explicit rejection below.
    }
    console.warn(`CORS blocked origin: ${origin}`);
    // Deliberate 403, not a bare 500: CORS rejection is enforcement, not a
    // server fault — 5xx noise from internet scanners masks real incidents.
    const blocked = new Error('Origin not allowed') as Error & { status?: number };
    blocked.status = 403;
    return callback(blocked, false);
  },
  credentials: true
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 300,
  message: { success: false, error: 'Too many requests, please slow down' }
});
app.use('/api/', limiter);

// Logging
// Redact bearer tokens supplied in SSE query strings before writing access logs.
morgan.token('safe-url', (req: any) => {
  const raw = req.originalUrl || req.url || '';
  return raw.replace(/([?&]token=)[^&\s]+/g, '$1[redacted]');
});
app.use(morgan(':method :safe-url :status :res[content-length] - :response-time ms'));

// Body parsing
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '1mb' }));
app.use(express.urlencoded({ extended: true, limit: process.env.URLENCODED_BODY_LIMIT || '1mb' }));

// Compression
// SSE must never be compressed: compression buffers chunks before flushing,
// which stalls realtime event delivery indefinitely for browser clients
// (they always negotiate gzip). Everything else still compresses.
app.use(compression({
  filter: (req, res) => {
    if (res.getHeader('Content-Type') === 'text/event-stream') return false;
    return compression.filter(req, res);
  },
}));

// Auto-refresh the WhatsApp session JWT on every authenticated request.
// This keeps the stored JWT fresh so long-running WhatsApp sessions can
// continue writing to Supabase even after the original JWT would have expired.
const refreshJwtMiddleware = (req: any, _res: any, next: any) => {
  if (req.userId && req.supabaseToken) {
    refreshSessionJwt(req.userId, req.supabaseToken);
  }
  next();
};

// Keep the credential-free review harness anchored to the current day. The
// dataset is isolated memory in demo mode, so this never rewrites real user data.
const demoFreshnessMiddleware = async (req: any, _res: any, next: any) => {
  if (isDemoMode() && req.userId) {
    try {
      await ensureDemoDataFresh(req.userId);
    } catch (error: any) {
      console.warn('Demo freshness check failed:', error.message);
    }
  }
  next();
};

// ── Public routes (no auth required) ──
app.use('/api/auth', authRouter);
app.use('/api/health', healthRouter);
app.use('/api/whatsapp', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, whatsappRouter);

// ── Protected routes (requireAuth) ──
app.use('/api/messages', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, messagesRouter);
app.use('/api/classify', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, classifyRouter);
app.use('/api/stats', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, statsRouter);
app.use('/api/logs', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, logsRouter);
app.use('/api/actions', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, actionItemsRouter);
app.use('/api/search', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, searchRouter);
app.use('/api/chat', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, chatRouter);
app.use('/api/daily-summary', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, dailySummaryRouter);
app.use('/api/gmail',   requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, gmailRouter);
app.use('/api/privacy', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, privacyRouter);
app.use('/api/wiki-export', requireAuth, refreshJwtMiddleware, demoFreshnessMiddleware, wikiExportRouter);

const frontendDist = path.resolve(__dirname, '../../frontend/frontend/dist');
const frontendIndex = path.join(frontendDist, 'index.html');
const hasFrontendBuild = fs.existsSync(frontendIndex);

if (hasFrontendBuild) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(frontendIndex);
  });
} else {
  app.get('/', (req, res) => {
    res.json({
      name: 'WhatsApp Task Manager API',
      version: '2.0.0',
      status: 'running',
      endpoints: {
        auth: '/api/auth',
        health: '/api/health',
        messages: '/api/messages',
        classify: '/api/classify',
        stats: '/api/stats',
        logs: '/api/logs',
        whatsapp: '/api/whatsapp',
        actions: '/api/actions',
        search: '/api/search',
        dailySummary: '/api/daily-summary',
        gmail: '/api/gmail',
        wikiExport: '/api/wiki-export'
      }
    });
  });
}

// Error handling middleware
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Error:', err.message);
  const status = Number.isInteger(err.status) ? err.status : 500;
  const message = status < 500 || process.env.NODE_ENV === 'development'
    ? err.message || 'Internal Server Error'
    : 'Internal Server Error';
  res.status(status).json({ error: true, message });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: true,
    message: 'Endpoint not found'
  });
});

// Start server
app.listen(PORT, async () => {
  clog.logStartupBanner(PORT);
  log.success('Server Started', `API running at http://localhost:${PORT}`);
  log.info('Frontend URL', process.env.FRONTEND_URL || 'http://localhost:5173');

  const encryptionSecret = process.env.ENCRYPTION_SECRET || '';
  if (!encryptionSecret) {
    if (!isDemoMode()) log.warning('Encryption Disabled', 'ENCRYPTION_SECRET is not set; WhatsApp, Gmail, memory, and chat data will be stored without field-level encryption');
  } else if (encryptionSecret.length < 32) {
    log.error('Weak Encryption Configuration', 'ENCRYPTION_SECRET must be at least 32 characters; encrypted writes will fail closed');
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    // The anon fallback keeps user-scoped reads working, but every operation
    // designed to bypass RLS (writes, aggregation, cross-user jobs) silently
    // degrades. This is the single most common production misconfiguration.
    log.error('Service Role Missing', 'SUPABASE_SERVICE_ROLE_KEY is not set; server-side operations fall back to the RLS-restricted anon key and will fail or return empty results');
  }

  console.log('');
  console.log('🚀 WhatsApp Task Manager v2.0 - Supabase Edition');
  console.log('━'.repeat(50));
  console.log(`📡 API Server: http://localhost:${PORT}`);
  console.log(`🔗 Frontend: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
  console.log('━'.repeat(50));
  console.log('');
  console.log('📋 API Endpoints:');
  console.log('  POST /api/auth/*       - Auth (public)');
  console.log('  GET  /api/health       - Health check (public)');
  console.log('  GET  /api/messages     - List messages (auth)');
  console.log('  POST /api/classify     - Classify text (auth)');
  console.log('  GET  /api/stats        - Statistics (auth)');
  console.log('  GET  /api/logs         - Activity logs (auth)');
  console.log('  GET  /api/actions      - Action items (auth)');
  console.log('  GET  /api/whatsapp/*   - WhatsApp control (auth)');
  console.log('  POST /api/search       - AI search (auth)');
  console.log('  GET  /api/daily-summary - Daily summary (auth)');
  console.log('  GET  /api/wiki-export/daily - JOS wiki markdown export (auth)');
  console.log('  GET  /api/gmail/*      - Gmail integration (auth)');
  console.log('');

  if (isDemoMode()) {
    await seedDemoData();
  }

  // Initialize ML classifier (loads trained Naive Bayes model)
  try {
    const mlOk = await initMLClassifier();
    if (mlOk) {
      log.success('ML Classifier Ready', 'Naive Bayes model loaded — free, fast, ~97% accuracy');
    } else {
      log.warning('ML Classifier Not Available', "Run 'npx ts-node src/classifier/ml/train.ts' to train");
    }
  } catch (err: any) {
    log.warning('ML Classifier Init Failed', err.message);
  }

  // Auto-start WhatsApp if enabled
  if (isDemoMode()) {
    log.info('WhatsApp Demo Mode', 'Using seeded local demo data; real WhatsApp auto-connect is disabled');
  } else if (AUTO_START_WHATSAPP) {
    const owner = getSessionOwner();
    if (owner) {
      log.info('Auto-starting WhatsApp', `Session owner: ${owner.substring(0, 8)}... — Set AUTO_START_WHATSAPP=false in .env to disable`);
    } else {
      log.warning('Auto-starting WhatsApp', 'No session owner on disk — messages will be in-memory until a user logs in via the frontend');
    }
    
    setTimeout(() => {
      startWhatsApp().catch(err => {
        log.error('WhatsApp Auto-start Failed', err.message);
      });
    }, 2000);
  } else {
    log.info('WhatsApp Manual Mode', 'POST /api/whatsapp/start to connect');
  }

  // Start Gmail auto-sync scheduler
  if (!isDemoMode()) {
    startGmailAutoSync();
  }

  // Morning digest scheduler — safe in every mode: it no-ops unless WhatsApp
  // is connected and there are due/overdue tasks worth mentioning.
  startDigestScheduler();
});

// Graceful shutdown handling
async function gracefulShutdown(signal: string) {
  console.log(`📴 ${signal} received, shutting down gracefully...`);
  try {
    await stopWhatsApp();
  } catch (e) {
    console.error('WhatsApp stop error during shutdown:', e);
  }
  stopGmailAutoSync();
  await systemState.shutdown();
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

export default app;
