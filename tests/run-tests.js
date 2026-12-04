// Run: npm test   (no network, no API key needed)
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { parseCSV, readReviews } from '../lib/csv.js';
import { maskPII } from '../lib/pii.js';
import { THEMES, themesFor, countThemes, rankThemes } from '../lib/themes.js';
import { sentences, quoteIsVerbatim } from '../lib/analyze.js';
import { runPipeline, lastTwelveWeeks, SAMPLE_CSV, FULL_STATS } from '../lib/pipeline.js';
import { countWords, SOURCES, FEE_FACTS } from '../lib/pulse.js';
import { checkModelOutput } from '../lib/llm.js';
import { handleMessage, handlePayload } from '../lib/mcp.js';
import { issueToken, verifyToken } from '../lib/approval.js';
import { docEntryFrom, emailArgsFrom } from '../lib/actions.js';

let pass = 0, fail = 0;
const t = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log(`FAIL ${name} ${extra}`); } };
const section = s => console.log(`- ${s}`);
delete process.env.GEMINI_API_KEY;
delete process.env.APPS_SCRIPT_URL;
delete process.env.APPS_SCRIPT_SECRET;

section('CSV reader and PII masking');
{
  const rows = parseCSV('a,b\n"x, y","he said ""hi""\nnext line"\n');
  t('quoted comma', rows[1][0] === 'x, y');
  t('escaped quote + newline', rows[1][1] === 'he said "hi"\nnext line');
  const r = readReviews('Score,Content,At\n5,"Great app, easy",2026-11-01\n1,bad,2026-11-02\n');
  t('column aliases', r.length === 2 && r[0].rating === 5 && r[0].text === 'Great app, easy' && r[0].date === '2026-11-01');
  let threw = false; try { readReviews('foo,bar\n1,2\n'); } catch { threw = true; }
  t('missing text column rejected', threw);
  const m = maskPII('mail me at a.b@gmail.com or 9876543210, PAN ABCDE1234F, see https://x.y/z');
  t('email masked', m.includes('[email]') && !m.includes('gmail'));
  t('phone masked', m.includes('[phone]') && !m.includes('9876543210'));
  t('PAN masked', m.includes('[pan]'));
  t('link masked', m.includes('[link]'));
  t('normal numbers kept', maskPII('lost ₹500 in 3 days').includes('₹500'));
}

section('Sample CSV');
const sample = readReviews(SAMPLE_CSV);
{
  t('185 reviews in sample', sample.length === 185, sample.length);
  t('all in 12-week window', sample.every(r => r.date >= FULL_STATS.window.from && r.date <= FULL_STATS.window.to));
  t('ratings 1-5', sample.every(r => r.rating >= 1 && r.rating <= 5));
  t('no reviewer name column', !/name|user/i.test(SAMPLE_CSV.split('\n')[0]));
  t('no emails or phone numbers in text', sample.every(r => maskPII(r.text) === r.text));
  t('public copy matches data copy', readFileSync(new URL('../public/reviews_sample.csv', import.meta.url), 'utf8') === SAMPLE_CSV);
  t('bundled data matches data/ files', readFileSync(new URL('../data/reviews_sample.csv', import.meta.url), 'utf8') === SAMPLE_CSV
    && JSON.stringify(JSON.parse(readFileSync(new URL('../data/full_window_stats.json', import.meta.url), 'utf8'))) === JSON.stringify(FULL_STATS)
    && JSON.stringify(JSON.parse(readFileSync(new URL('../data/fee_facts.json', import.meta.url), 'utf8'))) === JSON.stringify(FEE_FACTS));
  t('unique review ids', new Set(sample.map(r => r.review_id)).size === sample.length);
}

