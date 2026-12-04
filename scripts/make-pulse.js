// Writes this week's outputs to docs/ so they can be read on GitHub without running the app.
//   node scripts/make-pulse.js            (rule-based wording)
//   GEMINI_API_KEY=... node scripts/make-pulse.js
import { writeFile, mkdir } from 'node:fs/promises';
import { runPipeline } from '../lib/pipeline.js';
import { docEntryFrom, emailArgsFrom, composeEmail } from '../lib/actions.js';

const date = process.argv[2];
const r = await runPipeline({ date, useLLM: Boolean(process.env.GEMINI_API_KEY) });
const out = new URL('../docs/', import.meta.url);
await mkdir(out, { recursive: true });

await writeFile(new URL('weekly_pulse.md', out), r.weekly_pulse + '\n');
await writeFile(new URL('fee_explainer.md', out), r.fee_explainer_markdown + '\n');

const entry = docEntryFrom(r);
await writeFile(new URL('doc_entry.json', out), JSON.stringify(entry, null, 2) + '\n');

const mail = composeEmail(emailArgsFrom(r));
await writeFile(new URL('email_draft.txt', out), `Subject: ${mail.subject}\nTo: (my own Gmail address)\n\n${mail.body_text}\n`);

const analysis = { date: r.date, dataset: r.dataset, themes: r.themes, top_themes: r.top_themes, quotes: r.quotes, identified_fee_issue: r.identified_fee_issue, weekly_pulse_words: r.weekly_pulse_words, writer: r.writer };
await writeFile(new URL('analysis.json', out), JSON.stringify(analysis, null, 2) + '\n');

console.log(`Pulse: ${r.weekly_pulse_words} words (${r.writer}). Fee bullets: ${r.explanation_bullets.length}. Files written to docs/.`);
