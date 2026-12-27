// Loaded into the API and the worker with "node --import". It sends their requests for GitHub, and for OpenRouter if
// the model is simulated, to the measuring process. Everything else in them runs unchanged.
const { SIMULATION_URL, SIMULATED_HOSTS = '' } = process.env;
const hosts = SIMULATED_HOSTS.split(',');
const real = globalThis.fetch;

globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!hosts.includes(url.hostname)) return real(input, init);
  const target = `${SIMULATION_URL}/${url.hostname}${url.pathname}${url.search}`;
  return real(input instanceof Request ? new Request(target, input) : target, init);
};
