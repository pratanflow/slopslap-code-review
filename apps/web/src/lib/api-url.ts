/** Read it only while a page renders on the server, so one Docker image works in every environment. */
export function readApiUrl(): string {
  return process.env.API_URL ?? 'http://localhost:3000';
}
