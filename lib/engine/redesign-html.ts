function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Turns the model's raw reply into the document that gets stored: strips a
 * stray code fence, rejects anything that is not a complete page, and makes
 * sure the page says it is a concept (content rule 7) even if the model left
 * that line out.
 */
export function finalizeRedesignHtml(rawText: string, businessName: string): string {
  const text = rawText
    .trim()
    .replace(/^```(?:html)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!/^<!doctype html/i.test(text) && !/^<html/i.test(text)) {
    throw new Error("Redesign output doesn't look like a complete HTML document");
  }
  if (!/<\/html>\s*$/i.test(text)) {
    throw new Error("Redesign output is incomplete — the page never closes");
  }
  if (/concept mockup/i.test(text)) return text;

  const label = `<p style="margin:0;padding:12px 16px;text-align:center;font:12px/1.5 system-ui,sans-serif;color:#555;background:#f4f4f5">Concept mockup — not ${escapeHtml(businessName)}'s live site.</p>`;
  return /<\/body>/i.test(text)
    ? text.replace(/<\/body>(?![\s\S]*<\/body>)/i, `${label}</body>`)
    : text.replace(/<\/html>\s*$/i, `${label}</html>`);
}
