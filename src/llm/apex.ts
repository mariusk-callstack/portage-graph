// The language model behind the offline vote step (`portage-graph votes`): Apex, Callstack's model, over its
// OpenAI-compatible chat-completions endpoint. A build never calls it: answers are cached (llm/role-votes.ts) and the
// build only reads the cache, so a graph stays a function of the code and the cache file.
//
// Settings (environment, all optional):
//   PORTAGE_LLM_BASE_URL          https://api.callstack.ai/v1
//   PORTAGE_LLM_MODEL             apex
//   PORTAGE_LLM_API_KEY           else, on macOS, the keychain item `portage-apex` (security find-generic-password -s portage-apex -w)
//   PORTAGE_LLM_REASONING_EFFORT  none (thinking off; Apex rejects "minimal"; measured: 0 reasoning tokens)
//   PORTAGE_LLM_TIMEOUT_MS        120000
// Request conventions follow the earlier Apex experiments (portage-temp, experiments/discovery/adapters/llm): no SDK,
// temperature 0, a fixed seed, response_format json_object, redirects never followed (the bearer token goes only to
// the configured host), retries on transport errors and HTTP 408/425/429/5xx, 401/403/404 fatal, and the key scrubbed
// from every message that leaves this module.
import { execFileSync } from "node:child_process";

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** "none" turns thinking off. */
  reasoningEffort?: string;
  temperature: number;
  seed: number;
  maxTokens: number;
  timeoutMs: number;
  maxRetries: number;
}

export interface ChatMessage { role: "system" | "user" | "assistant"; content: string }
export interface ChatReply { content: string; finishReason?: string; promptTokens?: number; completionTokens?: number; reasoningTokens?: number; model?: string }
export interface Usage { requests: number; retries: number; inputTokens: number; outputTokens: number; reasoningTokens: number; models: string[] }

/** The model settings that change an answer; recorded with every cached answer (never the key). */
export const answerSettings = (c: LlmConfig) => ({ model: c.model, reasoningEffort: c.reasoningEffort ?? "default", temperature: c.temperature });

/** The key from the environment, else the macOS keychain item `portage-apex`; undefined when neither has one. */
export function apexKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.PORTAGE_LLM_API_KEY) return env.PORTAGE_LLM_API_KEY;
  if (process.platform !== "darwin") return undefined;
  try {
    const k = execFileSync("security", ["find-generic-password", "-s", "portage-apex", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return k || undefined;
  } catch { return undefined; }
}

export function llmConfig(env: NodeJS.ProcessEnv = process.env, key: () => string | undefined = () => apexKey(env)): LlmConfig {
  const apiKey = key();
  return {
    baseUrl: (env.PORTAGE_LLM_BASE_URL ?? "https://api.callstack.ai/v1").replace(/\/+$/, ""),
    model: env.PORTAGE_LLM_MODEL ?? "apex",
    ...(apiKey ? { apiKey } : {}),
    reasoningEffort: env.PORTAGE_LLM_REASONING_EFFORT ?? "none",
    temperature: 0,
    seed: 7,
    maxTokens: 4096,
    timeoutMs: Number(env.PORTAGE_LLM_TIMEOUT_MS ?? 120_000),
    maxRetries: 4,
  };
}

/** Remove the key from any text that may be printed or stored. */
export const scrub = (text: string, c: Pick<LlmConfig, "apiKey">) => (c.apiKey ? text.split(c.apiKey).join("[key]") : text);

/** A failure no retry can fix (credentials, an unknown model or route): the run stops. */
export class LlmFatalError extends Error {}
/** One reply was unusable; other requests may still work. */
export class LlmRequestError extends Error { constructor(message: string, readonly status?: number) { super(message); } }

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

export class LlmClient {
  readonly usage: Usage = { requests: 0, retries: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, models: [] };
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(readonly cfg: LlmConfig, deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}) {
    if (!cfg.apiKey) throw new LlmFatalError("no Apex key: set PORTAGE_LLM_API_KEY or add the macOS keychain item `portage-apex`");
    this.doFetch = deps.fetch ?? fetch;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** One completion; `seed` overrides the configured one (one vote each). */
  async chat(messages: readonly ChatMessage[], seed = this.cfg.seed): Promise<ChatReply> {
    for (let attempt = 0; ; attempt++) {
      try { return await this.once(messages, seed); } catch (e) {
        const status = (e as LlmRequestError).status;
        const retryable = e instanceof LlmRequestError ? status !== undefined && RETRYABLE.has(status) : !(e instanceof LlmFatalError);
        if (!retryable || attempt >= this.cfg.maxRetries) throw e instanceof Error ? new (e.constructor as typeof Error)(scrub(e.message, this.cfg)) : e;
        this.usage.retries++;
        await this.sleep(Math.min(8000, 500 * 2 ** attempt));
      }
    }
  }

  private async once(messages: readonly ChatMessage[], seed: number): Promise<ChatReply> {
    const body: Record<string, unknown> = { model: this.cfg.model, messages, temperature: this.cfg.temperature, seed, max_tokens: this.cfg.maxTokens, stream: false, response_format: { type: "json_object" } };
    if (this.cfg.reasoningEffort) body.reasoning_effort = this.cfg.reasoningEffort;
    this.usage.requests++;
    const res = await this.doFetch(`${this.cfg.baseUrl}/chat/completions`, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(this.cfg.timeoutMs),
      headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${this.cfg.apiKey}` },
      body: JSON.stringify(body),
    });
    if (res.status >= 300 && res.status < 400) throw new LlmFatalError(`the endpoint redirected (HTTP ${res.status}); configure the final URL: the key is never sent to another host`);
    const text = await res.text();
    if (res.status === 401 || res.status === 403 || res.status === 404) throw new LlmFatalError(`HTTP ${res.status} from ${new URL(this.cfg.baseUrl).host}: ${scrub(text, this.cfg).slice(0, 200)}`);
    if (!res.ok) throw new LlmRequestError(`HTTP ${res.status}: ${scrub(text, this.cfg).slice(0, 200)}`, res.status);
    let json: Record<string, unknown>;
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { throw new LlmRequestError(`reply is not JSON: ${scrub(text, this.cfg).slice(0, 120)}`); }
    const choice = (json.choices as Record<string, unknown>[] | undefined)?.[0];
    const msg = choice?.message as Record<string, unknown> | undefined;
    const finishReason = typeof choice?.finish_reason === "string" ? choice.finish_reason : undefined;
    // a reply that spent its budget arrives with content null and finish_reason "length": an empty answer, not an error
    if (typeof msg?.content !== "string" && finishReason !== "length") throw new LlmRequestError(`reply has no message content (finish_reason ${finishReason ?? "none"})`);
    const u = (json.usage ?? {}) as Record<string, unknown>;
    const details = (u.completion_tokens_details ?? {}) as Record<string, unknown>;
    const reply: ChatReply = { content: typeof msg?.content === "string" ? msg.content : "", ...(finishReason ? { finishReason } : {}) };
    if (typeof u.prompt_tokens === "number") { reply.promptTokens = u.prompt_tokens; this.usage.inputTokens += u.prompt_tokens; }
    if (typeof u.completion_tokens === "number") { reply.completionTokens = u.completion_tokens; this.usage.outputTokens += u.completion_tokens; }
    if (typeof details.reasoning_tokens === "number") { reply.reasoningTokens = details.reasoning_tokens; this.usage.reasoningTokens += details.reasoning_tokens; }
    if (typeof json.model === "string") { reply.model = json.model; if (!this.usage.models.includes(json.model)) this.usage.models.push(json.model); }
    return reply;
  }
}
