/* AI provider adapters (swappable). AI is OPTIONAL: Core Search never depends on these modules.
 *
 * One neutral message format is used everywhere in DocFinder:
 *   { role: 'system' | 'user' | 'assistant' | 'tool', content: string,
 *     toolCalls?: [{ id, name, args }],          // assistant asking for tools (Agent mode)
 *     toolCallId?: string, name?: string }        // tool result
 * Each adapter converts it to its provider's wire format and back:
 *   health(cfg, signal) -> { ok, models[] }
 *   chat(cfg, messages, signal, { tools }) -> { text, toolCalls[], usage, stop }
 * Tools are neutral JSON-schema definitions: { name, description, parameters }.
 *
 * Providers (DF.AI_PROVIDERS) are presets on top of the adapters; "custom" accepts any
 * OpenAI-compatible endpoint, so a new vendor normally needs no code at all. */
(function () {
  'use strict';
  const adapters = {};
  const trim = (u) => String(u || '').replace(/\/+$/, '');
  /** OpenAI-style base: accepts ".../v1" or a bare host (local llama.cpp configs saved before v1 was required). */
  const v1 = (cfg) => { const b = trim(cfg.baseUrl); return /\/v\d+(beta)?$/.test(b) ? b : b + '/v1'; };
  const safeJson = (s) => { if (s && typeof s === 'object') return s; try { return JSON.parse(s || '{}'); } catch (e) { return {}; } };
  let seq = 0; const callId = () => 'call_' + Date.now().toString(36) + '_' + (++seq);

  async function jfetch(url, opts, signal, label) {
    let res;
    try { res = await fetch(url, Object.assign({ signal }, opts)); } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error(`${label || 'AI provider'} unreachable (network, proxy, CORS, or the host is not in index.html connect-src): ${e.message}`);
    }
    if (!res.ok) {
      let detail = ''; try { const j = await res.json(); detail = (j.error && (j.error.message || j.error)) || j.message || ''; } catch (e) { /* not JSON */ }
      const hint = res.status === 401 || res.status === 403 ? ' — API key missing, wrong or not allowed for this model'
        : res.status === 429 ? ' — rate limit / free-tier quota reached, try again later' : res.status === 404 ? ' — model or endpoint not found' : '';
      throw Object.assign(new Error(`${label || 'AI provider'} HTTP ${res.status}${hint}${detail ? ': ' + String(detail).slice(0, 200) : ''}`), { httpStatus: res.status });
    }
    return res.json();
  }
  const json = (body, headers) => ({ method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(body) });

  // ---------------- Ollama (local) ----------------
  adapters.ollama = {
    id: 'ollama', label: 'Ollama',
    async health(cfg, signal) { const r = await jfetch(trim(cfg.baseUrl) + '/api/tags', {}, signal, 'Ollama'); return { ok: true, models: (r.models || []).map(m => m.name) }; },
    async chat(cfg, messages, signal, opts = {}) {
      const msgs = messages.map(m => m.role === 'tool' ? { role: 'tool', content: m.content, tool_name: m.name }
        : m.toolCalls ? { role: 'assistant', content: m.content || '', tool_calls: m.toolCalls.map(c => ({ function: { name: c.name, arguments: c.args } })) }
          : { role: m.role, content: m.content });
      const body = { model: cfg.chatModel, messages: msgs, stream: false, options: { temperature: cfg.temperature } };
      if (opts.tools && opts.tools.length) body.tools = opts.tools.map(t => ({ type: 'function', function: t }));
      const r = await jfetch(trim(cfg.baseUrl) + '/api/chat', json(body), signal, 'Ollama');
      const m = r.message || {};
      return {
        text: m.content || '', toolCalls: (m.tool_calls || []).map(c => ({ id: callId(), name: c.function.name, args: safeJson(c.function.arguments) })),
        usage: { prompt: r.prompt_eval_count, completion: r.eval_count, ms: r.total_duration ? Math.round(r.total_duration / 1e6) : null }, stop: r.done_reason
      };
    }
  };

  // ---------------- OpenAI-compatible (OpenAI, Groq, OpenRouter, Mistral, llama.cpp, LM Studio, vLLM …) ----------------
  const bearer = (cfg) => cfg.apiKey ? { Authorization: 'Bearer ' + cfg.apiKey } : {};
  const openai = {
    id: 'openai', label: 'OpenAI-compatible',
    async health(cfg, signal) { const r = await jfetch(v1(cfg) + '/models', { headers: bearer(cfg) }, signal, cfg._label); return { ok: true, models: (r.data || []).map(m => m.id) }; },
    async chat(cfg, messages, signal, opts = {}) {
      const msgs = messages.map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.toolCallId, content: m.content }
        : m.toolCalls ? { role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } })) }
          : { role: m.role, content: m.content });
      const body = { model: cfg.chatModel, messages: msgs, temperature: cfg.temperature, max_tokens: cfg.maxTokens || undefined, stream: false };
      if (opts.tools && opts.tools.length) body.tools = opts.tools.map(t => ({ type: 'function', function: t }));
      const r = await jfetch(v1(cfg) + '/chat/completions', json(body, bearer(cfg)), signal, cfg._label);
      const c = (r.choices && r.choices[0]) || {}; const m = c.message || {};
      return { text: m.content || '', toolCalls: (m.tool_calls || []).map(t => ({ id: t.id || callId(), name: t.function.name, args: safeJson(t.function.arguments) })), usage: r.usage || {}, stop: c.finish_reason };
    }
  };
  adapters.openai = openai;
  adapters['openai-compatible'] = Object.assign({}, openai, { id: 'openai-compatible', label: 'llama.cpp / OpenAI-compatible' });

  // ---------------- Anthropic (Claude) — Messages API, raw fetch (no SDK can load from file://) ----------------
  adapters.anthropic = {
    id: 'anthropic', label: 'Anthropic',
    headers(cfg) {
      return {
        'x-api-key': cfg.apiKey || '', 'anthropic-version': '2026-10-21',
        // required by Anthropic for calls made straight from a browser page (the key is visible to that browser)
        'anthropic-dangerous-direct-browser-access': 'true'
      };
    },
    async health(cfg, signal) { const r = await jfetch(trim(cfg.baseUrl) + '/v1/models', { headers: this.headers(cfg) }, signal, 'Anthropic'); return { ok: true, models: (r.data || []).map(m => m.id) }; },
    async chat(cfg, messages, signal, opts = {}) {
      const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const out = [];
      for (const m of messages) {
        if (m.role === 'system') continue;
        if (m.role === 'tool') {
          const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
          const last = out[out.length - 1];
          // all results for one assistant turn go back in ONE user message
          if (last && last.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) last.content.push(block);
          else out.push({ role: 'user', content: [block] });
        } else if (m.toolCalls) {
          out.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.args || {} }))] });
        } else out.push({ role: m.role, content: m.content });
      }
      // API version 2026-10-21 rejects sampling parameters, so temperature is not sent
      const body = { model: cfg.chatModel, max_tokens: cfg.maxTokens || 16000, messages: out };
      if (system) body.system = system;
      if (opts.tools && opts.tools.length) body.tools = opts.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
      const r = await jfetch(trim(cfg.baseUrl) + '/v1/messages', json(body, this.headers(cfg)), signal, 'Anthropic');
      const blocks = r.content || [];
      const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
      return {
        text: r.stop_reason === 'refusal' && !text ? 'The AI provider declined to answer this request.' : text,
        toolCalls: blocks.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, args: b.input || {} })),
        usage: r.usage ? { prompt: r.usage.input_tokens, completion: r.usage.output_tokens } : {}, stop: r.stop_reason
      };
    }
  };

  // ---------------- Google Gemini — native generateContent ----------------
  adapters.gemini = {
    id: 'gemini', label: 'Google Gemini',
    headers: (cfg) => ({ 'x-goog-api-key': cfg.apiKey || '' }),
    async health(cfg, signal) { const r = await jfetch(trim(cfg.baseUrl) + '/models?pageSize=200', { headers: this.headers(cfg) }, signal, 'Gemini'); return { ok: true, models: (r.models || []).map(m => String(m.name).replace(/^models\//, '')) }; },
    async chat(cfg, messages, signal, opts = {}) {
      const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const contents = [];
      for (const m of messages) {
        if (m.role === 'system') continue;
        let turn;
        if (m.role === 'tool') turn = { role: 'user', parts: [{ functionResponse: { name: m.name, response: { result: m.content } } }] };
        else if (m.toolCalls) turn = { role: 'model', parts: [...(m.content ? [{ text: m.content }] : []), ...m.toolCalls.map(c => ({ functionCall: { name: c.name, args: c.args || {} } }))] };
        else turn = { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] };
        const last = contents[contents.length - 1];
        if (last && last.role === turn.role && m.role === 'tool' && last.parts.every(p => p.functionResponse)) last.parts.push(...turn.parts);
        else contents.push(turn);
      }
      const body = { contents, generationConfig: { temperature: cfg.temperature, maxOutputTokens: cfg.maxTokens || undefined } };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (opts.tools && opts.tools.length) body.tools = [{ functionDeclarations: opts.tools }];
      const model = String(cfg.chatModel).replace(/^models\//, '');
      const r = await jfetch(`${trim(cfg.baseUrl)}/models/${encodeURIComponent(model)}:generateContent`, json(body, this.headers(cfg)), signal, 'Gemini');
      const cand = (r.candidates && r.candidates[0]) || {}; const parts = (cand.content && cand.content.parts) || [];
      return {
        text: parts.filter(p => p.text).map(p => p.text).join(''),
        toolCalls: parts.filter(p => p.functionCall).map(p => ({ id: callId(), name: p.functionCall.name, args: p.functionCall.args || {} })),
        usage: r.usageMetadata ? { prompt: r.usageMetadata.promptTokenCount, completion: r.usageMetadata.candidatesTokenCount } : {}, stop: cand.finishReason
      };
    }
  };

  /** Provider presets. `cloud: true` = the request leaves the company network → API key + cloud data policy apply.
   *  Model names are only starting suggestions: "Test connection" lists what the key can really use. */
  DF.AI_PROVIDERS = [
    { id: 'ollama', label: 'Ollama (local, this network)', adapter: 'ollama', cloud: false, baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b-instruct' },
    { id: 'openai-compatible', label: 'llama.cpp / LM Studio (local, OpenAI-compatible)', adapter: 'openai-compatible', cloud: false, baseUrl: 'http://localhost:8080/v1', model: 'local-model' },
    { id: 'openai', label: 'OpenAI', adapter: 'openai', cloud: true, baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', keyUrl: 'platform.openai.com → API keys' },
    { id: 'anthropic', label: 'Anthropic (Claude)', adapter: 'anthropic', cloud: true, baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5', keyUrl: 'platform.claude.com → API keys' },
    { id: 'gemini', label: 'Google Gemini', adapter: 'gemini', cloud: true, baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash', keyUrl: 'aistudio.google.com → Get API key' },
    { id: 'groq', label: 'Groq', adapter: 'openai', cloud: true, baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'console.groq.com → API Keys' },
    { id: 'openrouter', label: 'OpenRouter (many models)', adapter: 'openai', cloud: true, baseUrl: 'https://openrouter.ai/api/v1', model: 'openrouter/auto', keyUrl: 'openrouter.ai → Keys' },
    { id: 'mistral', label: 'Mistral AI', adapter: 'openai', cloud: true, baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', keyUrl: 'console.mistral.ai → API keys' },
    { id: 'custom', label: 'Other cloud (OpenAI-compatible URL)', adapter: 'openai', cloud: true, baseUrl: '', model: '', custom: true }
  ];
  const provider = (id) => DF.AI_PROVIDERS.find(p => p.id === id) || null;

  DF.aiRuntime = {
    get: (id) => { const p = provider(id); return p ? adapters[p.adapter] : adapters[id] || null; },
    provider,
    isCloud: (id) => { const p = provider(id); return !!(p && p.cloud); },
    all: () => Object.values(adapters),
    register: (a) => { adapters[a.id] = a; }
  };
})();
