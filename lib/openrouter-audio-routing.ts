/**
 * Speech synthesis uses POST /api/v1/audio/speech.
 * Generative audio (music, conversational audio) stays on chat completions.
 * The choice follows the output modality, not a substring of the model id.
 */
export { routeForOutputModality as modelRouteForOutputModality } from "@/lib/openrouter-speech";

export function modelUsesDedicatedSpeechApi(outputModality: string | null | undefined): boolean {
  return outputModality === "speech";
}
