/**
 * JWT sign/verify/issue. HS256 tokens carry the subject id and persona claim. `issueToken` is used
 * by the auth service (1.A.1) to mint candidate/HR sessions with an expiry; `verifyToken` backs the
 * authenticate middleware. Tokens are stateless (no server-side session store in v1 — refresh
 * re-issues from a still-valid token).
 */
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import type { Persona } from './principal.js';

export interface TokenClaims {
  /** Subject: users.id (staff) or candidates.id (candidate). */
  sub: string;
  persona: Persona;
}

const EXPIRES_IN = '2h';

/** Sign a token for the given subject/persona. */
export function signToken(claims: TokenClaims): string {
  return jwt.sign(claims, config.JWT_SECRET, { expiresIn: EXPIRES_IN });
}

/** An issued token plus its expiry (ISO-8601), for the contract's `AuthSession`. */
export interface IssuedToken {
  token: string;
  expiresAt: string;
}

/** Sign a token and return it with its expiry timestamp derived from the JWT `exp` claim. */
export function issueToken(claims: TokenClaims): IssuedToken {
  const token = signToken(claims);
  const decoded = jwt.decode(token);
  const exp = typeof decoded === 'object' && decoded !== null ? decoded.exp : undefined;
  const expiresAt = typeof exp === 'number' ? new Date(exp * 1000).toISOString() : '';
  return { token, expiresAt };
}

/**
 * Verify and decode a token. Returns the claims, or `null` when the token is missing/invalid/
 * expired (the caller maps null → 401). Never throws.
 */
export function verifyToken(token: string): TokenClaims | null {
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET);
    if (
      typeof decoded === 'object' &&
      decoded !== null &&
      typeof decoded.sub === 'string' &&
      typeof (decoded as { persona?: unknown }).persona === 'string'
    ) {
      return { sub: decoded.sub, persona: (decoded as { persona: Persona }).persona };
    }
    return null;
  } catch {
    return null;
  }
}
