// Step 2: the Weekly Product Pulse (max 250 words) and Step 3: the fee explainer (max 6 bullets).
import { readFileSync } from 'node:fs';
import { themeById } from './themes.js';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
export const SOURCES = read('../data/sources.json');
export const FEE_FACTS = read('../data/fee_facts.json');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDate(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export function shortDate(iso) {
  const [, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return m && d ? `${d} ${MONTHS[m - 1]}` : String(iso);
}
const fmt = n => Number(n).toLocaleString('en-IN');

/** Words a reader sees (markdown symbols ignored). */
export function countWords(md) {
  return String(md).replace(/[#*>`_|]/g, ' ').split(/\s+/).filter(w => /[\p{L}\p{N}₹]/u.test(w)).length;
}

export const PULSE_WORD_LIMIT = 250;
export const MAX_BULLETS = 6;

/** Default wording when the LLM is off or its answer fails the checks. */
export function ruleWording(meta, top) {
  const lines = {};
  for (const t of top) lines[t.id] = themeById(t.id).gist;
  const names = top.map(t => themeById(t.id).short.toLowerCase());
  let observation;
  if (meta.negText && meta.top3Neg) {
    observation = `${fmt(meta.top3Neg)} of ${fmt(meta.negText)} low-rated reviews with text fall in these three themes. Most describe a moment when money is involved: exiting a trade, chasing a ticket or checking a sale.`;
  } else {
    observation = `Most low-rated reviews fall in three themes: ${names.join(', ')}. They tend to describe a moment when money is involved, like exiting a trade, waiting on support or a deduction.`;
  }
  const actions = top.map(t => themeById(t.id).action);
  return { lines, observation, actions };
}

export function buildPulse({ meta, themes, top, quotes, wording, compact = false }) {
  const rest = themes.filter(t => t.reviews > 0 && !top.some(x => x.id === t.id));
  const md = [];
  md.push(`# Weekly Product Pulse: Groww app reviews`);
  md.push(`Week ending ${prettyDate(meta.to)}. ${fmt(meta.total)} Google Play reviews from ${shortDate(meta.from)} to ${shortDate(meta.to)}, average ${meta.avg} stars, ${fmt(meta.neg)} rated 1-2 stars.`);
  md.push('');
  md.push('## Top themes (1-2 star reviews)');
  top.forEach((t, i) => md.push(`${i + 1}. **${t.label}** (${fmt(t.neg)}): ${wording.lines[t.id]}.`.replace(/\.\.$/, '.')));
  if (rest.length && !compact) md.push(`Also seen: ${rest.map(t => `${themeById(t.id).short} (${fmt(t.neg)})`).join(', ')}.`);
  md.push('');
  md.push('## What users said');
  for (const q of quotes) md.push(`> "${q.text}" (${q.rating} star${q.rating === 1 ? '' : 's'}, ${shortDate(q.date)})`);
  md.push('');
  md.push('## Key observation');
  md.push(wording.observation);
  md.push('');
  md.push('## Action ideas');
  wording.actions.forEach((a, i) => md.push(`${i + 1}. ${a}`));
  return md.join('\n');
}

/** Fee explainer: facts only, each bullet tied to an official source. */
export function buildFeeExplainer(feeIssue) {
  const bullets = FEE_FACTS.bullets.slice(0, MAX_BULLETS).map(b => b.text);
  const links = FEE_FACTS.explainer_sources.map(id => SOURCES.find(s => s.id === id)).filter(Boolean);
  return {
    issue: feeIssue.id,
    title: FEE_FACTS.title,
    bullets,
    bullet_sources: FEE_FACTS.bullets.slice(0, MAX_BULLETS).map(b => b.sources),
    source_links: links.map(s => ({ title: s.title, url: s.url })),
    last_checked: FEE_FACTS.last_checked,
  };
}

export function feeExplainerMarkdown(fx) {
  return [
    `## ${fx.title}`,
    ...fx.bullets.map(b => `- ${b}`),
    '',
    `Sources: ${fx.source_links.map(s => s.url).join(' and ')}`,
    `Last checked: ${prettyDate(fx.last_checked)}`,
  ].join('\n');
}