section('Themes');
{
  t('max 5 themes', THEMES.length <= 5);
  t('short reviews skipped', themesFor('bad app').length === 0);
  t('freeze -> app_reliability', themesFor('the app freezes every morning when market opens').includes('app_reliability'));
  t('support -> customer_support', themesFor('customer care never replied to my ticket').includes('customer_support'));
  t('brokerage -> charges', themesFor('brokerage on every sell order is too high for me').includes('charges'));
  t('withdraw -> money_movement', themesFor('my withdrawal is pending for four days now').includes('money_movement'));
  const ranked = rankThemes(countThemes(sample));
  t('ranking works on sample', ranked.length >= 3 && ranked[0].neg >= ranked[1].neg);
  t('full-window stats have all themes', THEMES.every(x => FULL_STATS.themes[x.id]));
  const st = FULL_STATS;
  t('stats add up', [1, 2, 3, 4, 5].reduce((a, k) => a + st.rating_counts[k], 0) === st.reviews_in_window);
  t('weekly volumes add up', Object.entries(st.weekly_volume).filter(([k]) => k !== 'note').reduce((a, [, v]) => a + v[0], 0) === st.reviews_in_window);
  t('sentence split keeps text', sentences('One. Two!  Three?').join(' ') === 'One. Two! Three?');
}

