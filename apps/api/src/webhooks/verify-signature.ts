import { createHmac, timingSafeEqual } from 'node:crypto';

/** Calculate the signature that GitHub would send for this body, such as "sha256=5f8a…". */
function calculateSignature(body: Buffer, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

// Always compares every byte. An ordinary comparison stops at the first difference, so its
// duration could help an attacker guess a valid signature piece by piece.
function isSame(received: string | undefined, expected: string): boolean {
  const a = Buffer.from(received ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Report whether GitHub signed this exact body with our webhook secret (NFR-SEC-005).
 *
 * @param body The bytes GitHub sent, before any parsing.
 * @param signature The X-Hub-Signature-256 header, such as "sha256=5f8a…", if there was one.
 */
export function isSignedByGitHub(
  body: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (isSame(signature, calculateSignature(body, secret))) {
    return true;
  }
  return false;
}
