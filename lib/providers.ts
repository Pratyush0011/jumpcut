import "server-only";
import { generateText } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { ModelSpec } from "@/lib/models.config";
import type { ModelCall } from "@/lib/router";

const google = process.env.GOOGLE_GENERATIVE_AI_API_KEY ? createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY }) : null;
const openrouter = process.env.OPENROUTER_API_KEY ? createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY }) : null;

export const hasKey = (spec: ModelSpec) => (spec.provider === "google" ? !!google : !!openrouter);
export const anyKey = () => !!google || !!openrouter;

function model(spec: ModelSpec) {
  if (spec.provider === "google") return google!(spec.id);
  return openrouter!.chat(spec.id);
}

/** Real model call through the AI SDK. Images arrive as data: URLs (already downscaled client-side). */
export const callModel: ModelCall = async (spec, { system, prompt, images, audio, signal }) => {
  const content = [
    { type: "text" as const, text: prompt },
    ...images.map((url) => ({ type: "image" as const, image: url.split(",")[1], mediaType: url.slice(5, url.indexOf(";")) })),
    ...(audio ? [{ type: "file" as const, data: audio.split(",")[1], mediaType: "audio/wav" }] : []),
  ];
  const r = await generateText({
    model: model(spec),
    system,
    messages: [{ role: "user", content }],
    abortSignal: signal,
    maxRetries: 0, // the router owns retries/fallback
    temperature: 0.4,
  });
  return { text: r.text, inTokens: r.usage?.inputTokens ?? 0, outTokens: r.usage?.outputTokens ?? 0 };
};
