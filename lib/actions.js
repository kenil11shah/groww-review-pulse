// What the two approved actions write, and the call to the Google Apps Script web app that does it.
// Without APPS_SCRIPT_URL + APPS_SCRIPT_SECRET the server runs in demo mode: it shows exactly
// what would be written and writes nothing.
import { prettyDate } from './pulse.js';

export const isConnected = () => Boolean(process.env.APPS_SCRIPT_URL && process.env.APPS_SCRIPT_SECRET);

/** The Notes/Doc entry. Field names match the milestone brief. */
export function docEntryFrom(result) {
  return {
    date: result.date,
    top_themes: result.top_themes.map(t => `${t.label} (${t.neg} low-rated reviews): ${t.summary}`),
    weekly_pulse: result.weekly_pulse,
    identified_fee_issue: `${result.identified_fee_issue.title}. ${result.identified_fee_issue.summary}`,
    explanation_bullets: result.explanation_bullets,
    source_links: result.source_links,
  };
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function mdToHtml(md) {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^# /.test(line)) { close(); out.push(`<h2 style="margin:0 0 6px">${inline(line.slice(2))}</h2>`); }
    else if (/^## /.test(line)) { close(); out.push(`<h3 style="margin:14px 0 4px">${inline(line.slice(3))}</h3>`); }
    else if (/^> /.test(line)) { close(); out.push(`<p style="margin:4px 0;padding-left:10px;border-left:3px solid #00b386;color:#333">${inline(line.slice(2))}</p>`); }
    else if (/^\d+\. /.test(line)) { if (list !== 'ol') { close(); out.push('<ol style="margin:4px 0 4px 18px;padding:0">'); list = 'ol'; } out.push(`<li>${inline(line.replace(/^\d+\. /, ''))}</li>`); }
    else if (/^- /.test(line)) { if (list !== 'ul') { close(); out.push('<ul style="margin:4px 0 4px 18px;padding:0">'); list = 'ul'; } out.push(`<li>${inline(line.slice(2))}</li>`); }
    else if (!line) close();
    else { close(); out.push(`<p style="margin:4px 0">${inline(line)}</p>`); }
  }
  close();
  return out.join('\n');
}

/** Arguments for the email tool: subject from the brief, body = pulse + fee explainer snippet. */
export function emailArgsFrom(result, to = '') {
  return {
    to,
    subject: result.email_subject || `Weekly Product Pulse + Customer Clarification — ${prettyDate(result.date)}`,
    weekly_pulse: result.weekly_pulse,
    fee_snippet: result.fee_explainer_markdown,
  };
}

/** Builds the plain-text and HTML body that goes into the Gmail draft. */
export function composeEmail({ to = '', subject, weekly_pulse, fee_snippet }) {
  const text = [
    'Hi team,',
    '',
    'Here is this week\'s product pulse from Groww Play Store reviews, followed by a customer clarification we can share on the most common charges question.',
    '',
    weekly_pulse,
    '',
    '---',
    '',
    '# Customer clarification',
    fee_snippet,
    '',
    'Thanks,',
    'Kenil',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">${mdToHtml(text)}</div>`;
  return { to, subject, body_text: text, body_html: html };
}

async function callAppsScript(action, payload) {
  const res = await fetch(process.env.APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' }, // Apps Script reads e.postData.contents
    body: JSON.stringify({ secret: process.env.APPS_SCRIPT_SECRET, action, payload }),
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Apps Script returned non-JSON (HTTP ${res.status}). Check the deployment URL and that access is set to "Anyone".`); }
  if (!data.ok) throw new Error(data.error || 'Apps Script reported an error');
  return data;
}

export async function appendToDoc(entry) {
  if (!isConnected()) return { ok: true, demo: true, message: 'Demo mode: Google Doc not connected, nothing was written.', would_append: entry };
  return callAppsScript('append_doc', entry);
}

export async function createEmailDraft(draft) {
  if (!isConnected()) return { ok: true, demo: true, message: 'Demo mode: Gmail not connected, no draft was created.', would_create: { to: draft.to, subject: draft.subject, body_text: draft.body_text } };
  return callAppsScript('create_draft', draft);
}
