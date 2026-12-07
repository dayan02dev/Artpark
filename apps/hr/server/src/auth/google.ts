/**
 * Google ID-token verification for "Sign in with Google". The frontend runs Google Identity Services,
 * the user picks an account, and Google hands the browser a signed ID token (a JWT, RS256, signed by
 * Google's rotating keys). We POST that token here and verify it server-side with the official
 * `google-auth-library`: it fetches + caches Google's public keys and checks the signature, issuer,
 * audience (our client id) and expiry. NEVER trust an ID token without this server-side check.
 *
 * Fallback-safe: when no GOOGLE_CLIENT_ID is configured (`config.GOOGLE.enabled` false), the caller
 * short-circuits to a 503 and OTP/password login is unaffected.
 */
import { OAuth2Client } from 'google-auth-library';
import { config } from '../config.js';
import { logError } from '../logger.js';

/** The verified identity we extract from a Google ID token. Email is verified by Google + by us. */
export interface GoogleIdentity {
  email: string;
  emailVerified: boolean;
  name: string | undefined;
}

let client: OAuth2Client | null = null;
function getClient(): OAuth2Client {
  // The client id doubles as the expected `aud`; a token minted for another app is rejected.
  if (!client) client = new OAuth2Client(config.GOOGLE.clientId);
  return client;
}

/**
 * Verify a Google ID token and return the identity, or `null` when the token is missing/invalid/
 * expired/for-another-audience, or Google's email is unverified. Never throws (errors are logged and
 * mapped to null → the caller returns a generic 401).
 */
export async function verifyGoogleIdToken(idToken: string): Promise<GoogleIdentity | null> {
  if (!config.GOOGLE.enabled || !config.GOOGLE.clientId) return null;
  try {
    const ticket = await getClient().verifyIdToken({
      idToken,
      audience: config.GOOGLE.clientId,
    });
    const payload = ticket.getPayload();
    if (!payload?.email) return null;
    // Reject an unverified Google email outright — persona (candidate vs staff) is keyed on the
    // email, so an unverified one must never authenticate anybody.
    if (payload.email_verified !== true) return null;
    return {
      email: payload.email,
      emailVerified: true,
      name: payload.name,
    };
  } catch (err) {
    logError('Google ID token verification failed', err);
    return null;
  }
}
