import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";

import { getEnv } from "../core/config/env.js";
import type { ContentAnalysisRecord, PostAnalysisResult } from "../core/types/domain.js";

const analysisSchema = z.object({
  hookPrimary: z.string(),
  hookPattern: z.string(),
  contentGoal: z.string(),
  offer: z.string(),
  offerPresent: z.boolean(),
  offerType: z.string(),
  audience: z.string(),
  audienceSegment: z.string(),
  format: z.string(),
  formatDetail: z.string(),
  ctaPrimary: z.string(),
  ctaStrength: z.string(),
  categoryTopic: z.string(),
  creatorPresence: z.string(),
  visualStyle: z.string(),
  productionStyle: z.string(),
  trustSignal: z.string(),
  claimTypes: z.array(z.string()),
  notableVisuals: z.array(z.string()),
  whyItMightWork: z.string(),
  risksOrLimitations: z.string(),
  ideaReuseAngles: z.array(z.string()),
  benchmarkTags: z.array(z.string()),
  confidence: z.number().nullable(),
  summary: z.string()
});

function normalizeArray(values: string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function normalizeString(value: string): string {
  return value.trim();
}

export async function analyzePostWithAi(input: { shortcode: string; caption: string | null; mediaUrl: string | null }): Promise<{ result: PostAnalysisResult; record: ContentAnalysisRecord } | null> {
  const env = getEnv();
  if (!env.OPENAI_API_KEY || !input.mediaUrl) {
    return null;
  }

  const client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  const response = await client.responses.parse({
    model: env.OPENAI_MODEL,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: [
              "Analyze this Instagram post for a marketer comparing one owner account against benchmark accounts.",
              "Return structured post intelligence that helps answer:",
              "1. What hook is being used?",
              "2. What is the content trying to achieve?",
              "3. What audience is it for?",
              "4. What CTA or offer pattern is present?",
              "5. Why might this post perform?",
              "6. How can a marketer reuse the idea?",
              "Use concrete, non-generic language. Keep fields concise but specific."
            ].join("\n")
          },
          {
            type: "input_image",
            image_url: input.mediaUrl,
            detail: "low"
          },
          {
            type: "input_text",
            text: `Caption: ${input.caption ?? ""}`
          }
        ]
      }
    ],
    text: {
      format: zodTextFormat(analysisSchema, "instagram_post_intelligence")
    }
  });

  const parsed = response.output_parsed;
  if (!parsed) {
    return null;
  }

  const result: PostAnalysisResult = {
    hookPrimary: normalizeString(parsed.hookPrimary),
    hookPattern: normalizeString(parsed.hookPattern),
    contentGoal: normalizeString(parsed.contentGoal),
    offer: normalizeString(parsed.offer),
    offerPresent: parsed.offerPresent,
    offerType: normalizeString(parsed.offerType),
    audience: normalizeString(parsed.audience),
    audienceSegment: normalizeString(parsed.audienceSegment),
    format: normalizeString(parsed.format),
    formatDetail: normalizeString(parsed.formatDetail),
    ctaPrimary: normalizeString(parsed.ctaPrimary),
    ctaStrength: normalizeString(parsed.ctaStrength),
    categoryTopic: normalizeString(parsed.categoryTopic),
    creatorPresence: normalizeString(parsed.creatorPresence),
    visualStyle: normalizeString(parsed.visualStyle),
    productionStyle: normalizeString(parsed.productionStyle),
    trustSignal: normalizeString(parsed.trustSignal),
    claimTypes: normalizeArray(parsed.claimTypes),
    notableVisuals: normalizeArray(parsed.notableVisuals),
    whyItMightWork: normalizeString(parsed.whyItMightWork),
    risksOrLimitations: normalizeString(parsed.risksOrLimitations),
    ideaReuseAngles: normalizeArray(parsed.ideaReuseAngles),
    benchmarkTags: normalizeArray(parsed.benchmarkTags),
    confidence: parsed.confidence,
    summary: normalizeString(parsed.summary)
  };

  const analyzedAt = new Date().toISOString();
  return {
    result,
    record: {
      shortcode: input.shortcode,
      analysisVersion: "v2",
      model: env.OPENAI_MODEL,
      inputMediaStrategy: "thumbnail_or_primary_image_url",
      analysisJson: JSON.stringify(result),
      summary: result.summary,
      hook: result.hookPrimary,
      hookPattern: result.hookPattern,
      contentGoal: result.contentGoal,
      format: result.format,
      formatDetail: result.formatDetail,
      cta: result.ctaPrimary,
      ctaStrength: result.ctaStrength,
      offerPresent: result.offerPresent,
      offerType: result.offerType,
      categoryTopic: result.categoryTopic,
      audience: result.audience,
      audienceSegment: result.audienceSegment,
      creatorPresence: result.creatorPresence,
      visualStyle: result.visualStyle,
      productionStyle: result.productionStyle,
      trustSignal: result.trustSignal,
      claimTypesJson: JSON.stringify(result.claimTypes),
      whyItMightWork: result.whyItMightWork,
      risksOrLimitations: result.risksOrLimitations,
      ideaReuseAnglesJson: JSON.stringify(result.ideaReuseAngles),
      benchmarkTagsJson: JSON.stringify(result.benchmarkTags),
      notableVisualsJson: JSON.stringify(result.notableVisuals),
      confidence: result.confidence,
      analyzedAt
    }
  };
}
