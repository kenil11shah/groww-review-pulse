// The whole workflow: reviews CSV -> themes -> quotes -> fee issue -> pulse + fee explainer.
// Output is the exact payload that the MCP tools write to the Doc and the email draft.
import { readFileSync } from 'node:fs';
import { readReviews } from './csv.js';
import { maskPII } from './pii.js';
import { THEMES, countThemes, rankThemes, themeById, themesFor } from './themes.js';
import { quoteCandidates, pickQuotes, quoteIsVerbatim, findFeeIssue } from './analyze.js';
import { buildPulse, buildFeeExplainer, feeExplainerMarkdown, ruleWording, countWords, PULSE_WORD_LIMIT, MAX_BULLETS, prettyDate } from './pulse.js';
import { writeWithGemini, checkModelOutput } from './llm.js';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
export const SAMPLE_CSV = read('../data/reviews_sample.csv');
export const FULL_STATS = JSON.parse(read('../data/full_window_stats.json'));

const WINDOW_DAYS = 84; // 12 weeks

export function todayIST(now = new Date()) {
  return new Date(now.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

/** Keep the last 12 weeks, counted back from the newest review in the file. */
export function lastTwelveWeeks(reviews) {
  const dated = reviews.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  if (!dated.length) return { reviews, from: '', to: '' };
  const to = dated.map(r => r.date).sort().at(-1);
  const fromDate = new Date(Date.parse(to + 'T00:00:00Z') - (WINDOW_DAYS - 1) * 864e5).toISOString().slice(0, 10);
  return { reviews: reviews.filter(r => !r.date || (r.date >= fromDate && r.date <= to)), from: fromDate, to };
}

/**
 * @param {object} opts
 * @param {string} [opts.csvText]  uploaded CSV; if missing, the bundled Groww dataset is used
 * @param {boolean} [opts.useLLM]  try Gemini for wording (falls back to rules)
 * @param {string} [opts.date]     run date (YYYY-MM-DD), defaults to today in IST
 */
export async function runPipeline({ csvText, useLLM = true, date, llm = writeWithGemini } = {}) {
  const bundled = !csvText;
  const raw = readReviews(bundled ? SAMPLE_CSV : csvText).map(r => ({ ...r, text: maskPII(r.text) }));

  let reviews, meta, themes;
  if (bundled) {
    // Counts come from the full 12-week pull; quotes come from the text sample in the repo.
    reviews = raw;
    const s = FULL_STATS;
    meta = { total: s.reviews_in_window, from: s.window.from, to: s.window.to, avg: s.average_rating, neg: s.rating_counts['1'] + s.rating_counts['2'], negText: s.neg_reviews_with_5_plus_words, top3Neg: s.neg_reviews_in_top3_themes, sampleSize: raw.length, source: 'bundled' };
    themes = THEMES.map(t => ({ id: t.id, label: t.label, reviews: s.themes[t.id].reviews, neg: s.themes[t.id].neg, avg_rating: s.themes[t.id].avg_rating }));
  } else {
    const win = lastTwelveWeeks(raw);
    reviews = win.reviews;
    if (reviews.length < 10) throw new Error('Need at least 10 reviews in the last 12 weeks to find themes.');
    const rated = reviews.filter(r => r.rating > 0);
    const neg = rated.filter(r => r.rating <= 2);
    meta = { total: reviews.length, from: win.from || 'n/a', to: win.to || todayIST(), avg: rated.length ? +(rated.reduce((a, r) => a + r.rating, 0) / rated.length).toFixed(2) : 'n/a', neg: neg.length, sampleSize: reviews.length, source: 'upload' };
    themes = countThemes(reviews);
  }


  const ranked = rankThemes(themes);
  const top = ranked.slice(0, 3).map(t => ({ ...t, gist: themeById(t.id).gist }));
  if (!bundled) {
    // How many low-rated reviews with text the top 3 themes cover.
    const negText = reviews.filter(r => r.rating && r.rating <= 2 && r.text.trim().split(/\s+/).length >= 5);
    meta.negText = negText.length;
    meta.top3Neg = negText.filter(r => themesFor(r.text).some(id => top.some(t => t.id === id))).length;
  }
  const candidates = Object.fromEntries(top.map(t => [t.id, quoteCandidates(reviews, t.id, 6)]));

  // Wording: Gemini if available and its answer passes every check, else rules.
  let wording = ruleWording(meta, top);
  let quoteChoice = {};
  let writer = 'rules';
  if (useLLM && process.env.GEMINI_API_KEY) {
    try {
      const out = await llm({ meta, top, candidates });
      const check = checkModelOutput(out, { meta, top, candidates });
      if (check.ok) {
        wording = { lines: check.value.lines, observation: check.value.observation, actions: check.value.actions };
        quoteChoice = check.value.choice;
        writer = `gemini (${out.model})`;
      } else writer = `rules (model answer rejected: ${check.problems.slice(0, 3).join('; ')})`;
    } catch (e) {
      writer = `rules (model unavailable: ${String(e.message).slice(0, 120)})`;
    }
  }

  const quotes = pickQuotes(reviews, top.map(t => t.id), quoteChoice).filter(q => quoteIsVerbatim(q, reviews));
  let weekly_pulse = buildPulse({ meta, themes, top, quotes, wording });
  if (countWords(weekly_pulse) > PULSE_WORD_LIMIT && writer.startsWith('gemini')) {
    wording = ruleWording(meta, top);
    writer = 'rules (model text made the pulse too long)';
    weekly_pulse = buildPulse({ meta, themes, top, quotes, wording });
  }
  // Still over the limit (long quotes)? Drop the optional "Also seen" line, then the longest quote.
  if (countWords(weekly_pulse) > PULSE_WORD_LIMIT) weekly_pulse = buildPulse({ meta, themes, top, quotes, wording, compact: true });
  if (countWords(weekly_pulse) > PULSE_WORD_LIMIT) {
    const longest = [...quotes].sort((a, b) => b.text.length - a.text.length)[0];
    weekly_pulse = buildPulse({ meta, themes, top, quotes: quotes.filter(q => q !== longest), wording, compact: true });
  }

  const feeIssue = findFeeIssue(reviews);
  if (bundled) {
    feeIssue.charge_reviews = FULL_STATS.themes.charges.reviews;
    feeIssue.signals_full_window = FULL_STATS.charges_breakdown;
  }
  const fee = buildFeeExplainer(feeIssue);
  const runDate = date || todayIST();

  return {
    date: runDate,
    dataset: meta,
    themes,
    top_themes: top.map((t, i) => ({ rank: i + 1, id: t.id, label: t.label, reviews: t.reviews, neg: t.neg, summary: wording.lines[t.id] })),
    quotes: quotes.map(q => ({ theme: q.theme, review_id: q.review_id, rating: q.rating, date: q.date, text: q.text })),
    weekly_pulse,
    weekly_pulse_words: countWords(weekly_pulse),
    identified_fee_issue: feeIssue,
    fee_explainer: fee,
    fee_explainer_markdown: feeExplainerMarkdown(fee),
    explanation_bullets: fee.bullets,
    source_links: fee.source_links.map(s => s.url),
    writer,
    limits: { pulse_words: PULSE_WORD_LIMIT, fee_bullets: MAX_BULLETS, max_themes: 5 },
    email_subject: `Weekly Product Pulse + Customer Clarification — ${prettyDate(runDate)}`,
  };
}
