const LIST_URL = 'https://openrouter.ai/api/v1/endpoints/zdr';
const LIST_REUSE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 30 * 1000;

interface Endpoint {
  model_id: string;
  /** For people, such as "Z.ai: GLM 5.4". */
  model_name?: string;
  supported_parameters?: string[];
  /** Names one provider's version of the model, such as "google-vertex/global". */
  tag: string;
  /** The provider may keep requests to investigate abuse. */
  safety_retention?: boolean;
}

/**
 * Finds the endpoints that never keep a request (NFR-SEC-006). The "zdr" option of a request is not enough:
 * unless the account says otherwise, it also allows endpoints with "safety retention".
 */
export class PrivateEndpoints {
  private loaded?: { endpoints: Endpoint[]; loadedAt: number };

  /** Return the tags to allow for a model. None means that no code may be sent. */
  async find(model: string, signal: AbortSignal): Promise<string[]> {
    const endpoints = (await this.load(signal)).filter(({ model_id }) => model_id === model);
    const isPrivate = ({ safety_retention }: Endpoint) => safety_retention === false;
    const others = endpoints.filter((endpoint) => !isPrivate(endpoint));
    return endpoints
      .filter(isPrivate)
      .map(({ tag }) => tag)
      // OpenRouter also matches longer tags: "google-vertex" would allow "google-vertex/global".
      .filter((tag) => !others.some((other) => `${other.tag}/`.startsWith(`${tag}/`)));
  }

  /** Whether all these endpoints of a model accept a parameter. */
  async supports(model: string, parameter: string, tags: string[], signal: AbortSignal): Promise<boolean> {
    const endpoints = (await this.load(signal)).filter(({ model_id, tag }) => model_id === model && tags.includes(tag));
    return endpoints.length > 0 && endpoints.every(({ supported_parameters }) => supported_parameters?.includes(parameter));
  }

  /** List the models that a review can use: at least one endpoint is private and can answer in a fixed form. */
  async list(signal: AbortSignal): Promise<{ id: string; name: string }[]> {
    const endpoints = await this.load(signal);
    const models = new Map<string, string>();
    for (const { model_id, model_name, tag, supported_parameters } of endpoints) {
      if (models.has(model_id) || !supported_parameters?.includes('structured_outputs')) continue;
      if ((await this.find(model_id, signal)).includes(tag)) models.set(model_id, model_name ?? model_id);
    }
    return [...models].map(([id, name]) => ({ id, name }));
  }

  private async load(signal: AbortSignal): Promise<Endpoint[]> {
    if (this.loaded && performance.now() - this.loaded.loadedAt < LIST_REUSE_MS) return this.loaded.endpoints;
    // The SDK leaves out "safety_retention", so read the list directly. It is public and needs no key.
    const response = await fetch(LIST_URL, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!response.ok) throw new Error(`The endpoint list returned HTTP ${response.status}.`);
    const { data } = (await response.json()) as { data: Endpoint[] };
    this.loaded = { endpoints: data, loadedAt: performance.now() };
    return data;
  }
}