section('Pipeline on bundled data');
const r = await runPipeline({ useLLM: false, date: '2026-12-04' });
{
  t('top 3 themes', r.top_themes.length === 3);
  t('top 3 order', r.top_themes.map(x => x.id).join() === 'app_reliability,customer_support,charges', r.top_themes.map(x => x.id).join());
  t('5 themes reported', r.themes.length === 5);
  t('3 quotes', r.quotes.length === 3);
  t('quotes verbatim', r.quotes.every(q => quoteIsVerbatim(q, sample)));
  t('quotes from different reviews', new Set(r.quotes.map(q => q.review_id)).size === 3);
  t('one quote per top theme', r.quotes.map(q => q.theme).join() === r.top_themes.map(x => x.id).join());
  t('pulse <= 250 words', r.weekly_pulse_words <= 250 && countWords(r.weekly_pulse) === r.weekly_pulse_words, r.weekly_pulse_words);
  for (const h of ['## Top themes', '## What users said', '## Key observation', '## Action ideas']) t(`pulse has ${h}`, r.weekly_pulse.includes(h));
  t('3 action ideas', (r.weekly_pulse.split('## Action ideas')[1].match(/^\d+\. /gm) || []).length === 3);
  t('quotes appear in pulse', r.quotes.every(q => r.weekly_pulse.includes(q.text)));
  t('numbers match stats', r.weekly_pulse.includes('10,923') && r.weekly_pulse.includes('(227)') && r.weekly_pulse.includes('(211)') && r.weekly_pulse.includes('(142)'));
  t('no em dash or semicolon in pulse', !/[—;]/.test(r.weekly_pulse));
  t('fee issue found', r.identified_fee_issue.id === 'stock_trade_charges' && r.identified_fee_issue.charge_reviews === 248);
  t('charges quote is about the fee confusion', /charges|deduct/i.test(r.quotes.find(q => q.theme === 'charges').text));
  t('<= 6 fee bullets', r.explanation_bullets.length >= 1 && r.explanation_bullets.length <= 6);
  t('2 official source links', r.source_links.length === 2 && r.source_links.every(u => /^https:\/\/(groww\.in|nsearchives\.nseindia\.com)\//.test(u)));
  t('last checked line', /Last checked: \d{1,2} [A-Z][a-z]{2} \d{4}/.test(r.fee_explainer_markdown));
  t('fee explainer neutral', !/\b(should invest|recommend|best|cheapest|avoid)\b/i.test(r.explanation_bullets.join(' ')));
  t('email subject format', r.email_subject === 'Weekly Product Pulse + Customer Clarification — 4 Dec 2026');
  t('writer is rules without key', r.writer === 'rules');
}

section('Fee facts and sources');
{
  t('4 to 6 sources', SOURCES.length >= 4 && SOURCES.length <= 6);
  t('every bullet cites known sources', FEE_FACTS.bullets.every(b => b.sources.length && b.sources.every(id => SOURCES.some(s => s.id === id))));
  t('DP example arithmetic', Math.abs((16.5 + 3.5) * 1.18 - 23.6) < 1e-9 && FEE_FACTS.bullets[4].text.includes('₹23.60'));
  t('explainer uses 2 sources', FEE_FACTS.explainer_sources.length === 2);
}

section('Upload mode');
{
  const r2 = await runPipeline({ csvText: SAMPLE_CSV, useLLM: false, date: '2026-12-04' });
  t('upload runs', r2.dataset.source === 'upload' && r2.dataset.total === 185);
  t('upload top 3', r2.top_themes.length === 3);
  t('upload quotes verbatim', r2.quotes.every(q => quoteIsVerbatim(q, sample)));
  t('upload pulse <= 250 words', r2.weekly_pulse_words <= 250, r2.weekly_pulse_words);
  const old = 'review_id,date,rating,text\nX1,2026-01-01,1,"very old review about slow app and lag"\n' + SAMPLE_CSV.split('\n').slice(1).join('\n');
  const w = lastTwelveWeeks(readReviews(old));
  t('12-week window drops old rows', !w.reviews.some(x => x.review_id === 'X1') && w.to === '2026-12-03');
  let threw = false; try { await runPipeline({ csvText: 'text\nok\n', useLLM: false }); } catch { threw = true; }
  t('too few reviews rejected', threw);
}

section('LLM output checks');
{
  const ctx = { meta: { total: 10923, from: '2026-09-11', to: '2026-12-03', avg: 4.43, neg: 1253, negText: 937, top3Neg: 488 }, top: r.top_themes.map(x => ({ ...x, gist: 'x' })), candidates: {} };
  for (const x of ctx.top) ctx.candidates[x.id] = [{ review_id: r.quotes.find(q => q.theme === x.id).review_id, rating: 1, thumbs_up: 1, text: 'q' }];
  const good = {
    theme_lines: ctx.top.map(x => ({ theme_id: x.id, line: 'users report problems here' })),
    quote_choice: ctx.top.map(x => ({ theme_id: x.id, review_id: ctx.candidates[x.id][0].review_id })),
    observation: '488 of 937 low-rated reviews fall in these themes.',
    actions: ['Fix the freezes first.', 'Add reply times to tickets.', 'Show all charges before a sell.'],
  };
  t('good output accepted', checkModelOutput(good, ctx).ok, checkModelOutput(good, ctx).problems.join());
  t('invented number rejected', !checkModelOutput({ ...good, observation: '72% of users are angry.' }, ctx).ok);
  t('quote outside candidates rejected', !checkModelOutput({ ...good, quote_choice: [{ theme_id: ctx.top[0].id, review_id: 'R999' }] }, ctx).ok);
  t('long line rejected', !checkModelOutput({ ...good, theme_lines: ctx.top.map(x => ({ theme_id: x.id, line: 'word '.repeat(20) })) }, ctx).ok);
  t('em dash rejected', !checkModelOutput({ ...good, actions: ['Fix this — now.', 'b c', 'd e'] }, ctx).ok);
  t('two actions rejected', !checkModelOutput({ ...good, actions: good.actions.slice(0, 2) }, ctx).ok);

  process.env.GEMINI_API_KEY = 'test-key';
  const fake = async () => ({ ...good, model: 'fake-model' });
  const r3 = await runPipeline({ useLLM: true, date: '2026-12-04', llm: fake });
  t('valid model output used', r3.writer === 'gemini (fake-model)' && r3.weekly_pulse.includes('Show all charges before a sell.'));
  const bad = async () => ({ ...good, observation: 'Ratings fell 40% this week.', model: 'fake-model' });
  const r4 = await runPipeline({ useLLM: true, date: '2026-12-04', llm: bad });
  t('invalid model output falls back', r4.writer.startsWith('rules (model answer rejected'));
  const down = async () => { throw new Error('HTTP 429 quota'); };
  const r5 = await runPipeline({ useLLM: true, date: '2026-12-04', llm: down });
  t('model failure falls back', r5.writer.startsWith('rules (model unavailable') && r5.weekly_pulse_words <= 250);
  delete process.env.GEMINI_API_KEY;
}

section('Approval tokens');
{
  const args = { a: 1, b: ['x'] };
  const tok = issueToken('append_to_doc', args, 1000);
  t('token verifies', verifyToken('append_to_doc', { b: ['x'], a: 1 }, tok, 2000).ok);
  t('changed args rejected', !verifyToken('append_to_doc', { a: 2, b: ['x'] }, tok, 2000).ok);
  t('other tool rejected', !verifyToken('create_email_draft', args, tok, 2000).ok);
  t('expired rejected', !verifyToken('append_to_doc', args, tok, 1000 + 31 * 60 * 1000).ok);
  t('garbage rejected', !verifyToken('append_to_doc', args, 'abc').ok);
}

section('MCP protocol');
{
  const init = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  t('initialize', init.result.serverInfo.name === 'groww-review-pulse' && init.result.capabilities.tools);
  t('initialized notification has no reply', (await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' })) === null);
  const list = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  t('3 tools listed', list.result.tools.map(x => x.name).join() === 'analyze_reviews,append_to_doc,create_email_draft');
  t('tools have input schemas', list.result.tools.every(x => x.inputSchema?.type === 'object'));
  t('unknown method error', (await handleMessage({ jsonrpc: '2.0', id: 3, method: 'nope' })).error.code === -32601);
  t('invalid request error', (await handleMessage({ id: 4 })).error.code === -32600);
  t('unknown tool error', (await handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'send_email', arguments: {} } })).error.code === -32602);
  const batch = await handlePayload([{ jsonrpc: '2.0', id: 6, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]);
  t('batch', Array.isArray(batch) && batch.length === 1 && batch[0].id === 6);

  const an = (await handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'analyze_reviews', arguments: { use_llm: false } } })).result;
  t('analyze_reviews returns structured result', an.structuredContent.top_themes.length === 3 && an.content[0].type === 'text');

  const entry = docEntryFrom(an.structuredContent);
  t('doc entry has brief fields', ['date', 'top_themes', 'weekly_pulse', 'identified_fee_issue', 'explanation_bullets', 'source_links'].every(k => k in entry));
  const call = (name, args, id = 10) => handleMessage({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }).then(x => x.result);

  const p1 = await call('append_to_doc', entry);
  t('first call asks for approval', p1.structuredContent.status === 'approval_required' && p1.structuredContent.approval_token);
  t('preview equals entry', JSON.stringify(p1.structuredContent.preview) === JSON.stringify(entry));
  const bad = await call('append_to_doc', { ...entry, approval_token: 'x.y' });
  t('bad token refused', bad.isError && /Not approved/.test(bad.content[0].text));
  const swapped = await call('append_to_doc', { ...entry, weekly_pulse: entry.weekly_pulse + ' extra', approval_token: p1.structuredContent.approval_token });
  t('token for different content refused', swapped.isError);
  const p2 = await call('append_to_doc', { ...entry, approval_token: p1.structuredContent.approval_token });
  t('approved call runs (demo mode)', p2.structuredContent.status === 'demo' && p2.structuredContent.result.would_append.date === '2026-12-04');

  const invalid = await call('append_to_doc', { ...entry, explanation_bullets: Array(7).fill('x') });
  t('7 bullets rejected', invalid.isError);
  const tooLong = await call('append_to_doc', { ...entry, weekly_pulse: 'word '.repeat(260) });
  t('long pulse rejected', tooLong.isError);
  const oneLink = await call('append_to_doc', { ...entry, source_links: ['https://groww.in/pricing/stocks'] });
  t('one source link rejected', oneLink.isError);

  const mail = emailArgsFrom(an.structuredContent);
  const m1 = await call('create_email_draft', mail);
  t('email preview', m1.structuredContent.status === 'approval_required' && m1.structuredContent.preview.subject.startsWith('Weekly Product Pulse + Customer Clarification — '));
  t('email body has pulse and fee snippet', m1.structuredContent.preview.body_text.includes('## Key observation') && m1.structuredContent.preview.body_text.includes('Last checked:'));
  t('email html escapes', !/<script/i.test(m1.structuredContent.preview.body_html));
  const wrongSubject = await call('create_email_draft', { ...mail, subject: 'Hello' });
  t('wrong subject rejected', wrongSubject.isError);
  const badTo = await call('create_email_draft', { ...mail, to: 'a@b.com, c@d.com' });
  t('multiple recipients rejected', badTo.isError);
}

