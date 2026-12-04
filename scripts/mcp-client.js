// Command-line MCP client: shows the same approval gate as the web page.
//   node scripts/mcp-client.js                      (talks to the local handler directly)
//   node scripts/mcp-client.js https://your-app.vercel.app/api/mcp
// Each write tool is previewed first. You type "yes" to approve, anything else to skip.
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { handlePayload } from '../lib/mcp.js';
import { docEntryFrom, emailArgsFrom } from '../lib/actions.js';

const url = process.argv[2];
let id = 0;
async function rpc(method, params) {
  const msg = { jsonrpc: '2.0', id: ++id, method, params };
  const res = url
    ? await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg) }).then(r => r.json())
    : await handlePayload(msg);
  if (res.error) throw new Error(res.error.message);
  return res.result;
}

const rl = readline.createInterface({ input: stdin, output: stdout });
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cli', version: '1.0.0' } });
console.log(`Connected to ${init.serverInfo.name} ${init.serverInfo.version} (${url || 'local'})`);
const { tools } = await rpc('tools/list', {});
console.log('Tools:', tools.map(t => t.name).join(', '));

const analysis = await rpc('tools/call', { name: 'analyze_reviews', arguments: {} });
const r = analysis.structuredContent;
console.log(`\n${r.weekly_pulse}\n\n${r.fee_explainer_markdown}\n`);

for (const [tool, args] of [['append_to_doc', docEntryFrom(r)], ['create_email_draft', emailArgsFrom(r)]]) {
  const first = await rpc('tools/call', { name: tool, arguments: args });
  if (first.isError) { console.log(first.content[0].text); continue; }
  const sc = first.structuredContent;
  console.log(`\n--- ${tool}: ${first.content[0].text}`);
  console.log(tool === 'append_to_doc' ? JSON.stringify(sc.preview, null, 2).slice(0, 1500) : `Subject: ${sc.preview.subject}\n\n${sc.preview.body_text.slice(0, 1500)}`);
  const answer = (await rl.question(`\nApprove ${tool}? Type "yes" to approve: `)).trim().toLowerCase();
  if (answer !== 'yes') { console.log('Skipped. Nothing was written.'); continue; }
  const second = await rpc('tools/call', { name: tool, arguments: { ...args, approval_token: sc.approval_token } });
  console.log(second.content[0].text);
}
rl.close();
