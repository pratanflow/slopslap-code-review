import { headers } from 'next/headers';

/**
 * Read it only while a page renders on the server, so one Docker image works in every environment. If the operator chose
 * a domain, the browser there reaches the API at the same domain (deploy/linux/Caddyfile).
 */
export async function readApiUrl(): Promise<string> {
  const { API_URL = 'http://localhost:3000', DOMAIN } = process.env;
  return DOMAIN && (await headers()).get('host') === DOMAIN ? `https://${DOMAIN}/backend` : API_URL;
}