section('Google Apps Script calls (mock server)');
{
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const j = JSON.parse(body);
    calls.push(j);
    res.setHeader('content-type', 'application/json');
    if (j.secret !== 'shh') return res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
    if (j.action === 'append_doc') return res.end(JSON.stringify({ ok: true, doc_url: 'https://docs.google.com/document/d/TEST/edit' }));
    if (j.action === 'create_draft') return res.end(JSON.stringify({ ok: true, draft_id: 'r-123', to: 'me@example.com', gmail_url: 'https://mail.google.com/mail/u/0/#drafts' }));
    res.end(JSON.stringify({ ok: false, error: 'unknown action' }));
  });
  await new Promise(ok => server.listen(0, ok));
  process.env.APPS_SCRIPT_URL = `http://127.0.0.1:${server.address().port}/exec`;
  process.env.APPS_SCRIPT_SECRET = 'shh';
  const call = (name, args) => handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(x => x.result);

  const entry = docEntryFrom(r);
  const p = await call('append_to_doc', entry);
  t('preview does not call Google', calls.length === 0 && p.structuredContent.connected === true);
  const done = await call('append_to_doc', { ...entry, approval_token: p.structuredContent.approval_token });
  t('approved append calls Google once', calls.length === 1 && calls[0].action === 'append_doc' && done.structuredContent.status === 'done');
  t('payload has brief fields', ['date', 'top_themes', 'weekly_pulse', 'identified_fee_issue', 'explanation_bullets', 'source_links'].every(k => k in calls[0].payload));
  t('doc url returned', done.content[0].text.includes('docs.google.com'));

  const mail = emailArgsFrom(r);
  const mp = await call('create_email_draft', mail);
  t('email preview does not call Google', calls.length === 1);
  const md = await call('create_email_draft', { ...mail, approval_token: mp.structuredContent.approval_token });
  t('approved draft calls Google once', calls.length === 2 && calls[1].action === 'create_draft' && /draft saved \(not sent\)/i.test(md.content[0].text));
  t('draft payload has subject and both bodies', calls[1].payload.subject === mail.subject && calls[1].payload.body_text && calls[1].payload.body_html);

  process.env.APPS_SCRIPT_SECRET = 'wrong';
  const p3 = await call('append_to_doc', entry);
  const f3 = await call('append_to_doc', { ...entry, approval_token: p3.structuredContent.approval_token });
  t('Google error reported', f3.isError && /unauthorized/.test(f3.content[0].text));
  server.close();
  delete process.env.APPS_SCRIPT_URL; delete process.env.APPS_SCRIPT_SECRET;
}

section('Saved outputs in docs/');
{
  const pulse = readFileSync(new URL('../docs/weekly_pulse.md', import.meta.url), 'utf8');
  t('saved pulse <= 250 words', countWords(pulse) <= 250);
  const quoted = [...pulse.matchAll(/^> "(.+)" \(/gm)].map(m => m[1]);
  t('saved pulse has 3 quotes', quoted.length === 3);
  t('saved quotes exist in CSV', quoted.every(q => sample.some(s => s.text.includes(q))));
  const entry = JSON.parse(readFileSync(new URL('../docs/doc_entry.json', import.meta.url), 'utf8'));
  t('saved doc entry fields', Object.keys(entry).join() === 'date,top_themes,weekly_pulse,identified_fee_issue,explanation_bullets,source_links');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
