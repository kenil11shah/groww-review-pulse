/**
 * Google Apps Script web app: the "hands" behind the MCP tools.
 * It does two things only, and only when the request carries the shared secret:
 *   append_doc    append one dated entry to your Google Doc
 *   create_draft  save a Gmail draft (GmailApp.createDraft never sends)
 *
 * Setup (details in README):
 *   1. Project Settings > Script properties:
 *        SECRET = a long random string (same value as APPS_SCRIPT_SECRET on Vercel)
 *        DOC_ID = the id in your Google Doc URL (docs.google.com/document/d/<DOC_ID>/edit)
 *        DRAFT_TO = (optional) default recipient for drafts; empty = your own address
 *   2. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *   3. Copy the web app URL into APPS_SCRIPT_URL on Vercel.
 */

function doPost(e) {
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var props = PropertiesService.getScriptProperties();
    var secret = props.getProperty('SECRET');
    if (!secret || req.secret !== secret) return json_({ ok: false, error: 'unauthorized' });

    if (req.action === 'append_doc') return json_(appendDoc_(req.payload || {}, props));
    if (req.action === 'create_draft') return json_(createDraft_(req.payload || {}, props));
    if (req.action === 'ping') return json_({ ok: true, doc: !!props.getProperty('DOC_ID') });
    return json_({ ok: false, error: 'unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: 'groww-review-pulse apps script', note: 'POST only' });
}

function appendDoc_(p, props) {
  var docId = props.getProperty('DOC_ID');
  if (!docId) return { ok: false, error: 'DOC_ID script property is not set' };
  var doc = DocumentApp.openById(docId);
  var body = doc.getBody();
  var H = DocumentApp.ParagraphHeading;

  body.appendHorizontalRule();
  body.appendParagraph('Weekly Product Pulse entry: ' + p.date).setHeading(H.HEADING2);

  label_(body, 'date');
  para_(body, String(p.date));

  label_(body, 'top_themes');
  (p.top_themes || []).forEach(function (t) { body.appendListItem(String(t)).setHeading(H.NORMAL).setGlyphType(DocumentApp.GlyphType.NUMBER); });

  label_(body, 'weekly_pulse');
  String(p.weekly_pulse || '').split('\n').forEach(function (line) {
    if (!line.trim()) return;
    var clean = line.replace(/\*\*/g, '');
    if (/^# /.test(clean)) para_(body, clean.slice(2)).setBold(true);
    else if (/^## /.test(clean)) para_(body, clean.slice(3)).setBold(true);
    else if (/^> /.test(clean)) para_(body, clean.slice(2)).setItalic(true).setIndentStart(18);
    else para_(body, clean);
  });

  label_(body, 'identified_fee_issue');
  para_(body, String(p.identified_fee_issue || ''));

  label_(body, 'explanation_bullets');
  (p.explanation_bullets || []).forEach(function (b) { body.appendListItem(String(b)).setHeading(H.NORMAL).setGlyphType(DocumentApp.GlyphType.BULLET); });

  label_(body, 'source_links');
  (p.source_links || []).forEach(function (u) {
    var item = body.appendListItem(String(u)).setHeading(H.NORMAL).setGlyphType(DocumentApp.GlyphType.BULLET);
    item.editAsText().setLinkUrl(String(u));
  });

  doc.saveAndClose();
  return { ok: true, doc_url: 'https://docs.google.com/document/d/' + docId + '/edit', appended_at: new Date().toISOString() };
}

function para_(body, text) {
  var p = body.appendParagraph(text).setHeading(DocumentApp.ParagraphHeading.NORMAL);
  p.setBold(false).setItalic(false).setIndentStart(0);
  return p;
}

function label_(body, name) {
  body.appendParagraph(name).setHeading(DocumentApp.ParagraphHeading.HEADING4);
}

function createDraft_(p, props) {
  var to = p.to || props.getProperty('DRAFT_TO') || Session.getEffectiveUser().getEmail();
  if (!p.subject || !p.body_text) return { ok: false, error: 'subject and body_text are required' };
  var draft = GmailApp.createDraft(to, p.subject, p.body_text, { htmlBody: p.body_html || undefined });
  return { ok: true, draft_id: draft.getId(), to: to, subject: p.subject, gmail_url: 'https://mail.google.com/mail/u/0/#drafts' };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Run this once from the editor to grant Docs + Gmail permissions and check the setup. */
function testSetup() {
  var props = PropertiesService.getScriptProperties();
  Logger.log('SECRET set: ' + !!props.getProperty('SECRET'));
  Logger.log('DOC_ID set: ' + !!props.getProperty('DOC_ID'));
  if (props.getProperty('DOC_ID')) Logger.log('Doc title: ' + DocumentApp.openById(props.getProperty('DOC_ID')).getName());
  Logger.log('Drafts in Gmail: ' + GmailApp.getDrafts().length);
}
