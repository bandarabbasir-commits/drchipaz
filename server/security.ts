import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AdminRole, AdminUserSummary } from '../src/shared/types';

export const RBAC_PERMISSIONS: Record<AdminRole, string[]> = {
  super_admin: [
    'dashboard:read',
    'schedules:read',
    'schedules:write',
    'schedules:approve',
    'schedules:publish',
    'appointments:read',
    'appointments:write',
    'consultations:read',
    'consultations:reply',
    'patients:read',
    'bale:read',
    'bale:manage',
    'settings:read',
    'settings:write',
    'audit:read',
  ],
  doctor: [
    'dashboard:read',
    'schedules:read',
    'schedules:write',
    'schedules:approve',
    'schedules:publish',
    'appointments:read',
    'appointments:write',
    'consultations:read',
    'consultations:reply',
    'patients:read',
    'bale:read',
    'settings:read',
    'settings:write',
    'audit:read',
  ],
  secretary: [
    'dashboard:read',
    'schedules:read',
    'schedules:write',
    'appointments:read',
    'appointments:write',
    'consultations:read',
    'consultations:reply',
    'patients:read',
    'bale:read',
  ],
};

export function hasPermission(role: AdminRole, permission: string): boolean {
  return RBAC_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function generateSecureToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateLinkCode(): string {
  // 8-char high-entropy uppercase alphanumeric one-time code
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const raw = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += alphabet[raw[i] % alphabet.length];
  }
  return out;
}

export function generateTrackingCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `NV-${num}`;
}

export function generateConsultationCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `CS-${num}`;
}

export interface ActiveSession {
  token: string;
  user: AdminUserSummary;
  expiresAt: number;
}

const sessionStore = new Map<string, ActiveSession>();
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

export function createAdminSession(user: Omit<AdminUserSummary, 'permissions'>): ActiveSession {
  const token = generateSecureToken(32);
  const session: ActiveSession = {
    token,
    user: {
      ...user,
      permissions: RBAC_PERMISSIONS[user.role],
    },
    expiresAt: Date.now() + SESSION_TTL_MS,
  };
  sessionStore.set(token, session);
  return session;
}

export function getAdminSession(token: string | undefined): ActiveSession | null {
  if (!token) return null;
  const session = sessionStore.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessionStore.delete(token);
    return null;
  }
  return session;
}

export function revokeAdminSession(token: string): void {
  sessionStore.delete(token);
}

/**
 * Checks whether first-run admin setup/claim is required:
 * True only when no ADMIN_PASSCODE env var is configured AND the super_admin row has no saved hash yet.
 */
export function getAdminBootstrapStatus(db: DatabaseSync): {
  needsSetup: boolean;
  envConfigured: boolean;
} {
  const envAdmin = process.env.ADMIN_PASSCODE?.trim();
  if (envAdmin) {
    return { needsSetup: false, envConfigured: true };
  }
  const row = db
    .prepare("SELECT password_hash FROM admin_users WHERE role = 'super_admin' LIMIT 1")
    .get() as { password_hash: string | null } | undefined;
  return {
    needsSetup: !row?.password_hash,
    envConfigured: false,
  };
}

export function getEnvPasscodeForRole(role: AdminRole): string | null {
  if (role === 'super_admin') return process.env.ADMIN_PASSCODE?.trim() || null;
  if (role === 'doctor') return process.env.DOCTOR_PASSCODE?.trim() || null;
  if (role === 'secretary') return process.env.SECRETARY_PASSCODE?.trim() || null;
  return null;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Sliding-window in-memory rate limiter for brute-force & booking spam protection.
 */
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(key) ?? [];
  const valid = existing.filter((ts) => now - ts < windowMs);
  if (valid.length >= maxRequests) {
    rateBuckets.set(key, valid);
    return false;
  }
  valid.push(now);
  rateBuckets.set(key, valid);
  return true;
}

/**
 * Bale Mini App initData verification:
 * - When BALE_BOT_TOKEN is configured in process.env, verifies HMAC-SHA256 signature on sorted query params
 *   per WebAppData protocol and enforces auth_date freshness (<= 24h).
 * - When BALE_BOT_TOKEN is NOT configured, rejects forged live payloads and only permits explicit sandbox preview
 *   payloads clearly labeled mode='sandbox' so we never falsely claim live Bale auth verification.
 */
export interface VerifiedBaleMiniAppUser {
  baleUserId: string;
  baleChatId: string;
  firstName: string;
  lastName: string;
  username: string;
  mode: 'live_verified' | 'sandbox';
}

export function verifyBaleMiniAppInitData(initData: string): VerifiedBaleMiniAppUser | null {
  const botToken = process.env.BALE_BOT_TOKEN?.trim();

  if (botToken) {
    try {
      const params = new URLSearchParams(initData);
      const receivedHash = params.get('hash');
      const authDateStr = params.get('auth_date');
      const userJson = params.get('user');
      if (!receivedHash || !authDateStr || !userJson) return null;

      const authDate = Number(authDateStr);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(authDate) || Math.abs(nowSec - authDate) > 86400) {
        return null;
      }

      const pairs: string[] = [];
      for (const [k, v] of params.entries()) {
        if (k !== 'hash') {
          pairs.push(`${k}=${v}`);
        }
      }
      pairs.sort();
      const dataCheckString = pairs.join('\n');

      const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
      const computedHash = crypto
        .createHmac('sha256', secretKey)
        .update(dataCheckString)
        .digest('hex');

      if (!timingSafeStringEqual(computedHash, receivedHash)) {
        return null;
      }

      const parsed = JSON.parse(userJson) as {
        id?: string | number;
        first_name?: string;
        last_name?: string;
        username?: string;
      };
      if (!parsed.id) return null;

      return {
        baleUserId: String(parsed.id),
        baleChatId: String(parsed.id),
        firstName: String(parsed.first_name ?? ''),
        lastName: String(parsed.last_name ?? ''),
        username: String(parsed.username ?? ''),
        mode: 'live_verified',
      };
    } catch {
      return null;
    }
  }

  // Sandbox mode (no live BALE_BOT_TOKEN set): parse explicit sandbox initData cleanly
  try {
    const params = new URLSearchParams(initData);
    if (params.get('sandbox') !== '1') {
      return null;
    }
    const uid = params.get('user_id') || 'bale_sandbox_user';
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(uid)) return null;
    return {
      baleUserId: uid,
      baleChatId: `chat_${uid}`,
      firstName: params.get('first_name') || 'کاربر',
      lastName: params.get('last_name') || 'بله (آزمایشی)',
      username: params.get('username') || 'bale_preview',
      mode: 'sandbox',
    };
  } catch {
    return null;
  }
}

export function maskMobile(mobile: string): string {
  if (mobile.length < 7) return mobile;
  return `${mobile.slice(0, 4)}***${mobile.slice(-4)}`;
}

export function maskIdentifier(val: string | null): string | null {
  if (!val) return null;
  if (val.length <= 6) return '***';
  return `${val.slice(0, 3)}***${val.slice(-3)}`;
}

export function sanitizeText(raw: unknown, maxLength = 300): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[<>]/g, '').trim().slice(0, maxLength);
}
