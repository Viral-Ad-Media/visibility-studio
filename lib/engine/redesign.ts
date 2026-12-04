import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropic, ENGINE_MODEL, estimateCost } from "./anthropic";
import { serviceDb as db } from "../db";
import type { Business } from "../shared";
import { finalizeRedesignHtml } from "./redesign-html";

// Ported verbatim (rules only, mechanics stripped) from
// .claude/skills/run-campaigns/SKILL.md's "Redesign mockups" section.
const SYSTEM_PROMPT = `You are creating a homepage redesign concept mockup for a local business, based on
a visibility audit already performed on their current site.

Ground every change in the business's own audit findings given below — visibility_issues,
website_improvements, homepage_headline, main_cta. This is a concept pitch, not a generic
template: if "no address/phone visible" was a finding, the mockup shows them prominently; if "no
clear CTA" was a finding, the mockup has an obvious one; if the finding was a broken/thin
homepage, the mockup demonstrates what a real one looks like for that category of business.

Hard rules:
- Write original copy — never lift the business's real photos or body text verbatim. Use clean
  CSS/typography-driven design instead of fabricated stock photography; the real business name,
  category, and phone are fine to use since they're factual and already public.
- Never invent customer testimonials or review quotes. If social proof is called for, use a
  generic pattern ("see our reviews on Google") rather than a fake named quote — a fabricated
  testimonial is a trust-destroying detail if the prospect ever notices.
- Include a small, unobtrusive footer line making clear this is a concept, not the live site —
  e.g. "Concept mockup — not [Business Name]'s live site."
- Design for the business's actual category — a barbershop and a roofing company should not look
  the same. Pick a palette and type pairing grounded in that category; no lorem ipsum, no generic
  stock-template look.
- Output a single self-contained HTML file: inline <style>, no external assets or CDN links,
  a complete <!DOCTYPE html><html><head> (with a <title>)<body> structure. It is served raw with
  no surrounding app chrome, so it must be a complete page on its own.

Respond with ONLY the raw HTML — no commentary, no markdown code fences, nothing before
<!DOCTYPE and nothing after the closing </html> tag.`;

// Room for a full page plus the model's thinking; the previous 8,192 ceiling
// sat right at the size of a typical mockup.
const REDESIGN_MAX_TOKENS = 20000;
const REDESIGN_TIMEOUT_MS = 240_000;

export async function generateRedesign(
  campaignBusinessId: number
): Promise<{ html: string; estimatedCostUsd: number }> {
  const business = (await db
    .prepare(
      `SELECT b.* FROM vis_businesses b
       JOIN vis_campaign_businesses cb ON cb.business_id = b.id
       WHERE cb.id = ?`
    )
    .get(campaignBusinessId)) as Business | undefined;
  if (!business) throw new Error(`campaign business ${campaignBusinessId} has no matching business row`);

  const anthropic = getAnthropic();
  const userPrompt = [
    `Business: ${business.name}`,
    `Category: ${business.category ?? "unknown"}`,
    `Location: ${business.location ?? "unknown"}`,
    `Phone: ${business.phone ?? "not available"}`,
    `Homepage headline: ${business.homepage_headline ?? "none found"}`,
    `Main CTA: ${business.main_cta ?? "none found"}`,
    `Visibility issues: ${business.visibility_issues ?? "none recorded"}`,
    `Website improvements: ${business.website_improvements ?? "none recorded"}`,
    "",
    "Create the redesign concept mockup now.",
  ].join("\n");

  // Streamed: a full page is a long generation, and a streamed request is not
  // held to the client's whole-response timeout the way a buffered one is.
  const response = await anthropic.messages
    .stream(
      {
        model: ENGINE_MODEL,
        max_tokens: REDESIGN_MAX_TOKENS,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userPrompt }],
      },
      { timeout: REDESIGN_TIMEOUT_MS },
    )
    .finalMessage();

  // A page cut off at the token ceiling loses its closing tags and the concept
  // label, so it is never saved as a finished mockup.
  if (response.stop_reason === "max_tokens") {
    throw new Error("Redesign was cut off before the page was complete");
  }

  const rawText = response.content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!rawText) throw new Error("Claude did not return any text content for the redesign");

  return {
    html: finalizeRedesignHtml(rawText, business.name),
    estimatedCostUsd: estimateCost(response.usage),
  };
}
