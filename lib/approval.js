// Approval tokens: the MCP server never writes anything on the first call.
// It returns a preview plus a token tied to the exact arguments. The client shows the preview
// to a person, and only after they click Approve does it call again with that token.
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const TTL_MS = 30 * 60 * 1000; // a preview stays approvable for 30 minutes

function secret() {
  return process.env.APPROVAL_SECRET || process.env.APPS_SCRIPT_SECRET || 'demo-mode-secret';
}

/** Stable JSON (sorted keys) so the same arguments always give the same hash. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter(k => k !== 'approval_token').sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const argsHash = args => createHash('sha256').update(canonical(args)).digest('hex');

export function issueToken(tool, args, now = Date.now()) {
  const exp = now + TTL_MS;
  const body = `${tool}.${argsHash(args)}.${exp}`;
  const sig = createHmac('sha256', secret()).update(body).digest('hex').slice(0, 32);
  return `${exp}.${sig}`;
}

export function verifyToken(tool, args, token, now = Date.now()) {
  const [expStr, sig] = String(token || '').split('.');
  const exp = Number(expStr);
  if (!exp || !sig) return { ok: false, reason: 'missing or malformed approval token' };
  if (now > exp) return { ok: false, reason: 'approval expired, preview again' };
  const want = createHmac('sha256', secret()).update(`${tool}.${argsHash(args)}.${exp}`).digest('hex').slice(0, 32);
  const a = Buffer.from(sig), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: 'token does not match these exact arguments (content changed after preview?)' };
  return { ok: true };
}
