import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

export const AUTH_COOKIE_NAME = 'tmm_access_token';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface TokenPayload {
  iat: number;
  exp: number;
  nonce: string;
}

/**
 * Returns the configured site access password if lock mode is enabled.
 * Always reads from environment variables; never hardcodes a fallback password.
 */
export function getAccessPassword(): string {
  return (process.env.APP_ACCESS_PASSWORD || '').trim();
}

export function isAccessLockEnabled(): boolean {
  return getAccessPassword().length > 0;
}

function getAuthSigningKey(): string {
  const integritySecret = process.env.INTEGRITY_SIGNING_SECRET || 'tmm-research-signing-key-default-secret';
  const password = getAccessPassword();
  // Folding the configured password into the HMAC key ensures password rotation
  // immediately invalidates all previously issued tokens across stateless instances.
  return crypto
    .createHash('sha256')
    .update(`tmm-auth:${integritySecret}:${password}`, 'utf8')
    .digest('hex');
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Constant-time password comparison using SHA-256 digests so timing cannot
 * leak password length or prefix matches.
 */
export function verifyAccessPassword(candidate: string): boolean {
  const configured = getAccessPassword();
  if (!configured || typeof candidate !== 'string' || !candidate) {
    return false;
  }
  const candidateDigest = sha256Buffer(candidate);
  const configuredDigest = sha256Buffer(configured);
  return crypto.timingSafeEqual(candidateDigest, configuredDigest);
}

/**
 * Issue a stateless HMAC-SHA256 signed session token safe for serverless deployments.
 */
export function issueSessionToken(ttlMs: number = DEFAULT_TTL_MS): { token: string; expiresAt: string } {
  const now = Date.now();
  const payload: TokenPayload = {
    iat: now,
    exp: now + ttlMs,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getAuthSigningKey())
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return {
    token: `${payloadB64}.${signature}`,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function verifySessionToken(token: string | undefined | null): { valid: boolean; expiresAt?: string } {
  if (!token || typeof token !== 'string' || !isAccessLockEnabled()) {
    return { valid: false };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false };
  }

  const [payloadB64, signatureB64] = parts;
  try {
    const expectedSig = crypto
      .createHmac('sha256', getAuthSigningKey())
      .update(payloadB64, 'utf8')
      .digest('base64url');

    const actualBuf = Buffer.from(signatureB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      return { valid: false };
    }

    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp <= Date.now()) {
      return { valid: false };
    }

    return {
      valid: true,
      expiresAt: new Date(decoded.exp).toISOString(),
    };
  } catch {
    return { valid: false };
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function extractAuthToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  return cookies[AUTH_COOKIE_NAME] || null;
}

export function isRequestAuthenticated(req: Request): { lockEnabled: boolean; authenticated: boolean; expiresAt?: string } {
  const lockEnabled = isAccessLockEnabled();
  if (!lockEnabled) {
    return { lockEnabled: false, authenticated: true };
  }

  const token = extractAuthToken(req);
  const verification = verifySessionToken(token);
  return {
    lockEnabled: true,
    authenticated: verification.valid,
    expiresAt: verification.expiresAt,
  };
}

/**
 * Express middleware enforcing password authentication on all protected API endpoints
 * whenever APP_ACCESS_PASSWORD is configured.
 */
export function requireAccessAuth(req: Request, res: Response, next: NextFunction): void {
  const status = isRequestAuthenticated(req);
  if (!status.lockEnabled || status.authenticated) {
    next();
    return;
  }

  res.status(401).json({
    success: false,
    error: 'Authentication required. Please unlock with the access password.',
    code: 'AUTH_REQUIRED',
  });
}
