/**
 * Prompt templates for AI-generated marketing copy (contract 1.17.0). One fixed system voice + a
 * per-channel user prompt, so every post comes out in ARTPARK's tone. LinkedIn = engaging long-form;
 * Naukri/Indeed = a structured job description. The model returns PLAIN TEXT (not JSON) — it's copy the
 * HR pastes, so no parsing/schema is needed (unlike JD generation).
 */
import type { MarketingChannel } from '@artpark/shared-types';

/** The fields we feed the model about the role. */
export interface MarketingRoleFacts {
  title: string;
  team?: string | undefined;
  location?: string | undefined;
  workMode?: string | undefined;
  jobType?: string | undefined;
  experience?: string | undefined;
  summary?: string | undefined;
  about?: string | undefined;
  doing?: string[] | undefined;
  looking?: string[] | undefined;
  publicUrl: string;
}

export function marketingSystemPrompt(): string {
  return [
    'You are the talent-marketing writer for ARTPARK (AI & Robotics Technology Park at IISc Bangalore).',
    'You write crisp, credible recruiting posts — mission-driven, specific, never buzzword soup.',
    'Return ONLY the post text, ready to paste. No preamble, no markdown headers, no quotes around it.',
    'Always include the provided application link near the end.',
  ].join(' ');
}

const CHANNEL_BRIEF: Record<MarketingChannel, string> = {
  linkedin: [
    'Write a LinkedIn company-page post (roughly 120–200 words).',
    'Open with a hook about the mission/impact, then 3–4 short lines on the role and who fits,',
    'a light call to apply, and 3–5 relevant hashtags at the very end.',
    'Warm, human, first-person-plural ("We\'re hiring…"). Emoji sparingly (0–2).',
  ].join(' '),
  naukri: [
    'Write a Naukri.com job posting body: a short intro paragraph about ARTPARK and the role,',
    'then clear sections "Responsibilities:" and "Requirements:" as bullet lines (use "- " prefixes),',
    'then a one-line "How to apply:" with the link. Professional, scannable, keyword-rich for search.',
    'No hashtags.',
  ].join(' '),
  indeed: [
    'Write an Indeed job description: a concise intro, then "What you\'ll do:" and "What we\'re looking for:"',
    'as bullet lines (use "- " prefixes), then a short "About ARTPARK" line and "Apply:" with the link.',
    'Plain, professional, ATS-friendly. No hashtags, no emoji.',
  ].join(' '),
};

export function marketingUserPrompt(channel: MarketingChannel, facts: MarketingRoleFacts): string {
  const lines: string[] = [];
  lines.push(CHANNEL_BRIEF[channel]);
  lines.push('');
  lines.push('ROLE FACTS:');
  lines.push(`Title: ${facts.title}`);
  if (facts.team) lines.push(`Team: ${facts.team}`);
  if (facts.location) lines.push(`Location: ${facts.location}`);
  if (facts.workMode) lines.push(`Work mode: ${facts.workMode}`);
  if (facts.jobType) lines.push(`Employment type: ${facts.jobType}`);
  if (facts.experience) lines.push(`Experience: ${facts.experience}`);
  if (facts.summary) lines.push(`Summary: ${facts.summary}`);
  if (facts.about) lines.push(`About the role: ${facts.about}`);
  if (facts.doing?.length) lines.push(`Responsibilities: ${facts.doing.join('; ')}`);
  if (facts.looking?.length) lines.push(`Requirements: ${facts.looking.join('; ')}`);
  lines.push(`Application link: ${facts.publicUrl}`);
  return lines.join('\n');
}
