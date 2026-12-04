// llm_client.mjs — HTTP client for llama-server (llama.cpp).
// Two modes: 'chat' (/v1/chat/completions, instruct models) and
// 'raw' (/completion, fine-tuned base models like smollm2-135m-chess).
// Stdlib fetch only (Node 22). Used by run_suite.mjs and run_arena.mjs.

const HEALTH_TIMEOUT_MS = 5000;

export async function askModel(cfg, { userPrompt, systemPrompt = null, maxTokens = null, timeoutMs = 120000, grammar = null }) {
  const max_tokens = maxTokens ?? cfg.max_tokens ?? 64;
  const started = Date.now();
  const body = {
    temperature: cfg.temp ?? 0.0,
    // Research-aligned sampling (see README "Temperature"): greedy/low-temp wins
    // evals; top_p 1.0 = no nucleus truncation; top_k 40 only matters at temp>0.
    top_p: cfg.top_p ?? 1.0,
    top_k: cfg.top_k ?? 40,
    max_tokens,
    cache_prompt: false,
  };
  // Grammar masking (condition: --grammar): llama-server accepts a top-level
  // GBNF "grammar" on /completion, and both "grammar" and response_format
  // json_schema on /v1/chat/completions. We send BOTH on chat so any server
  // build picks up at least one.
  if (grammar) {
    body.grammar = grammar;
  }
  let url;
  if (cfg.mode === 'raw') {
    url = `http://127.0.0.1:${cfg.port}/completion`;
    body.prompt = userPrompt;
    body.n_predict = max_tokens; // /completion wants n_predict
    delete body.max_tokens;
  } else {
    url = `http://127.0.0.1:${cfg.port}/v1/chat/completions`;
    body.messages = [];
    if (systemPrompt) body.messages.push({ role: 'system', content: systemPrompt });
    body.messages.push({ role: 'user', content: userPrompt });
    if (cfg.chat_template_kwargs) body.chat_template_kwargs = cfg.chat_template_kwargs;
  }
  const res = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, timeoutMs);
  if (!res.ok) {
    const errText = (await res.text()).slice(0, 200);
    // chat template missing/garbled on an untested model → fall back to raw
    // /completion with the same content once, and remember it on the config.
    if (cfg.mode === 'chat' && !cfg._raw_fallback) {
      cfg._raw_fallback = true;
      const retry = await askModel({ ...cfg, mode: 'raw' }, { userPrompt: systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt, maxTokens, timeoutMs, grammar });
      retry.fallback_raw = true;
      return retry;
    }
    throw new Error(`llama-server ${res.status}: ${errText}`);
  }
  const data = await res.json();
  // /completion returns a FLAT object {content, tokens_predicted, ...};
  // /v1/chat/completions returns OpenAI {choices:[{message:{content}}]}.
  const choice = data.choices?.[0] ?? {};
  const text = (choice.message?.content ?? choice.content ?? (typeof data.content === 'string' ? data.content : '') ?? '').trim();
  const reasoning = choice.message?.reasoning_content ?? '';
  return {
    text,
    reasoning,
    finish_reason: choice.finish_reason ?? (data.stopped_eos || data.stopped_word ? 'stop' : data.stopped_limit ? 'length' : 'stop'),
    tokens: data.usage?.completion_tokens ?? data.tokens_predicted ?? null,
    prompt_tokens: data.usage?.prompt_tokens ?? data.tokens_evaluated ?? null,
    elapsed_s: (Date.now() - started) / 1000,
    tps: (data.usage?.completion_tokens ?? data.tokens_predicted ?? 0) > 0
      ? (data.usage?.completion_tokens ?? data.tokens_predicted) / ((Date.now() - started) / 1000)
      : null,
  };
}

function fetchWithTimeout(url, opts, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  return fetch(url, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(timer));
}

export async function waitHealthy(port, { logPath = null, maxWaitS = 120 } = {}) {
  const deadline = Date.now() + maxWaitS * 1000;
  while (Date.now() < deadline) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), HEALTH_TIMEOUT_MS);
      const r = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) {
        // Post-load verification per jetson-llm-launch: a 200 /v1/models does
        // NOT prove KV/compute buffers landed — scan the log for alloc failures.
        if (logPath) {
          const { readFile } = await import('node:fs/promises');
          const log = await readFile(logPath, 'utf8').catch(() => '');
          const allocFails = (log.match(/failed to allocate/g) || []).length;
          if (allocFails > 0) return { ok: false, reason: `${allocFails} alloc failures in log` };
        }
        return { ok: true };
      }
    } catch { /* not up yet */ }
    await sleep(1000);
  }
  return { ok: false, reason: 'health timeout' };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
