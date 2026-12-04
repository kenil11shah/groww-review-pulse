// Front end: an MCP client in the browser. Every step is a JSON-RPC call to /api/mcp.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let rpcId = 0;
let state = { result: null, approvals: {} };

function log(dir, obj) {
  const el = $('#log');
  const line = `${dir === 'out' ? '>>' : '<<'} ${JSON.stringify(obj, (k, v) => (typeof v === 'string' && v.length > 400 ? v.slice(0, 400) + '...' : v), 2)}\n`;
  el.textContent = (line + el.textContent).slice(0, 60000);
}

async function rpc(method, params) {
  const msg = { jsonrpc: '2.0', id: ++rpcId, method, params };
  log('out', msg);
  const res = await fetch('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(msg) });
  const data = await res.json();
  log('in', data);
  if (data.error) throw new Error(data.error.message);
  return data.result;
}

const callTool = (name, args) => rpc('tools/call', { name, arguments: args });

function md(src) {
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  for (const line of String(src).split('\n')) {
    if (/^# /.test(line)) { close(); out.push(`<h1>${inline(line.slice(2))}</h1>`); }
    else if (/^## /.test(line)) { close(); out.push(`<h2>${inline(line.slice(3))}</h2>`); }
    else if (/^> /.test(line)) { close(); out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`); }
    else if (/^\d+\. /.test(line)) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(line.replace(/^\d+\. /, ''))}</li>`); }
    else if (/^- /.test(line)) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(line.slice(2))}</li>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('');
}

async function status() {
  try {
    const s = await fetch('/api/mcp').then(r => r.json());
    $('#chips').innerHTML = [
      `<span class="chip">MCP server: ${esc(s.server.name)} ${esc(s.server.version)}</span>`,
      `<span class="chip ${s.google_connected ? 'on' : 'off'}">Google Doc + Gmail: ${s.google_connected ? 'connected' : 'demo mode'}</span>`,
      `<span class="chip ${s.gemini_key_set ? 'on' : 'off'}">Gemini: ${s.gemini_key_set ? 'on' : 'off'}</span>`,
    ].join('');
    await rpc('initialize', { protocolVersion: s.protocolVersion, capabilities: {}, clientInfo: { name: 'review-pulse-web', version: '1.0.0' } });
    await rpc('tools/list', {});
  } catch (e) {
    $('#chips').innerHTML = `<span class="chip off">Server not reachable</span>`;
  }
}

async function run() {
  const btn = $('#run');
  btn.disabled = true; $('#runStatus').textContent = 'Running...';
  try {
    const args = { use_llm: $('#llm').checked };
    if (document.querySelector('input[name=src]:checked').value === 'upload') {
      const f = $('#file').files[0];
      if (!f) throw new Error('Choose a CSV file first.');
      args.csv_text = await f.text();
    }
    const res = await callTool('analyze_reviews', args);
    if (res.isError) throw new Error(res.content?.[0]?.text || 'Analysis failed');
    state.result = res.structuredContent;
    state.approvals = {};
    render(state.result);
    $('#runStatus').textContent = 'Done.';
  } catch (e) {
    $('#runStatus').innerHTML = `<span class="err">${esc(e.message)}</span>`;
  } finally { btn.disabled = false; }
}

function render(r) {
  $('#results').hidden = false;
  const d = r.dataset;
  $('#datasetLine').textContent = d.source === 'bundled'
    ? `${d.total.toLocaleString('en-IN')} reviews from ${d.from} to ${d.to}, average ${d.avg} stars, ${d.neg.toLocaleString('en-IN')} at 1-2 stars. Quotes from a ${d.sampleSize}-review sample.`
    : `${d.total} reviews from ${d.from} to ${d.to}, average ${d.avg} stars, ${d.neg} at 1-2 stars.`;
  const max = Math.max(...r.themes.map(t => t.neg), 1);
  const topIds = r.top_themes.map(t => t.id);
  const sorted = [...r.themes].sort((a, b) => b.neg - a.neg);
  $('#themeTable').innerHTML = '<tr><th>Theme</th><th>Reviews</th><th>1-2 star</th><th></th></tr>' + sorted.map(t => `
    <tr class="${topIds.includes(t.id) ? 'top' : ''}"><td>${esc(t.label)}${topIds.includes(t.id) ? `<span class="tag">Top ${topIds.indexOf(t.id) + 1}</span>` : ''}</td>
    <td>${t.reviews}</td><td>${t.neg}</td><td style="width:30%"><div class="bar"><i style="width:${(t.neg / max) * 100}%"></i></div></td></tr>`).join('');
  $('#quotes').innerHTML = r.quotes.map(q => `<blockquote>"${esc(q.text)}"<small>${q.rating} star${q.rating === 1 ? '' : 's'}, ${esc(q.date)}, review ${esc(q.review_id)}, theme: ${esc(r.top_themes.find(t => t.id === q.theme)?.label || q.theme)}</small></blockquote>`).join('');
  $('#pulse').innerHTML = md(r.weekly_pulse);
  const pc = $('#pulseCount'); pc.textContent = `${r.weekly_pulse_words} / ${r.limits.pulse_words} words`; pc.className = 'count' + (r.weekly_pulse_words > r.limits.pulse_words ? ' bad' : '');
  $('#writer').textContent = `Wording: ${r.writer}`;
  $('#feeIssue').textContent = r.identified_fee_issue.summary;
  $('#fee').innerHTML = md(r.fee_explainer_markdown);
  $('#bulletCount').textContent = `${r.explanation_bullets.length} / ${r.limits.fee_bullets} bullets`;
  for (const id of ['act-doc', 'act-mail']) { const el = document.getElementById(id); el.className = 'action'; el.querySelector('.slot').innerHTML = ''; }
}

function argsFor(tool) {
  const r = state.result;
  if (tool === 'append_to_doc') {
    return {
      date: r.date,
      top_themes: r.top_themes.map(t => `${t.label} (${t.neg} low-rated reviews): ${t.summary}`),
      weekly_pulse: r.weekly_pulse,
      identified_fee_issue: `${r.identified_fee_issue.title}. ${r.identified_fee_issue.summary}`,
      explanation_bullets: r.explanation_bullets,
      source_links: r.source_links,
    };
  }
  return { to: '', subject: r.email_subject, weekly_pulse: r.weekly_pulse, fee_snippet: r.fee_explainer_markdown };
}

async function preview(tool, box) {
  const slot = box.querySelector('.slot');
  slot.innerHTML = '<span class="small muted">Asking the server for a preview...</span>';
  try {
    const args = argsFor(tool);
    const res = await callTool(tool, args);
    if (res.isError) throw new Error(res.content?.[0]?.text);
    const sc = res.structuredContent;
    state.approvals[tool] = { args, token: sc.approval_token };
    box.className = 'action pending';
    const p = sc.preview;
    const body = tool === 'append_to_doc'
      ? `<b>date</b><p>${esc(p.date)}</p><b>top_themes</b><ol>${p.top_themes.map(t => `<li>${esc(t)}</li>`).join('')}</ol><b>weekly_pulse</b><div class="md">${md(p.weekly_pulse)}</div><b>identified_fee_issue</b><p>${esc(p.identified_fee_issue)}</p><b>explanation_bullets</b><ul>${p.explanation_bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul><b>source_links</b><ul>${p.source_links.map(u => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></li>`).join('')}</ul>`
      : `<p><b>To:</b> ${esc(p.to || '(your own Gmail address)')}<br><b>Subject:</b> ${esc(p.subject)}</p><div style="border-top:1px solid #eee;padding-top:8px">${p.body_html}</div>`;
    slot.innerHTML = `
      <p class="small"><b>Approval needed.</b> Nothing has been written. ${sc.connected ? '' : '<br><span class="muted">Google is not connected on this deployment, so approving runs in demo mode.</span>'}</p>
      <div class="preview">${body}</div>
      <label class="gate"><input type="checkbox" class="ok"> I reviewed this content and approve this action</label>
      <div class="row"><button class="approve" disabled>${tool === 'append_to_doc' ? 'Approve and append' : 'Approve and save draft'}</button><button class="ghost cancel">Cancel</button></div>`;
    const ok = slot.querySelector('.ok'), ap = slot.querySelector('.approve');
    ok.onchange = () => { ap.disabled = !ok.checked; };
    ap.onclick = () => approve(tool, box);
    slot.querySelector('.cancel').onclick = () => { delete state.approvals[tool]; box.className = 'action'; slot.innerHTML = '<span class="small muted">Cancelled. Nothing was written.</span>'; };
  } catch (e) {
    slot.innerHTML = `<span class="err">${esc(e.message)}</span>`;
  }
}

async function approve(tool, box) {
  const slot = box.querySelector('.slot');
  const a = state.approvals[tool];
  if (!a) return;
  slot.querySelector('.approve').disabled = true;
  try {
    const res = await callTool(tool, { ...a.args, approval_token: a.token });
    if (res.isError) throw new Error(res.content?.[0]?.text);
    const out = res.structuredContent.result;
    box.className = 'action done';
    let html = `<p><b>${esc(res.content[0].text)}</b></p>`;
    if (out.doc_url) html += `<p><a href="${esc(out.doc_url)}" target="_blank" rel="noopener">Open the Google Doc</a></p>`;
    if (out.gmail_url) html += `<p><a href="${esc(out.gmail_url)}" target="_blank" rel="noopener">Open Gmail drafts</a> (to: ${esc(out.to)})</p>`;
    if (out.demo) html += `<p class="small muted">Set APPS_SCRIPT_URL and APPS_SCRIPT_SECRET on the server to write for real.</p>`;
    slot.innerHTML = html;
    delete state.approvals[tool];
  } catch (e) {
    slot.innerHTML += `<p class="err">${esc(e.message)}</p>`;
  }
}

$('#run').onclick = run;
document.querySelectorAll('.preview-btn').forEach(b => { b.onclick = () => preview(b.dataset.tool, b.closest('.action')); });
$('#file').onchange = () => { document.querySelector('input[name=src][value=upload]').checked = true; };
status();
