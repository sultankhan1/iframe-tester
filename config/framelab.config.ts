import type { FrameAncestorsVerdict, ParamRow, XFrameVerdict } from "@/types/framelab";

export const TOOL_NAME = "FrameLab";
export const TAGLINE = "iframe inspector & tester";
export const GITHUB_URL = "https://github.com/yourname/framelab";

export const COMMON_EMBED_PARAMS: Array<{
  key: string;
  value: string;
  description: string;
}> = [
  { key: "embed", value: "true", description: "Common SaaS embed flag" },
  { key: "iframe", value: "1", description: "Numeric embed indicator" },
  { key: "mode", value: "embed", description: "Mode-based embed flag" },
  { key: "standalone", value: "true", description: "Standalone mode" },
  { key: "preview", value: "true", description: "Preview mode flag" },
];

export const SECURITY_HEADERS: Array<{
  name: string;
  color: string;
  description: string;
}> = [
  {
    name: "content-security-policy",
    color: "violet",
    description: "Controls resource loading and frame embedding",
  },
  {
    name: "x-frame-options",
    color: "amber",
    description: "Legacy header that restricts iframe embedding",
  },
  {
    name: "access-control-allow-origin",
    color: "blue",
    description: "CORS header allowing cross-origin access",
  },
  {
    name: "cache-control",
    color: "slate",
    description: "Caching directives for the response",
  },
];

export const IFRAME_HEIGHT_PRESETS = [
  "400px",
  "600px",
  "800px",
  "100vh",
  "Custom",
] as const;

export const DEVICE_WIDTH_PRESETS: Array<{ label: string; width: string }> = [
  { label: "Full", width: "100%" },
  { label: "1280", width: "1280px" },
  { label: "1024", width: "1024px" },
  { label: "768", width: "768px" },
  { label: "375", width: "375px" },
];

export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function extractDomain(url: string): string {
  try {
    const normalized = normalizeUrl(url);
    if (!normalized) return "";
    return new URL(normalized).hostname;
  } catch {
    return "";
  }
}

export function buildIframeUrl(baseUrl: string, params: ParamRow[]): string {
  const normalized = normalizeUrl(baseUrl);
  if (!normalized) return "";

  try {
    const urlObj = new URL(normalized);

    const validParams = params.filter(
      (p) => p.key.trim() !== "" && p.value.trim() !== ""
    );

    for (const param of validParams) {
      urlObj.searchParams.set(param.key.trim(), param.value.trim());
    }

    return urlObj.toString();
  } catch {
    return normalized;
  }
}

export function parseFrameAncestors(cspHeader: string): FrameAncestorsVerdict {
  if (!cspHeader || !cspHeader.trim()) {
    return {
      directive: null,
      verdict: "No frame-ancestors directive found",
      level: "unknown",
    };
  }

  const directives = cspHeader
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean);

  const frameAncestorsDirective = directives.find((d) =>
    d.toLowerCase().startsWith("frame-ancestors")
  );

  if (!frameAncestorsDirective) {
    return {
      directive: null,
      verdict: "No frame-ancestors directive found",
      level: "unknown",
    };
  }

  const valuePart = frameAncestorsDirective
    .slice("frame-ancestors".length)
    .trim();
  const sources = valuePart.split(/\s+/).filter(Boolean);

  if (sources.length === 0) {
    return {
      directive: frameAncestorsDirective,
      verdict: "No frame-ancestors directive found",
      level: "unknown",
    };
  }

  const normalizedSources = sources.map((s) => s.toLowerCase());

  if (normalizedSources.includes("'none'") || normalizedSources.includes("none")) {
    return {
      directive: frameAncestorsDirective,
      verdict: "frame-ancestors 'none' — cannot be embedded anywhere",
      level: "blocked",
    };
  }

  if (normalizedSources.includes("*")) {
    return {
      directive: frameAncestorsDirective,
      verdict: "frame-ancestors '*' — embeddable anywhere",
      level: "open",
    };
  }

  if (
    normalizedSources.includes("'self'") ||
    normalizedSources.includes("self")
  ) {
    return {
      directive: frameAncestorsDirective,
      verdict: "frame-ancestors 'self' — same origin only",
      level: "restricted",
    };
  }

  const domains = sources.filter(
    (s) =>
      !s.startsWith("'") &&
      s !== "self" &&
      s !== "none" &&
      s !== "*"
  );

  if (domains.length > 0) {
    const domainList = domains.join(", ");
    return {
      directive: frameAncestorsDirective,
      verdict: `frame-ancestors includes ${domainList} — specific domains allowed`,
      level: "allowed",
    };
  }

  return {
    directive: frameAncestorsDirective,
    verdict: `frame-ancestors: ${valuePart}`,
    level: "allowed",
  };
}

export function parseXFrameOptions(value: string): XFrameVerdict {
  if (!value || !value.trim()) {
    return {
      value: null,
      verdict: "Not present",
      level: "allowed",
    };
  }

  const normalized = value.trim().toUpperCase();

  if (normalized === "DENY") {
    return {
      value: value.trim(),
      verdict: "DENY — cannot be embedded in any frame",
      level: "blocked",
    };
  }

  if (normalized === "SAMEORIGIN") {
    return {
      value: value.trim(),
      verdict: "SAMEORIGIN — only same-origin embedding allowed",
      level: "restricted",
    };
  }

  if (normalized.startsWith("ALLOW-FROM")) {
    const origin = value.trim().slice("ALLOW-FROM".length).trim();
    return {
      value: value.trim(),
      verdict: `ALLOW-FROM ${origin} — legacy domain restriction`,
      level: "restricted",
    };
  }

  return {
    value: value.trim(),
    verdict: value.trim(),
    level: "allowed",
  };
}
