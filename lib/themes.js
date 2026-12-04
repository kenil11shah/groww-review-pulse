// Step 1: group reviews into at most 5 themes and pick the top 3.
// The same keyword rules were used on the full 12-week pull (see data/full_window_stats.json),
// so counts from an uploaded CSV and from the bundled dataset mean the same thing.

export const THEMES = [
  {
    id: 'app_reliability',
    label: 'App speed, bugs and order execution',
    short: 'App speed and order execution',
    re: /\b(slow|slowed|lag|lagging|laggy|hang\w*|crash\w*|bugs?|buggy|glitch\w*|stuck|stucked|not working|freez\w*|errors?|server|down|not loading|tpin|login|log ?in|otp|not execut\w*|execut\w*|excute|exit button|disconnect\w*|something went wrong|not open\w*|refusing to open|delay\w*)\b/i,
    gist: 'freezes and lag in market hours, delayed exits and stop-losses',
    action: 'Track market-hours freezes and order delays as a top metric, and show a status banner during incidents.',
  },
  {
    id: 'customer_support',
    label: 'Customer support response',
    short: 'Customer support',
    re: /\b(support|customer care|customer service|ticket|no response|no reply|not respond\w*|chat ?bot|executive|helpline|complain\w*|unresolved|resolve\w*|agent)\b/i,
    gist: 'tickets open for days, with "reinstall the app" as the usual reply',
    action: 'Show an expected reply time on every ticket and fast-track tickets about withdrawals or deductions.',
  },
  {
    id: 'charges',
    label: 'Charges and deductions',
    short: 'Charges and deductions',
    re: /\b(brokerage|brokrage|bokarage|charges?|charged|charging|fees?|hidden|deduct\w*|dp|gst|stt|stamp duty|amc|maintenance|commission|contract note|mtf interest|pledge)\b/i,
    gist: 'full charges are not visible before a sell, so the amount credited surprises users',
    action: 'Show every charge (brokerage, DP, STT, GST, other levies) on the sell screen before the order goes in.',
  },
  {
    id: 'money_movement',
    label: 'Withdrawals, add money and US stock funding',
    short: 'Withdrawals and money transfers',
    re: /\b(withdraw\w*|add money|adding money|added money|deposit\w*|payments?|upi|refund\w*|bank|settle\w*|credited|debited|payout|autopay|auto pay|mandate|wallet)\b/i,
    gist: 'withdrawals and US stock deposits taking longer than the app says',
    action: 'Show a step-by-step tracker with realistic times for withdrawals and US stock deposits.',
  },
  {
    id: 'features',
    label: 'Feature and chart requests',
    short: 'Feature requests',
    re: /\b(charts?|indicators?|alerts?|watchlist|features?|option chain|screener|ui|ux|interface|tradingview|trailing|bar replay|dark mode|widget|goal)\b/i,
    gist: 'chart settings lost after updates, requests for paper trading, alert notes and tablet layouts',
    action: 'Keep chart and indicator settings across app updates, and publish a short public list of the most requested features.',
  },
];

const wordCount = s => String(s).trim().split(/\s+/).filter(Boolean).length;

/** Which themes a single review belongs to (multi-label). Reviews under 5 words are skipped. */
export function themesFor(text) {
  if (wordCount(text) < 5) return [];
  return THEMES.filter(t => t.re.test(text)).map(t => t.id);
}

/** Count reviews per theme. neg = 1 or 2 star reviews. */
export function countThemes(reviews) {
  const out = {};
  for (const t of THEMES) out[t.id] = { id: t.id, label: t.label, reviews: 0, neg: 0, ratingSum: 0 };
  for (const r of reviews) {
    for (const id of themesFor(r.text)) {
      out[id].reviews++;
      out[id].ratingSum += r.rating || 0;
      if (r.rating && r.rating <= 2) out[id].neg++;
    }
  }
  return THEMES.map(t => {
    const c = out[t.id];
    return { id: c.id, label: c.label, reviews: c.reviews, neg: c.neg, avg_rating: c.reviews ? +(c.ratingSum / c.reviews).toFixed(2) : null };
  });
}

/** Rank themes by how many 1-2 star reviews they hold (ties: total reviews). */
export function rankThemes(counts) {
  return [...counts].filter(c => c.reviews > 0).sort((a, b) => (b.neg - a.neg) || (b.reviews - a.reviews));
}

export const themeById = id => THEMES.find(t => t.id === id);
