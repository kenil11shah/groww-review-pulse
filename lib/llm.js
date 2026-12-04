// Optional writing help from Google Gemini (free tier from Google AI Studio).
// The model gets a small, prepared context (theme counts + candidate quotes) and returns JSON.
// The code checks every field before using it. If anything fails, the pipeline uses its own wording.

const DEFAULT_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
const CALL_TIMEOUT_MS = 9000;
const TOTAL_BUDGET_MS = 20000;

export const SYSTEM_PROMPT = `You help a product manager at Groww write a short internal weekly pulse from app store reviews.

Rules:
1. Use only the facts in the context. Do not invent numbers, features, causes or user groups.
2. For each theme, write one plain line (max 14 words) saying what users complain about. No numbers.
3. For each theme, pick the best quote by returning its review_id from that theme's candidates. Prefer a quote that is specific and calm.
4. Write one key observation (max 32 words). Do not list the themes again. Say what they have in common or what it means for the team. Numbers are allowed only if they appear in the context.
5. Write exactly 3 action ideas (max 20 words each), one per top theme, in the same order. Each must be something a product team can build or change.
6. Simple words, active voice. No em dashes, no semicolons, no buzzwords, no investment advice.
Reply only in the JSON format requested.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    theme_lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { theme_id: { type: 'STRING' }, line: { type: 'STRING' } }, required: ['theme_id', 'line'] } },
    quote_choice: { type: 'ARRAY', items: { type: 'OBJECT', properties: { theme_id: { type: 'STRING' }, review_id: { type: 'STRING' } }, required: ['theme_id', 'review_id'] } },
    observation: { type: 'STRING' },
    actions: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['theme_lines', 'quote_choice', 'observation', 'actions'],
};

/** Context engineering: only what the model needs, nothing else (no names, no full dataset). */
export function buildContext({ meta, top, candidates }) {
  const lines = [];
  lines.push(`Dataset: ${meta.total} Google Play reviews of the Groww app, ${meta.from} to ${meta.to}. Average rating ${meta.avg}. ${meta.neg} reviews are 1-2 stars.`);
  if (meta.negText && meta.top3Neg) lines.push(`${meta.top3Neg} of the ${meta.negText} 1-2 star reviews with text fall in the top 3 themes.`);
  lines.push('Top themes (ranked by number of 1-2 star reviews):');
  top.forEach((t, i) => lines.push(`${i + 1}. id=${t.id} | ${t.label} | ${t.reviews} reviews | ${t.neg} at 1-2 stars | what we saw: ${t.gist}`));
  lines.push('Candidate quotes per theme (copied exactly from reviews):');
  for (const t of top) {
    for (const c of candidates[t.id] || []) lines.push(`- theme=${t.id} review_id=${c.review_id} rating=${c.rating} helpful=${c.thumbs_up}: "${c.text}"`);
  }
  return lines.join('\n');
}

async function callModel(model, apiKey, context, timeoutMs) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: context }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 900, responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    throw new Error(`${model}: HTTP ${res.status} ${detail.slice(0, 200)}`.trim());
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(text);
}

export async function writeWithGemini(ctx, { apiKey = process.env.GEMINI_API_KEY, models } = {}) {
  if (!apiKey) throw new Error('no_api_key');
  const list = models || (process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL, ...DEFAULT_MODELS] : DEFAULT_MODELS);
  const context = buildContext(ctx);
  const started = Date.now();
  const errors = [];
  for (const model of list) {
    const left = TOTAL_BUDGET_MS - (Date.now() - started);
    if (left < 1500) break;
    try {
      return { ...(await callModel(model, apiKey, context, Math.min(CALL_TIMEOUT_MS, left))), model };
    } catch (e) {
      errors.push(e.name === 'TimeoutError' ? `${model}: timeout` : String(e.message).slice(0, 240));
      if (/HTTP (429|503)/.test(e.message)) await new Promise(r => setTimeout(r, 700));
    }
  }
  throw new Error(errors.join(' | ') || 'llm_failed');
}

const wc = s => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const BANNED = /[—;]|\b(leverage|delve|synerg\w*|testament|furthermore|seamless\w*|robust|you should invest|sell now|guaranteed)\b/i;

/**
 * Check the model output. Returns {ok, value, problems}. Numbers in the observation/actions must
 * appear in the context, quotes must be chosen from the given candidates, lengths must fit.
 */
export function checkModelOutput(out, ctx) {
  const problems = [];
  const ids = ctx.top.map(t => t.id);
  const contextText = buildContext(ctx);
  const norm = n => n.replace(/[.,]+$/, '');
  const statsPart = contextText.split('Candidate quotes')[0]; // numbers may come from the stats only, not from vote counts
  const known = new Set((statsPart.match(/\d[\d,.]*/g) || []).map(norm));
  const numbersOk = s => (String(s).match(/\d[\d,.]*/g) || []).every(n => known.has(norm(n)));

  const lines = {};
  for (const tl of out?.theme_lines || []) if (ids.includes(tl.theme_id)) lines[tl.theme_id] = String(tl.line || '').trim();
  for (const id of ids) {
    const l = lines[id];
    if (!l) problems.push(`missing line for ${id}`);
    else if (wc(l) > 14) problems.push(`line too long for ${id}`);
    else if (/\d/.test(l)) problems.push(`number in line for ${id}`);
    else if (BANNED.test(l)) problems.push(`style issue in line for ${id}`);
  }
  const choice = {};
  for (const q of out?.quote_choice || []) {
    const ok = (ctx.candidates[q.theme_id] || []).some(c => c.review_id === q.review_id);
    if (ok) choice[q.theme_id] = q.review_id; else problems.push(`quote not from candidates for ${q.theme_id}`);
  }
  const observation = String(out?.observation || '').trim();
  if (!observation || wc(observation) > 32) problems.push('observation missing or too long');
  else if (!numbersOk(observation)) problems.push('observation has a number not in the data');
  else if (BANNED.test(observation)) problems.push('style issue in observation');
  const actions = (out?.actions || []).map(a => String(a).trim()).filter(Boolean);
  if (actions.length !== 3) problems.push('need exactly 3 actions');
  actions.forEach((a, i) => {
    if (wc(a) > 20) problems.push(`action ${i + 1} too long`);
    if (!numbersOk(a)) problems.push(`action ${i + 1} has a number not in the data`);
    if (BANNED.test(a)) problems.push(`style issue in action ${i + 1}`);
  });
  return { ok: problems.length === 0, problems, value: { lines, choice, observation, actions } };
}
