# Groww Review Pulse

NextLeap PM Fellowship, Milestone 5 (RAGs and Context Engineering). Built by Kenil Shah.

This tool reads public Google Play reviews of the Groww app and turns them into two things:

1. A **Weekly Product Pulse** for the internal team (max 250 words): top themes, real quotes, one key observation and 3 action ideas.
2. A **Fee Explainer** for customers (max 6 bullets, facts only, 2 official links, "Last checked" date) on the charge question users get most confused about.

It then does two actions through its own **MCP server**, and only after I approve each one:

- appends a dated entry to a Google Doc
- saves a Gmail draft with the subject `Weekly Product Pulse + Customer Clarification — <date>` (never sent)

**Live app:** https://groww-review-pulse-rho.vercel.app

## What I found (week ending 3 Dec 2026)

I pulled every review posted on the Play Store from 7 Sep to 3 Dec 2026 (11,400 reviews) and kept the last 12 weeks: **10,923 reviews from 11 Sep to 3 Dec 2026**, average 4.43 stars, 1,253 rated 1 or 2 stars.

| Rank | Theme | Reviews | 1-2 star |
|---|---|---|---|
| 1 | App speed, bugs and order execution | 319 | 227 |
| 2 | Customer support response | 278 | 211 |
| 3 | Charges and deductions | 248 | 142 |
| 4 | Withdrawals, add money and US stock funding | 179 | 116 |
| 5 | Feature and chart requests | 336 | 88 |

Themes are ranked by 1-2 star reviews, because that is where the pain is. Feature requests have the most mentions overall but most of those come from happy users.

**Fee issue identified:** users don't understand what gets deducted when they sell shares. Brokerage, the DP charge on every delivery sell, and statutory levies (STT, stamp duty, exchange and SEBI fees, GST) are not seen together before the order, so the amount credited looks wrong. One user bought at ₹200, sold at ₹220 and got around ₹177. Another wrote: "Whenever I sell stocks, the per-order charges and other deductions are not clearly displayed." Brokerage comes up in 94 of the 248 charge reviews.

### Proof the two actions ran (4 Dec 2026)

Both actions were approved in the app and written to my own Google account.

**Google Doc entry** (append_to_doc): a dated entry with date, top_themes, weekly_pulse, identified_fee_issue, explanation_bullets and source_links.

![Google Doc entry](docs/screenshots/google_doc_entry.png)

**Gmail draft** (create_email_draft): subject "Weekly Product Pulse + Customer Clarification — 4 Dec 2026", body = pulse + fee explainer. Saved as a draft, not sent.

![Gmail draft](docs/screenshots/gmail_draft.png)

Full outputs: [weekly pulse](docs/weekly_pulse.md), [fee explainer](docs/fee_explainer.md), [Doc entry](docs/doc_entry.json), [email draft](docs/email_draft.txt), [analysis](docs/analysis.json).

## How it works

```
reviews CSV ──> mask personal details ──> 5 themes (keyword rules) ──> rank by 1-2 star count
                                                                          │
                     quotes: whole sentences copied from reviews, checked word for word
                                                                          │
         small context (counts + candidate quotes) ──> Gemini writes theme lines, observation, actions
                                                     └─> every field checked; any failure = rule-based wording
                                                                          │
                       fee issue ──> fee explainer from data/fee_facts.json (each bullet tied to a source)
                                                                          │
                     MCP server: append_to_doc / create_email_draft ──> preview + approval token
                                                                          │  (I review and approve)
                                       Google Apps Script web app ──> Google Doc + Gmail draft
```

A few choices I made on purpose:

- **Counts come from code, words can come from the model.** Gemini never sees the full dataset and never writes a number. It gets the theme counts and 6 candidate quotes per theme, and returns JSON. If it adds a number that isn't in the stats, picks a quote that isn't a candidate, writes a long line or uses an em dash, the app throws its answer away and uses its own wording.
- **Quotes are never rewritten.** The pulse uses full sentences cut from real reviews, and the app checks each one is still inside the review it came from.
- **The fee explainer is not generated.** It comes from a small fact file built from Groww's pricing page and the NSE investor FAQ, so it can't drift from the sources.
- **No personal data.** Reviewer names, profile pictures and review IDs were never stored. Emails, phone numbers, PAN and long numbers in text are masked before anything else runs.

## Where MCP approval happens

The MCP server lives at `/api/mcp` (JSON-RPC 2.0 over HTTP, MCP protocol `2025-06-18`). It has three tools:

| Tool | What it does | Approval |
|---|---|---|
| `analyze_reviews` | Runs the whole analysis and returns the pulse, fee explainer and payloads | Not needed (read-only) |
| `append_to_doc` | Appends `{date, top_themes, weekly_pulse, identified_fee_issue, explanation_bullets, source_links}` to the Doc | Needed |
| `create_email_draft` | Saves a Gmail draft with the pulse + fee snippet | Needed |

Approval works in two steps:

