/**
 * One entry point for text generation. Tries Groq first (fast, open model);
 * if Groq is missing, rate-limited or failing, falls back to Google Gemini.
 * Both keys stay server-side.
 */

export interface LlmRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  json?: boolean;
  timeoutMs?: number;
}

export interface LlmResult {
  text: string;
  provider: 'groq' | 'gemini';
  model: string;
}

const GROQ_MODEL = 'openai/gpt-oss-120b';

/**
 * Gemini models tried in order. Any one can be "experiencing high demand"
 * (503) at a given moment, so the backup moves to the next one instead of
 * failing. 2.5 models are closed to new API keys. Override with GEMINI_MODELS
 * (comma separated) without a code change.
 */
const GEMINI_MODELS = (process.env.GEMINI_MODELS || 'gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

/** Statuses worth trying the next model for: missing model, rate limit, overload. */
const RETRYABLE = new Set([404, 408, 429, 500, 502, 503, 504]);

class GeminiError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
  }
}

async function viaGroq(req: LlmRequest, key: string): Promise<LlmResult> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(req.timeoutMs ?? 45000),
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature: req.temperature ?? 0.3,
      max_tokens: req.maxTokens,
      ...(req.json ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}`);
  const data = await res.json();
  const text = String(data.choices?.[0]?.message?.content || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim();
  if (!text) throw new Error('Groq returned no text');
  return { text, provider: 'groq', model: GROQ_MODEL };
}

async function viaGeminiModel(req: LlmRequest, key: string, model: string, timeoutMs: number): Promise<LlmResult> {
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig: {
          temperature: req.temperature ?? 0.3,
          maxOutputTokens: req.maxTokens,
          ...(req.json ? { responseMimeType: 'application/json' } : {}),
          // 3.5 Flash otherwise spends the output budget on hidden reasoning
          // and returns a cut-off answer. Lite models do not reason.
          ...(model === 'gemini-3.5-flash' ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    });
  } catch (e) {
    throw new GeminiError(`Gemini ${model} ${(e as Error).name}`, true);
  }
  if (!res.ok) throw new GeminiError(`Gemini ${model} ${res.status}`, RETRYABLE.has(res.status));
  const data = await res.json();
  const text = String(data.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || '').join('') || '').trim();
  if (!text) throw new GeminiError(`Gemini ${model} returned no text`, true);
  return { text, provider: 'gemini', model };
}

/** Tries each Gemini model in turn until one answers, within one overall time budget. */
async function viaGemini(req: LlmRequest, key: string): Promise<LlmResult> {
  const deadline = Date.now() + (req.timeoutMs ?? 50000);
  let last: unknown = new Error('No Gemini model is configured');
  for (const model of GEMINI_MODELS) {
    const left = deadline - Date.now();
    if (left < 3000) break;
    try {
      return await viaGeminiModel(req, key, model, Math.min(left, 25000));
    } catch (e) {
      last = e;
      if (e instanceof GeminiError && !e.retryable) break; // a bad request will fail on every model
    }
  }
  throw last;
}

export function llmConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY);
}

export async function generate(req: LlmRequest): Promise<LlmResult> {
  const groq = process.env.GROQ_API_KEY;
  const gemini = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  let lastError: unknown = new Error('No AI provider is configured');
  if (groq) {
    try {
      return await viaGroq(req, groq);
    } catch (e) {
      lastError = e;
    }
  }
  if (gemini) {
    try {
      return await viaGemini(req, gemini);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}
