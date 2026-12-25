import { assertNoSecrets } from "../security/guardrails.js";
import type { AgentRole, ProviderName, RoleModelSpec } from "../types.js";

export interface LlmRequest {
  role: AgentRole;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface LlmResponse {
  provider: ProviderName;
  model: string;
  content: string;
  inputTokens: number;
  outputTokens: number;
}

export interface LlmProviderAdapter {
  readonly name: ProviderName;
  complete(request: LlmRequest, spec: RoleModelSpec): Promise<LlmResponse>;
}

export type MockHandler = (request: LlmRequest) => string | { content: string; inputTokens?: number; outputTokens?: number };

export class MockProviderAdapter implements LlmProviderAdapter {
  public readonly name: ProviderName = "mock";
  private readonly handler?: MockHandler;

  constructor(handler?: MockHandler) {
    this.handler = handler;
  }

  public async complete(request: LlmRequest, _spec: RoleModelSpec): Promise<LlmResponse> {
    assertNoSecrets(request.systemPrompt, "mock.systemPrompt");
    assertNoSecrets(request.userPrompt, "mock.userPrompt");

    const approxIn = Math.max(1, Math.ceil((request.systemPrompt.length + request.userPrompt.length) / 4));
    if (this.handler) {
      const out = this.handler(request);
      if (typeof out === "string") {
        return {
          provider: "mock",
          model: request.model,
          content: out,
          inputTokens: approxIn,
          outputTokens: Math.max(1, Math.ceil(out.length / 4))
        };
      }
      return {
        provider: "mock",
        model: request.model,
        content: out.content,
        inputTokens: out.inputTokens ?? approxIn,
        outputTokens: out.outputTokens ?? Math.max(1, Math.ceil(out.content.length / 4))
      };
    }

    const deterministic = JSON.stringify({
      mockRole: request.role,
      acknowledged: true,
      promptLength: request.userPrompt.length
    });
    return {
      provider: "mock",
      model: request.model,
      content: deterministic,
      inputTokens: approxIn,
      outputTokens: Math.ceil(deterministic.length / 4)
    };
  }
}

export interface HttpProviderDeps {
  fetchFn?: typeof globalThis.fetch;
  env?: Record<string, string | undefined>;
}

function resolveApiKey(
  provider: ProviderName,
  spec: RoleModelSpec,
  defaultEnvName: string,
  env: Record<string, string | undefined>
): string {
  const envVar = spec.apiKeyEnv ?? defaultEnvName;
  const val = env[envVar];
  if (!val || val.trim().length === 0) {
    throw new Error(`Missing API key for provider '${provider}': environment variable ${envVar} is not set`);
  }
  return val.trim();
}

export class OpenAiProviderAdapter implements LlmProviderAdapter {
  public readonly name: ProviderName = "openai";
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly env: Record<string, string | undefined>;

  constructor(deps: HttpProviderDeps = {}) {
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.env = deps.env ?? process.env;
  }

