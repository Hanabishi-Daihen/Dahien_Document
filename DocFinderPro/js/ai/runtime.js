/* Local LLM runtime adapters (swappable). AI is OPTIONAL: Core Search never
 * depends on these modules. Add a new runtime by registering an adapter with
 * { id, label, health(cfg, signal), models(cfg), chat(cfg, messages, signal) }. */
(function () {
  'use strict';
  const adapters = {};
  const base = (cfg) => String(cfg.baseUrl || '').replace(/\/+$/, '');

  async function jfetch(url, opts, signal) {
    const res = await fetch(url, Object.assign({ signal, headers: { 'Content-Type': 'application/json' } }, opts));
    if (!res.ok) throw new Error(`AI runtime HTTP ${res.status}`);
    return res.json();
  }

  adapters.ollama = {
    id: 'ollama', label: 'Ollama',
    async health(cfg, signal) { const r = await jfetch(base(cfg) + '/api/tags', {}, signal); return { ok: true, models: (r.models || []).map(m => m.name) }; },
    async chat(cfg, messages, signal) {
      const r = await jfetch(base(cfg) + '/api/chat', { method: 'POST', body: JSON.stringify({ model: cfg.chatModel, messages, stream: false, options: { temperature: cfg.temperature } }) }, signal);
      return { text: (r.message && r.message.content) || '', usage: { prompt: r.prompt_eval_count, completion: r.eval_count, ms: r.total_duration ? Math.round(r.total_duration / 1e6) : null } };
    }
  };

  // llama.cpp server / any OpenAI-compatible local server
  adapters['openai-compatible'] = {
    id: 'openai-compatible', label: 'llama.cpp / OpenAI-compatible',
    async health(cfg, signal) { const r = await jfetch(base(cfg) + '/v1/models', {}, signal); return { ok: true, models: (r.data || []).map(m => m.id) }; },
    async chat(cfg, messages, signal) {
      const r = await jfetch(base(cfg) + '/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: cfg.chatModel, messages, temperature: cfg.temperature, stream: false }) }, signal);
      return { text: (r.choices && r.choices[0] && r.choices[0].message.content) || '', usage: r.usage || {} };
    }
  };

  DF.aiRuntime = { get: (id) => adapters[id] || null, all: () => Object.values(adapters), register: (a) => { adapters[a.id] = a; } };
})();
