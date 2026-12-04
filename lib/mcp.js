// A small MCP server (JSON-RPC 2.0) with three tools:
//   analyze_reviews     read-only, runs the pipeline
//   append_to_doc       writes to Google Docs   (needs approval)
//   create_email_draft  saves a Gmail draft     (needs approval, never sends)
// Write tools are two-step: the first call returns a preview + approval_token and changes nothing.
import { runPipeline } from './pipeline.js';
import { issueToken, verifyToken } from './approval.js';
import { appendToDoc, createEmailDraft, composeEmail, isConnected } from './actions.js';
import { countWords, PULSE_WORD_LIMIT, MAX_BULLETS } from './pulse.js';

export const PROTOCOL_VERSION = '2025-06-18';
export const SERVER_INFO = { name: 'groww-review-pulse', version: '1.0.0' };
const SUBJECT_PREFIX = 'Weekly Product Pulse + Customer Clarification — ';

const str = (description) => ({ type: 'string', description });
const strArr = (description) => ({ type: 'array', items: { type: 'string' }, description });
const approval = str('Leave empty on the first call to get a preview. After a person approves the preview, call again with the token from that preview.');

export const TOOLS = [
  {
    name: 'analyze_reviews',
    title: 'Analyze reviews',
    description: 'Reads a reviews CSV (or the bundled Groww Play Store dataset), groups reviews into at most 5 themes, picks the top 3 with real quotes, finds the main fee confusion, and drafts the weekly pulse and fee explainer. Read-only.',
    inputSchema: { type: 'object', properties: { csv_text: str('Optional CSV with a text/review column. Omit to use the bundled dataset.'), use_llm: { type: 'boolean', description: 'Use Gemini for wording if a key is set. Default true.' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'append_to_doc',
    title: 'Append entry to Google Doc',
    description: 'Appends one dated entry {date, top_themes, weekly_pulse, identified_fee_issue, explanation_bullets, source_links} to the configured Google Doc. Needs human approval: the first call only returns a preview.',
    inputSchema: {
      type: 'object',
      properties: { date: str('YYYY-MM-DD'), top_themes: strArr('Top 3 themes'), weekly_pulse: str('Pulse text, max 250 words'), identified_fee_issue: str('The fee confusion found in reviews'), explanation_bullets: strArr('Max 6 facts-only bullets'), source_links: strArr('Official source URLs'), approval_token: approval },
      required: ['date', 'top_themes', 'weekly_pulse', 'identified_fee_issue', 'explanation_bullets', 'source_links'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: 'create_email_draft',
    title: 'Create Gmail draft',
    description: 'Saves a Gmail draft (never sends) with subject "Weekly Product Pulse + Customer Clarification — <date>" and a body made of the pulse plus the fee explainer snippet. Needs human approval: the first call only returns a preview.',
    inputSchema: {
      type: 'object',
      properties: { to: str('Optional recipient. Empty = the Google account that owns the script.'), subject: str('Must start with "Weekly Product Pulse + Customer Clarification — "'), weekly_pulse: str('Pulse text'), fee_snippet: str('Fee explainer text'), approval_token: approval },
      required: ['subject', 'weekly_pulse', 'fee_snippet'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
];

const text = t => [{ type: 'text', text: t }];
const toolError = msg => ({ content: text(msg), isError: true });
const withoutToken = ({ approval_token, ...rest }) => rest;

function checkDocArgs(a) {
  const p = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) p.push('date must be YYYY-MM-DD');
  if (!Array.isArray(a.top_themes) || !a.top_themes.length || a.top_themes.length > 3) p.push('top_themes must list 1 to 3 themes');
  if (!a.weekly_pulse || countWords(a.weekly_pulse) > PULSE_WORD_LIMIT) p.push(`weekly_pulse must be 1 to ${PULSE_WORD_LIMIT} words`);
  if (!a.identified_fee_issue) p.push('identified_fee_issue is required');
  if (!Array.isArray(a.explanation_bullets) || !a.explanation_bullets.length || a.explanation_bullets.length > MAX_BULLETS) p.push(`explanation_bullets must have 1 to ${MAX_BULLETS} items`);
  if (!Array.isArray(a.source_links) || a.source_links.length < 2 || a.source_links.some(u => !/^https:\/\//.test(u))) p.push('source_links needs at least 2 https links');
  return p;
}

function checkEmailArgs(a) {
  const p = [];
  if (!String(a.subject || '').startsWith(SUBJECT_PREFIX)) p.push(`subject must start with "${SUBJECT_PREFIX}"`);
  if (!a.weekly_pulse) p.push('weekly_pulse is required');
  if (!a.fee_snippet) p.push('fee_snippet is required');
  if (a.to && !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(a.to)) p.push('to must be one email address');
  return p;
}

async function callTool(name, args = {}) {
  if (name === 'analyze_reviews') {
    const result = await runPipeline({ csvText: args.csv_text || undefined, useLLM: args.use_llm !== false });
    return { content: text(result.weekly_pulse + '\n\n' + result.fee_explainer_markdown), structuredContent: result };
  }

  const isDoc = name === 'append_to_doc';
  const isMail = name === 'create_email_draft';
  if (!isDoc && !isMail) return null;

  const clean = withoutToken(args);
  const problems = isDoc ? checkDocArgs(clean) : checkEmailArgs(clean);
  if (problems.length) return toolError(`Invalid arguments: ${problems.join('; ')}`);

  const preview = isDoc ? clean : composeEmail(clean);
  if (!args.approval_token) {
    const token = issueToken(name, clean);
    const what = isDoc ? 'append this entry to the Google Doc' : `save this Gmail draft (it will not be sent): "${clean.subject}"`;
    return {
      content: text(`Approval needed. Nothing has been written yet. A person must review the preview and approve before I ${what}. Call again with approval_token to continue.`),
      structuredContent: { status: 'approval_required', tool: name, connected: isConnected(), preview, approval_token: token, expires_at: new Date(Number(token.split('.')[0])).toISOString() },
    };
  }

  const v = verifyToken(name, clean, args.approval_token);
  if (!v.ok) return toolError(`Not approved: ${v.reason}. Nothing was written.`);

  try {
    const out = isDoc ? await appendToDoc(clean) : await createEmailDraft(preview);
    const msg = out.demo ? out.message : isDoc ? `Appended to Google Doc${out.doc_url ? `: ${out.doc_url}` : ''}.` : `Gmail draft saved (not sent)${out.draft_id ? `, draft id ${out.draft_id}` : ''}.`;
    return { content: text(msg), structuredContent: { status: out.demo ? 'demo' : 'done', tool: name, result: out } };
  } catch (e) {
    return toolError(`The ${isDoc ? 'Doc append' : 'draft'} failed: ${String(e.message).slice(0, 300)}`);
  }
}

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });

/** Handle one JSON-RPC message. Returns a response object, or null for notifications. */
export async function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid Request');
  const { id, method, params = {} } = msg;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case 'initialize':
      return ok(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'Call analyze_reviews first. append_to_doc and create_email_draft return a preview and an approval_token on the first call. Show the preview to the user, and only after they approve call again with the token.',
      });
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, { tools: TOOLS });
    case 'tools/call': {
      try {
        const res = await callTool(params.name, params.arguments || {});
        if (!res) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
        return ok(id, res);
      } catch (e) {
        return ok(id, toolError(String(e.message || e).slice(0, 300)));
      }
    }
    default:
      return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/** Handle a single message or a batch. */
export async function handlePayload(payload) {
  if (Array.isArray(payload)) {
    const out = (await Promise.all(payload.map(handleMessage))).filter(Boolean);
    return out.length ? out : null;
  }
  return handleMessage(payload);
}
