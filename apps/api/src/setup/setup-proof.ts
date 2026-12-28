import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { BaseConfig } from '../config/config.js';

const COOKIE = 'slopslap_setup';
const MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Proves that the browser entered the setup code within the last hour. The proof depends on the code, so a new code
 * ends every earlier one.
 */
export class SetupProof {
  constructor(private readonly config: BaseConfig) {}

  /** Give the browser a proof if the code is right. */
  enter(code: string, response: Response): boolean {
    const { setup, apiUrl } = this.config;
    if (!setup || !isEqual(this.sign(`code:${code}`), this.sign(`code:${setup.code}`))) return false;
    const expiry = String(Date.now() + MAX_AGE_MS);
    response.cookie(COOKIE, `${expiry}.${this.sign(`proof:${setup.code}:${expiry}`)}`, {
      httpOnly: true,
      // GitHub sends the browser back with a link, which "strict" would exclude.
      sameSite: 'lax',
      secure: apiUrl.startsWith('https:'),
      path: '/setup',
      maxAge: MAX_AGE_MS,
    });
    return true;
  }

  isValid(request: Request): boolean {
    const proof = readProof(request);
    if (!this.config.setup || !proof) return false;
    const [expiry = '', signature = ''] = proof.split('.');
    return isEqual(signature, this.sign(`proof:${this.config.setup.code}:${expiry}`)) && Number(expiry) > Date.now();
  }

  /** A value for GitHub to send back. Only the browser with the same proof can use the answer. */
  createState(request: Request): string {
    return this.sign(`state:${readProof(request)}`);
  }

  isStateValid(request: Request, state: string): boolean {
    return this.isValid(request) && isEqual(state, this.createState(request));
  }

  private sign(text: string): string {
    return createHmac('sha256', this.config.setup!.installationKey).update(`setup:${text}`).digest('base64url');
  }
}

function readProof({ headers }: Request): string | undefined {
  const cookies = (headers.cookie ?? '').split(';').map((one) => one.trim());
  return cookies.find((one) => one.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
}

function isEqual(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
