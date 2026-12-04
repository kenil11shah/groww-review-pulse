// Step 1 (continued): pick real user quotes and spot the recurring fee/charge confusion.
import { THEMES, themesFor, themeById } from './themes.js';

const words = s => String(s).trim().split(/\s+/).filter(Boolean);
const UPBEAT = /\b(good|great|best|easy|nice|love\w*|excellent|smooth|simple|relatively low|less as compared)\b/i;
const HARSH = /\b(fraud|scam\w*|cheat\w*|chor|looter|robbery|thie\w*|f u|bloody|lying)\b/i;

/** Split review text into sentences without changing any characters. */
export function sentences(text) {
  const out = [];
  const re = /[^.!?]+(?:[.!?]+|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const s = m[0].trim();
    if (s) out.push(s);
  }
  return out;
}

/**
 * Candidate quotes for a theme: whole sentences, copied exactly, from 1-3 star reviews in that theme.
 * Score = helpful votes (log) + a bonus for a clear, mid-length sentence.
 */
export function quoteCandidates(reviews, themeId, limit = 8) {
  const theme = themeById(themeId);
  const cands = [];
  for (const r of reviews) {
    if (!(r.rating >= 1 && r.rating <= 3)) continue;
    if (!themesFor(r.text).includes(themeId)) continue;
    for (const s of sentences(r.text)) {
      const n = words(s).length;
      if (n < 8 || n > 32) continue;
      if (s.endsWith('...') || /\.\.\.$/.test(s)) continue; // cut-off text, not a full sentence
      if (!theme.re.test(s) || HARSH.test(s) || UPBEAT.test(s)) continue;
      if (/^(however|but|and|also|so|then|later|because)\b/i.test(s)) continue; // needs earlier context
      const lenBonus = n >= 12 && n <= 26 ? 1.5 : 0;
      const lowBonus = r.rating <= 2 ? 1 : 0;
      // For charges, prefer the sentence that shows the confusion itself (charges not shown or unclear).
      const feeBonus = themeId === 'charges' && (FEE_SIGNALS.not_shown_or_unclear.test(s) || /deduct/i.test(s)) ? 3 + (FEE_SIGNALS.sell_deductions.test(s) ? 1.5 : 0) : 0;
      cands.push({ review_id: r.review_id, date: r.date, rating: r.rating, thumbs_up: r.thumbs_up, text: s, score: Math.log2(1 + (r.thumbs_up || 0)) + lenBonus + lowBonus + feeBonus });
    }
  }
  cands.sort((a, b) => b.score - a.score);
  const seen = new Set();
  return cands.filter(c => !seen.has(c.review_id) && seen.add(c.review_id)).slice(0, limit);
}

/** One quote per top theme, never two from the same review. */
export function pickQuotes(reviews, topThemeIds, choice = {}) {
  const used = new Set();
  return topThemeIds.map(id => {
    const cands = quoteCandidates(reviews, id, 12).filter(c => !used.has(c.review_id));
    const chosen = cands.find(c => c.review_id === choice[id]) || cands[0];
    if (chosen) used.add(chosen.review_id);
    return chosen ? { theme: id, ...chosen } : null;
  }).filter(Boolean);
}

/** A quote is valid only if it appears word for word inside the review it claims to come from. */
export function quoteIsVerbatim(quote, reviews) {
  const r = reviews.find(x => x.review_id === quote.review_id);
  return !!r && r.text.includes(quote.text);
}

// Kinds of charge confusion we look for inside the "charges" theme.
export const FEE_SIGNALS = {
  not_shown_or_unclear: /\b(hidden|not (clearly |properly )?(show\w*|display\w*|explain\w*|mention\w*)|neglects to show|transparen\w*|confus\w*|unexpected|no proper details|without (my|ur|your) information)\b/i,
  sell_deductions: /\b(sell|selling|sold|sale|sell order)\b/i,
  brokerage_level: /\b(brokerage|brokrage|bokarage|brockrage|brockarage)\b/i,
  dp_charge: /\b(dp|depository|cdsl)\b/i,
  statutory_taxes: /\b(stt|gst|stamp duty|govt tax|government tax|taxes|duties)\b/i,
  mtf_or_pledge: /\b(mtf|pledge\w*|interest)\b/i,
};

/** Find the recurring fee confusion among charge-related reviews. */
export function findFeeIssue(reviews) {
  const charge = reviews.filter(r => themesFor(r.text).includes('charges'));
  const counts = {};
  for (const [k, re] of Object.entries(FEE_SIGNALS)) counts[k] = charge.filter(r => re.test(r.text)).length;
  // The pattern we explain: money credited after a trade is lower than expected because
  // brokerage, DP charge and statutory levies are not seen together before the order.
  const tradeCharges = charge.filter(r => FEE_SIGNALS.brokerage_level.test(r.text) || FEE_SIGNALS.not_shown_or_unclear.test(r.text) || FEE_SIGNALS.dp_charge.test(r.text) || FEE_SIGNALS.statutory_taxes.test(r.text) || FEE_SIGNALS.sell_deductions.test(r.text));
  const evidence = tradeCharges
    .filter(r => r.rating <= 3)
    .sort((a, b) => (b.thumbs_up || 0) - (a.thumbs_up || 0))
    .slice(0, 5)
    .map(r => r.review_id);
  return {
    id: 'stock_trade_charges',
    title: 'What gets deducted when you buy or sell shares',
    summary: 'Users see a lower amount than expected after selling shares because brokerage, the DP charge on sells and statutory levies (STT, stamp duty, exchange and SEBI fees, GST) are not seen together before the order.',
    charge_reviews: charge.length,
    trade_charge_reviews: tradeCharges.length,
    signals: counts,
    evidence_review_ids: evidence,
  };
}

export { THEMES };
