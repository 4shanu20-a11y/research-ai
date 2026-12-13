import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import {
  AUTH_COOKIE_NAME,
  isAccessLockEnabled,
  isRequestAuthenticated,
  issueSessionToken,
  verifyAccessPassword,
} from '../middleware/auth';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  message: { success: false, error: 'Too many unlock attempts. Please wait 15 minutes and try again.' },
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

function isHttpsRequest(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.VERCEL);
}

// ----------------------------------------------------------------
// GET /api/auth/status — check if site lock is active & current session state
// ----------------------------------------------------------------
router.get('/status', (req: Request, res: Response) => {
  const status = isRequestAuthenticated(req);
  res.json({
    success: true,
    ...status,
  });
});

// ----------------------------------------------------------------
// POST /api/auth/login — verify password & set HttpOnly session cookie
// ----------------------------------------------------------------
router.post('/login', loginLimiter, (req: Request, res: Response) => {
  if (!isAccessLockEnabled()) {
    res.json({
      success: true,
      lockEnabled: false,
      authenticated: true,
    });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    res.status(400).json({
      success: false,
      error: 'Password is required.',
    });
    return;
  }

  if (!verifyAccessPassword(password)) {
    res.status(401).json({
      success: false,
      error: 'Incorrect password. Access denied.',
    });
    return;
  }

  const { token, expiresAt } = issueSessionToken();
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 24 * 60 * 60 * 1000,
  });

  res.json({
    success: true,
    lockEnabled: true,
    authenticated: true,
    expiresAt,
  });
});

// ----------------------------------------------------------------
// POST /api/auth/logout — lock session & clear cookie
// ----------------------------------------------------------------
router.post('/logout', (req: Request, res: Response) => {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
  });

  res.json({
    success: true,
    lockEnabled: isAccessLockEnabled(),
    authenticated: !isAccessLockEnabled(),
  });
});

export default router;