1. The first `tools/call` for a write tool **writes nothing**. It returns `status: "approval_required"`, the exact content (`preview`) and an `approval_token`.
2. The web page shows that preview in step 3 under "Actions (need your approval)". The Approve button stays disabled until I tick "I reviewed this content and approve this action". Only then does the page call the tool again with the token.

The token is an HMAC of the tool name plus the exact arguments, and it expires in 30 minutes. If anything in the content changes after the preview, the token no longer matches and the server refuses. The same gate works from the terminal: `npm run mcp:demo` asks you to type "yes" before each action.

The MCP log at the bottom of the page shows every JSON-RPC request and response.

## How to run

You need Node 18 or newer. There are no npm dependencies.

```bash
git clone https://github.com/kenil11shah/groww-review-pulse.git
cd groww-review-pulse
npm test          # 110+ checks, no network needed
npm run dev       # http://localhost:3000
npm run pulse     # rewrites the files in docs/
npm run mcp:demo  # MCP client in the terminal, with the approval prompt
```

Without any keys the app still works: wording is rule-based and the two actions run in demo mode (you see exactly what would be written, nothing is written). To turn things on, create a `.env` file (never committed) or set these on Vercel:

| Variable | What for |
|---|---|
| `GEMINI_API_KEY` | Gemini wording (free key from Google AI Studio) |
| `APPS_SCRIPT_URL` | The Google Apps Script web app URL |
| `APPS_SCRIPT_SECRET` | Same secret as the `SECRET` script property |
| `APPROVAL_SECRET` | Optional. Signs approval tokens (falls back to `APPS_SCRIPT_SECRET`) |

### Connecting Google Docs and Gmail

1. Create a Google Doc (for example "Groww Weekly Pulse Log") and copy its ID from the URL: `docs.google.com/document/d/<ID>/edit`.
2. Go to script.google.com, create a project, and paste `apps-script/Code.gs`.
3. Project Settings > Script properties: add `SECRET` (a long random string) and `DOC_ID`. `DRAFT_TO` is optional, by default drafts go to your own address.
4. Run `testSetup` once from the editor and allow the Docs and Gmail permissions.
5. Deploy > New deployment > Web app. Execute as **Me**, access **Anyone**. Copy the URL.
6. On Vercel add `APPS_SCRIPT_URL` and `APPS_SCRIPT_SECRET`, then redeploy.

Vercel only reads new environment variables on the next deployment, so always redeploy after adding or changing one.

The script only accepts requests that carry the secret, and Gmail drafts are created with `GmailApp.createDraft`, which cannot send.

### Deploying on Vercel

Import the repo on vercel.com, keep the default settings (no build step), add the environment variables above and deploy. `GET /api/mcp` shows whether Gemini and Google are connected.

## Data

- `data/reviews_sample.csv`: 185 reviews with text from the 12-week window (date, rating, helpful votes, app version, text). It is a **stratified sample**, picked to cover every theme plus some neutral and positive reviews, so its theme counts are not representative. That's why the bundled run takes counts from all 10,923 reviews and only quotes from the sample.
- `data/full_window_stats.json`: counts for all 10,923 reviews (ratings, themes, weekly volume, charge sub-types).
- `data/fee_facts.json`: the 6 fee bullets, each with its sources.
- You can upload any CSV with a `text` or `review` column. The app keeps the last 12 weeks counted back from the newest review.

## Sources

| # | Source | Used for |
|---|---|---|
| S1 | [Groww on Google Play](https://play.google.com/store/apps/details?id=com.nextbillion.groww) | Input reviews |
| S2 | [Groww pricing: stocks](https://groww.in/pricing/stocks) | Brokerage, DP charge, STT, stamp duty, GST (official link 1) |
| S3 | [NSE: Basic FAQs on Secondary Market](https://nsearchives.nseindia.com/web/sites/default/files/2023-02/Basic%20FAQs%20on%20Secondary%20Market.pdf) | Tariff sheet, contract note within 24 hours (official link 2) |
| S4 | [Groww Help: charges in the report](https://groww.in/help/brokerage-and-taxes/charges-for-delivery/what-are-the-different-charges-mentioned-in-the-report) | Cross-check of DP and brokerage rules |
| S5 | [Groww Help: charge for buy order (delivery)](https://groww.in/help/stocks,-f&o,-ipo-&-mtf/sx-pricing/what-is-the-charge-for-buy-order-delivery) | GST not charged on STT or stamp duty |

All checked on 4 Dec 2026.

## Known limits

- Theme rules are keyword based. They miss sarcasm and some Hinglish, and one review can sit in two themes.
- Play Store reviews skew to people who are very happy or very upset. They show what hurts, not how many users it hurts.
- Fees change. The explainer is only as current as its "Last checked" date, so the fact file needs a quick re-check each week.
- Gemini's free tier has a per-minute limit. When it is busy the app falls back to rule-based wording and says so on screen.

This is a student project. It is not affiliated with Groww and is not investment advice.
