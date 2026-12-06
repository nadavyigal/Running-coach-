import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { logger } from '@/lib/logger';
import {
  GARMIN_RETURN_FLAGS,
  GARMIN_STATE_VERSION,
  isGarminReturnFlag,
  type GarminReturnFlag,
} from '@/lib/garmin/oauth-return';

interface OAuthStatePayload {
  userId: number;
  authUserId?: string | null;
  profileId?: string | null;
  redirectUri: string;
  nonce: string;
  createdAt: number;
  expiresAt: number;
  // PKCE code verifier. The state is AES-256-GCM encrypted, so the verifier
  // never travels in readable form through the browser or Garmin.
  codeVerifier: string;
}

export interface VerifiedOAuthState extends OAuthStatePayload {
  returnFlag: GarminReturnFlag;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const KEY_CONTEXT = 'garmin-oauth-state:v2:';

function getStateKey(): Buffer {
  const baseKey = process.env.ENCRYPTION_KEY;
  if (!baseKey && process.env.NODE_ENV === 'production') {
    throw new Error('ENCRYPTION_KEY must be configured in production');
  }
  const resolvedKey = baseKey || 'dev-encryption-key-change-in-production';
  // Separate key from the token-encryption key derived in token-crypto.ts.
  return createHash('sha256').update(KEY_CONTEXT + resolvedKey).digest();
}

function additionalData(flag: GarminReturnFlag): Buffer {
  return Buffer.from(`${GARMIN_STATE_VERSION}.${flag}`, 'utf8');
}

function encryptStatePayload(payload: OAuthStatePayload, flag: GarminReturnFlag): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getStateKey(), iv);
  cipher.setAAD(additionalData(flag));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    GARMIN_STATE_VERSION,
    flag,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.');
}

function verifyAndParseState(state: string): VerifiedOAuthState | null {
  const parts = state.split('.');
  // Pre-v2 states were signed but readable; they expire after 10 minutes and
  // are no longer accepted.
  if (parts.length !== 5 || parts[0] !== GARMIN_STATE_VERSION) return null;

  const [, flag, ivPart, ciphertextPart, tagPart] = parts;
  if (!flag || !isGarminReturnFlag(flag) || !ivPart || !ciphertextPart || !tagPart) return null;

  let payload: OAuthStatePayload;
  try {
    const iv = Buffer.from(ivPart, 'base64url');
    const tag = Buffer.from(tagPart, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = createDecipheriv('aes-256-gcm', getStateKey(), iv);
    decipher.setAAD(additionalData(flag));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(ciphertextPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
    payload = JSON.parse(plaintext) as OAuthStatePayload;
  } catch (error) {
    // Wrong key, tampered flag or ciphertext, or malformed JSON.
    logger.warn('Rejected Garmin OAuth state', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return null;
  }

  if (typeof payload.expiresAt !== 'number' || Date.now() > payload.expiresAt) {
    return null;
  }

  return { ...payload, returnFlag: flag };
}

function generateCodeVerifier(): string {
  // RFC 7636: 43-128 unreserved chars [A-Z a-z 0-9 - . _ ~]
  return randomBytes(64).toString('base64url').slice(0, 128);
}

async function generateCodeChallenge(codeVerifier: string): Promise<string> {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

function generateSignedState(
  userId: number,
  redirectUri: string,
  codeVerifier: string,
  authUserId?: string | null,
  profileId?: string | null,
  returnFlag: GarminReturnFlag = GARMIN_RETURN_FLAGS.web,
) {
  const createdAt = Date.now();

  return encryptStatePayload(
    {
      userId,
      ...(authUserId ? { authUserId } : {}),
      ...(profileId ? { profileId } : {}),
      redirectUri,
      codeVerifier,
      createdAt,
      expiresAt: createdAt + STATE_TTL_MS,
      nonce: randomBytes(16).toString('hex'),
    },
    returnFlag,
  );
}

export { generateSignedState, verifyAndParseState, generateCodeVerifier, generateCodeChallenge };
