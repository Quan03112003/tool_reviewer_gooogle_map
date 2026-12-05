import crypto from 'node:crypto';
import type { User } from '../types.js';

export const DEFAULT_PROTOTYPE_PASSWORD = 'A25@123456';

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(plainPassword, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

interface TokenPayload {
  sub: string; // userId
  email: string;
  jti: string;
  iat: number;
  exp: number;
}

export class AuthService {
  private readonly secret: string;
  private passwordHashes = new Map<string, string>();
  private revokedJtis = new Set<string>();

  constructor(secret?: string) {
    this.secret =
      secret ||
      process.env.AUTH_SECRET ||
      'a25-prototype-local-signing-secret-change-in-prod';
  }

  public initializeDefaultPasswords(users: User[]) {
    for (const u of users) {
      if (!this.passwordHashes.has(u.id)) {
        this.passwordHashes.set(u.id, hashPassword(DEFAULT_PROTOTYPE_PASSWORD));
      }
    }
  }

  public setUserPassword(userId: string, plainPassword: string) {
    if (plainPassword.length < 6) {
      throw new Error('Mật khẩu phải có tối thiểu 6 ký tự');
    }
    this.passwordHashes.set(userId, hashPassword(plainPassword));
  }

  public verifyUserPassword(userId: string, plainPassword: string): boolean {
    const hash = this.passwordHashes.get(userId);
    if (!hash) return false;
    return verifyPassword(plainPassword, hash);
  }

  public exportPasswordHashes(): Record<string, string> {
    return Object.fromEntries(this.passwordHashes.entries());
  }

  public importPasswordHashes(hashes: Record<string, string> | undefined, users: User[]) {
    if (hashes && typeof hashes === 'object') {
      for (const [uid, h] of Object.entries(hashes)) {
        if (typeof h === 'string' && h.startsWith('scrypt$')) {
          this.passwordHashes.set(uid, h);
        }
      }
    }
    this.initializeDefaultPasswords(users);
  }

  public issueToken(user: User, ttlSeconds = 24 * 3600): { token: string; expiresAt: string } {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload: TokenPayload = {
      sub: user.id,
      email: user.email,
      jti: crypto.randomUUID(),
      iat: nowSec,
      exp: nowSec + ttlSeconds,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(encoded)
      .digest('base64url');
    return {
      token: `${encoded}.${sig}`,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
    };
  }

  public verifyToken(token: string): TokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.secret)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    try {
      const payload = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as TokenPayload;
      if (!payload.sub || !payload.jti || !payload.exp) return null;
      if (payload.exp < Math.floor(Date.now() / 1000)) return null;
      if (this.revokedJtis.has(payload.jti)) return null;
      return payload;
    } catch {
      return null;
    }
  }

  public revokeToken(token: string) {
    const payload = this.verifyToken(token);
    if (payload) {
      this.revokedJtis.add(payload.jti);
    }
  }
}
