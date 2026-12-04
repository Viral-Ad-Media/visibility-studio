import { describe, expect, it } from "vitest";
import { finalizeRedesignHtml } from "../lib/engine/redesign-html";

const page = (body: string) =>
  `<!DOCTYPE html><html><head><title>t</title></head><body>${body}</body></html>`;

describe("finalizeRedesignHtml", () => {
  it("strips a stray code fence and keeps a page that already carries the concept label", () => {
    const html = page("<p>Concept mockup — not Acme's live site.</p>");
    expect(finalizeRedesignHtml("```html\n" + html + "\n```", "Acme")).toBe(html);
  });

  it("adds the concept label when the model left it out, escaping the business name", () => {
    const out = finalizeRedesignHtml(page("<h1>Hi</h1>"), `A&B <Plumbing>`);
    expect(out).toMatch(/Concept mockup — not A&amp;B &lt;Plumbing&gt;'s live site\.<\/p><\/body><\/html>$/);
    expect(out.match(/<\/body>/g)).toHaveLength(1);
  });

  it("rejects output that is not a complete page", () => {
    expect(() => finalizeRedesignHtml("Here is your page: <div></div>", "Acme")).toThrow(
      /complete HTML document/,
    );
    expect(() =>
      finalizeRedesignHtml("<!DOCTYPE html><html><body><h1>cut off", "Acme"),
    ).toThrow(/never closes/);
  });
});
