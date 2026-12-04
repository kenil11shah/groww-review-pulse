// Masks personal details before any review text is analysed, sent to the LLM or written anywhere.
export function maskPII(text) {
  return String(text || '')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/(\+?91[\s-]?)?\b[6-9]\d{9}\b/g, '[phone]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[pan]')
    .replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, '[number]')
    .replace(/\b\d{11,}\b/g, '[number]');
}
