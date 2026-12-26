/** OpenRouter API origin. Override with OPENROUTER_API_BASE for local mocks. */
export function openRouterApiBase(): string {
  const raw = process.env.OPENROUTER_API_BASE?.trim();
  if (raw) return raw.replace(/\/$/, "");
  return "https://openrouter.ai/api";
}

export function openRouterApiUrl(path: string): string {
  const base = openRouterApiBase();
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}
