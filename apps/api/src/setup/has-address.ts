import { Resolver } from 'node:dns/promises';

/** Whether the domain points anywhere. It asks the name servers, because a machine can have names of its own. */
export async function hasAddress(domain: string): Promise<boolean> {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  const answers = await Promise.allSettled([resolver.resolve4(domain), resolver.resolve6(domain)]);
  return answers.some((answer) => answer.status === 'fulfilled' && answer.value.length > 0);
}