  public async complete(request: LlmRequest, spec: RoleModelSpec): Promise<LlmResponse> {
    assertNoSecrets(request.systemPrompt, "openai.systemPrompt");
    assertNoSecrets(request.userPrompt, "openai.userPrompt");
    const apiKey = resolveApiKey("openai", spec, "OPENAI_API_KEY", this.env);
    const baseUrl = (spec.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");

    const res = await this.fetchFn(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: request.model,
        temperature: request.temperature ?? 0,
        ...(request.maxOutputTokens ? { max_tokens: request.maxOutputTokens } : {}),
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt }
        ]
      })
    });

    if (!res.ok) {
      throw new Error(`OpenAI API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new Error("OpenAI response missing choices[0].message.content");
    }
    return {
      provider: "openai",
      model: request.model,
      content,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0
    };
  }
}

export class AnthropicProviderAdapter implements LlmProviderAdapter {
  public readonly name: ProviderName = "anthropic";
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly env: Record<string, string | undefined>;

  constructor(deps: HttpProviderDeps = {}) {
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.env = deps.env ?? process.env;
  }

  public async complete(request: LlmRequest, spec: RoleModelSpec): Promise<LlmResponse> {
    assertNoSecrets(request.systemPrompt, "anthropic.systemPrompt");
    assertNoSecrets(request.userPrompt, "anthropic.userPrompt");
    const apiKey = resolveApiKey("anthropic", spec, "ANTHROPIC_API_KEY", this.env);
    const baseUrl = (spec.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "");

    const res = await this.fetchFn(`${baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: request.maxOutputTokens ?? 4096,
        temperature: request.temperature ?? 0,
        system: request.systemPrompt,
        messages: [{ role: "user", content: request.userPrompt }]
      })
    });

    if (!res.ok) {
      throw new Error(`Anthropic API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      content?: { type?: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = data.content?.find((c) => c.type === "text")?.text;
    if (typeof text !== "string") {
      throw new Error("Anthropic response missing text content block");
    }
    return {
      provider: "anthropic",
      model: request.model,
      content: text,
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0
    };
  }
}

export class GeminiProviderAdapter implements LlmProviderAdapter {
  public readonly name: ProviderName = "gemini";
  private readonly fetchFn: typeof globalThis.fetch;
  private readonly env: Record<string, string | undefined>;

  constructor(deps: HttpProviderDeps = {}) {
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
    this.env = deps.env ?? process.env;
  }

  public async complete(request: LlmRequest, spec: RoleModelSpec): Promise<LlmResponse> {
    assertNoSecrets(request.systemPrompt, "gemini.systemPrompt");
    assertNoSecrets(request.userPrompt, "gemini.userPrompt");
    const apiKey = resolveApiKey("gemini", spec, "GEMINI_API_KEY", this.env);
    const baseUrl = (
      spec.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");

    const res = await this.fetchFn(`${baseUrl}/models/${encodeURIComponent(request.model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: request.userPrompt }] }],
        generationConfig: {
          temperature: request.temperature ?? 0,
          ...(request.maxOutputTokens ? { maxOutputTokens: request.maxOutputTokens } : {})
        }
      })
    });

    if (!res.ok) {
      throw new Error(`Gemini API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== "string") {
      throw new Error("Gemini response missing candidates[0].content.parts[0].text");
    }
    return {
      provider: "gemini",
      model: request.model,
      content: text,
      inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0
    };
  }
}

export class OllamaProviderAdapter implements LlmProviderAdapter {
  public readonly name: ProviderName = "ollama";
  private readonly fetchFn: typeof globalThis.fetch;

  constructor(deps: Pick<HttpProviderDeps, "fetchFn"> = {}) {
    this.fetchFn = deps.fetchFn ?? globalThis.fetch;
  }

  public async complete(request: LlmRequest, spec: RoleModelSpec): Promise<LlmResponse> {
    assertNoSecrets(request.systemPrompt, "ollama.systemPrompt");
    assertNoSecrets(request.userPrompt, "ollama.userPrompt");
    const baseUrl = (spec.baseUrl ?? "http://127.0.0.1:11434").replace(/\/+$/, "");

    const res = await this.fetchFn(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: request.model,
        stream: false,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt }
        ]
      })
    });

    if (!res.ok) {
      throw new Error(`Ollama API HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const content = data.message?.content;
    if (typeof content !== "string") {
      throw new Error("Ollama response missing message.content");
    }
    return {
      provider: "ollama",
      model: request.model,
      content,
      inputTokens: data.prompt_eval_count ?? 0,
      outputTokens: data.eval_count ?? 0
    };
  }
}

export function createDefaultAdapterRegistry(
  deps: HttpProviderDeps & { mockHandler?: MockHandler } = {}
): Record<ProviderName, LlmProviderAdapter> {
  return {
    mock: new MockProviderAdapter(deps.mockHandler),
    openai: new OpenAiProviderAdapter(deps),
    anthropic: new AnthropicProviderAdapter(deps),
    gemini: new GeminiProviderAdapter(deps),
    ollama: new OllamaProviderAdapter(deps)
  };
}
