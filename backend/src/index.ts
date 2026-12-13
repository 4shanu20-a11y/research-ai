import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { connectDatabase } from './services/database';
import conversationsRouter from './routes/conversations';
import exportRouter from './routes/export';
import statusRouter from './routes/status';
import authRouter from './routes/auth';
import { requireAccessAuth } from './middleware/auth';

const app = express();

app.set('trust proxy', 1);

// Process-level crash prevention
process.on('unhandledRejection', (reason: any) => {
  console.error('[Process Unhandled Rejection]', reason?.message || reason);
});
process.on('uncaughtException', (err: any) => {
  console.error('[Process Uncaught Exception]', err?.message || err);
});

// ----------------------------------------------------------------
// Security middleware
// ----------------------------------------------------------------
app.use(helmet({
  crossOriginEmbedderPolicy: false,
}));

const allowedOrigins = [
  config.frontendUrl,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.vercel.app')) {
      callback(null, true);
    } else {
      callback(null, origin === config.frontendUrl);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// Rate limiting — prevent abuse
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100,
  message: { error: 'Too many requests. Please wait a moment.' },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.ip ||
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : '') ||
    'unknown',
  validate: false,
});
app.use(limiter);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// ----------------------------------------------------------------
// Serverless database initialization (Vercel)
// ----------------------------------------------------------------
let dbInitPromise: Promise<unknown> | null = null;
if (process.env.VERCEL) {
  app.use('/api', async (_req, _res, next) => {
    try {
      if (!dbInitPromise) {
        dbInitPromise = connectDatabase().catch((err) => {
          dbInitPromise = null;
          throw err;
        });
      }
      await dbInitPromise;
    } catch {
      // connectDatabase falls back cleanly to memory mode
    }
    next();
  });
}

// ----------------------------------------------------------------
// Routes
// ----------------------------------------------------------------
app.use('/api/auth', authRouter);
app.use('/api', requireAccessAuth);
app.use('/api/status', statusRouter);
app.use('/api/conversations', conversationsRouter);
app.use('/api/export', exportRouter);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found.' });
});

// Global error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[Error]', err?.message);
  res.status(500).json({ error: 'Internal server error.' });
});

// ----------------------------------------------------------------
// Start server
// ----------------------------------------------------------------
async function start() {
  const dbResult = await connectDatabase();
  console.log(`[DB] ${dbResult.message}`);

  app.listen(config.port, () => {
    console.log(`\n🚀 TMM Research Backend running on http://localhost:${config.port}`);
    console.log(`   Mode: ${dbResult.mode.toUpperCase()}`);
    if (dbResult.mode === 'memory') {
      console.log(`   ⚠️  PREVIEW MODE: Data will not persist. Add MONGODB_URI to .env to enable persistence.`);
    }
  });
}

if (!process.env.VERCEL && process.env.NODE_ENV !== 'test') {
  start().catch(console.error);
}

export default app;

