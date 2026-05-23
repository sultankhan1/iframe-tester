"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  TOOL_NAME,
  TAGLINE,
  GITHUB_URL,
  COMMON_EMBED_PARAMS,
  SECURITY_HEADERS,
  IFRAME_HEIGHT_PRESETS,
  DEVICE_WIDTH_PRESETS,
  buildIframeUrl,
  parseFrameAncestors,
  parseXFrameOptions,
  normalizeUrl,
  extractDomain,
} from "@/config/framelab.config";
import type {
  ParamRow,
  Preset,
  HistoryEntry,
  IframeSettings,
  Theme,
  HeaderFetchStatus,
  ActiveTab,
} from "@/types/framelab";

const STORAGE_KEYS = {
  theme: "framelab:theme",
  history: "framelab:history",
  notes: "framelab:notes",
  presets: "framelab:presets",
} as const;

const MAX_HISTORY = 50;

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createEmptyParamRow(): ParamRow {
  return { id: generateId(), key: "", value: "" };
}

function defaultIframeSettings(): IframeSettings {
  return {
    height: "600px",
    customHeight: 600,
    scrolling: "auto",
    border: false,
  };
}

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* noop */
  }
}

function safeRemoveItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* noop */
  }
}

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffSec = Math.floor((now - then) / 1000);

  if (diffSec < 60) return "just now";
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return `${mins} min ago`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  }
  const days = Math.floor(diffSec / 86400);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function getIframeHeight(settings: IframeSettings): string {
  if (settings.height === "Custom") {
    return `${settings.customHeight}px`;
  }
  return settings.height;
}

function parseDeepLinkParams(search: string): {
  url: string;
  params: ParamRow[];
  height: string | null;
  autoload: boolean;
} {
  const sp = new URLSearchParams(search);
  const url = sp.get("url") ?? "";
  let params: ParamRow[] = [createEmptyParamRow()];
  const paramsRaw = sp.get("params");
  if (paramsRaw) {
    try {
      const parsed = JSON.parse(paramsRaw) as Array<{
        key: string;
        value: string;
      }>;
      if (Array.isArray(parsed) && parsed.length > 0) {
        params = parsed.map((p) => ({
          id: generateId(),
          key: p.key,
          value: p.value,
        }));
      }
    } catch {
      /* use default */
    }
  }
  const height = sp.get("height");
  const autoload = sp.get("autoload") === "true";
  return { url, params, height, autoload };
}

function buildShareUrl(
  basePath: string,
  url: string,
  params: ParamRow[],
  iframeSettings: IframeSettings
): string {
  const shareParams = new URLSearchParams();
  if (url.trim()) shareParams.set("url", url.trim());
  const validParams = params.filter((p) => p.key.trim() && p.value.trim());
  if (validParams.length > 0) {
    shareParams.set(
      "params",
      JSON.stringify(validParams.map(({ key, value }) => ({ key, value })))
    );
  }
  shareParams.set("height", iframeSettings.height);
  if (iframeSettings.height === "Custom") {
    shareParams.set("customHeight", String(iframeSettings.customHeight));
  }
  return `${basePath}?${shareParams.toString()}`;
}

async function fetchHeaders(
  url: string
): Promise<{ headers: Record<string, string>; method: "direct" | "proxy" } | null> {
  // CORS LIMITATION: Browsers block reading response headers from
  // cross-origin requests unless the server explicitly allows it via
  // Access-Control-Allow-Origin. This is a browser security constraint
  // that cannot be bypassed client-side.
  // Attempt 1: direct fetch (works if server sends CORS headers)
  // Attempt 2: allorigins.win proxy (may return partial headers)
  // If both fail: show manual DevTools instructions

  try {
    const response = await fetch(url, { method: "HEAD", mode: "cors" });
    const headerMap: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headerMap[key.toLowerCase()] = value;
    });
    if (Object.keys(headerMap).length > 0) {
      return { headers: headerMap, method: "direct" };
    }
  } catch {
    /* fall through to proxy */
  }

  try {
    const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`;
    const response = await fetch(proxyUrl);
    if (!response.ok) return null;

    const data = (await response.json()) as {
      status?: {
        http_code?: number;
        headers?: Record<string, string> | Array<{ name: string; value: string }>;
      };
    };

    const rawHeaders = data.status?.headers;
    if (!rawHeaders) return null;

    const headerMap: Record<string, string> = {};

    if (Array.isArray(rawHeaders)) {
      for (const h of rawHeaders) {
        headerMap[h.name.toLowerCase()] = h.value;
      }
    } else {
      for (const [key, value] of Object.entries(rawHeaders)) {
        headerMap[key.toLowerCase()] = value;
      }
    }

    if (Object.keys(headerMap).length > 0) {
      return { headers: headerMap, method: "proxy" };
    }
  } catch {
    /* both failed */
  }

  return null;
}

function verdictIcon(level: string): string {
  switch (level) {
    case "blocked":
      return "🔴";
    case "restricted":
      return "🟡";
    case "allowed":
    case "open":
      return "🟢";
    default:
      return "⚪";
  }
}

function verdictColorClass(level: string): string {
  switch (level) {
    case "blocked":
      return "text-red-400";
    case "restricted":
      return "text-amber-400";
    case "allowed":
    case "open":
      return "text-green-500";
    default:
      return "text-slate-400";
  }
}

function securityHeaderColor(color: string): string {
  const map: Record<string, string> = {
    violet: "bg-violet-500/20 text-violet-300 border-violet-500/40",
    amber: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    blue: "bg-blue-500/20 text-blue-300 border-blue-500/40",
    slate: "bg-slate-500/20 text-slate-300 border-slate-500/40",
  };
  return map[color] ?? map.slate;
}

function CopyIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

function SunIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="5" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  );
}

function MoonIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

export default function FrameLabPage() {
  const [url, setUrl] = useState("");
  const [params, setParams] = useState<ParamRow[]>([createEmptyParamRow()]);
  const [iframeSettings, setIframeSettings] = useState<IframeSettings>(
    defaultIframeSettings()
  );
  const [loadedUrl, setLoadedUrl] = useState("");
  const [activeDeviceWidth, setActiveDeviceWidth] = useState("100%");
  const [headers, setHeaders] = useState<Record<string, string> | null>(null);
  const [headerFetchStatus, setHeaderFetchStatus] =
    useState<HeaderFetchStatus>("idle");
  const [headerFetchMethod, setHeaderFetchMethod] = useState<
    "direct" | "proxy" | null
  >(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [notes, setNotes] = useState("");
  const [activeTab, setActiveTab] = useState<ActiveTab>("headers");
  const [theme, setTheme] = useState<Theme>("dark");
  const [iframeLoading, setIframeLoading] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [constructedCopied, setConstructedCopied] = useState(false);
  const [loadedUrlCopied, setLoadedUrlCopied] = useState(false);
  const [expandedHeaders, setExpandedHeaders] = useState<Set<string>>(
    new Set()
  );
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetError, setPresetError] = useState("");
  const [iframeKey, setIframeKey] = useState(0);
  const [faviconErrors, setFaviconErrors] = useState<Set<string>>(new Set());

  const autoloadRef = useRef(false);
  const notesDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deepLinkAppliedRef = useRef(false);

  const constructedUrl = useMemo(
    () => buildIframeUrl(url, params),
    [url, params]
  );

  const cspVerdict = useMemo(() => {
    const csp = headers?.["content-security-policy"] ?? "";
    return parseFrameAncestors(csp);
  }, [headers]);

  const xFrameVerdict = useMemo(() => {
    const xfo = headers?.["x-frame-options"] ?? "";
    return parseXFrameOptions(xfo);
  }, [headers]);

  const loadedDomain = useMemo(
    () => (loadedUrl ? extractDomain(loadedUrl) : ""),
    [loadedUrl]
  );

  const applyTheme = useCallback((next: Theme) => {
    setTheme(next);
    safeSetItem(STORAGE_KEYS.theme, next);
    if (next === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, []);

  const toggleTheme = useCallback(() => {
    applyTheme(theme === "dark" ? "light" : "dark");
  }, [theme, applyTheme]);

  const copyToClipboard = useCallback(async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }, []);

  const loadIframe = useCallback(
    (targetUrl?: string) => {
      const built = targetUrl ?? buildIframeUrl(url, params);
      if (!built.trim()) return;

      setIframeLoading(true);
      setLoadedUrl(built);
      setIframeKey((k) => k + 1);
      setHeaders(null);
      setHeaderFetchStatus("idle");
      setHeaderFetchMethod(null);

      const domain = extractDomain(built);
      const entry: HistoryEntry = {
        id: generateId(),
        url: built,
        domain: domain || "unknown",
        faviconUrl: `https://www.google.com/s2/favicons?domain=${domain}&sz=16`,
        loadedAt: new Date().toISOString(),
      };

      setHistory((prev) => {
        const filtered = prev.filter((h) => h.url !== built);
        const next = [entry, ...filtered].slice(0, MAX_HISTORY);
        safeSetItem(STORAGE_KEYS.history, JSON.stringify(next));
        return next;
      });
    },
    [url, params]
  );

  useEffect(() => {
    const storedTheme = safeGetItem(STORAGE_KEYS.theme);
    if (storedTheme === "light" || storedTheme === "dark") {
      setTheme(storedTheme);
    }

    const storedHistory = safeGetItem(STORAGE_KEYS.history);
    if (storedHistory) {
      try {
        const parsed = JSON.parse(storedHistory) as HistoryEntry[];
        if (Array.isArray(parsed)) setHistory(parsed);
      } catch {
        /* noop */
      }
    }

    const storedNotes = safeGetItem(STORAGE_KEYS.notes);
    if (storedNotes) setNotes(storedNotes);

    const storedPresets = safeGetItem(STORAGE_KEYS.presets);
    if (storedPresets) {
      try {
        const parsed = JSON.parse(storedPresets) as Preset[];
        if (Array.isArray(parsed)) setPresets(parsed);
      } catch {
        /* noop */
      }
    }
  }, []);

  useEffect(() => {
    if (deepLinkAppliedRef.current) return;
    deepLinkAppliedRef.current = true;

    const { url: dlUrl, params: dlParams, height, autoload } =
      parseDeepLinkParams(window.location.search);

    const sp = new URLSearchParams(window.location.search);
    const customHeight = sp.get("customHeight");

    if (dlUrl) setUrl(normalizeUrl(dlUrl));
    if (dlParams) setParams(dlParams);
    if (height && IFRAME_HEIGHT_PRESETS.includes(height as typeof IFRAME_HEIGHT_PRESETS[number])) {
      setIframeSettings((s) => ({
        ...s,
        height,
        customHeight: customHeight ? Number(customHeight) || s.customHeight : s.customHeight,
      }));
    }

    if (autoload && dlUrl) {
      autoloadRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!autoloadRef.current) return;
    autoloadRef.current = false;
    const built = buildIframeUrl(url, params);
    if (built) loadIframe(built);
  }, [url, params, loadIframe]);

  const handleNotesChange = (value: string) => {
    setNotes(value);
    if (notesDebounceRef.current) clearTimeout(notesDebounceRef.current);
    notesDebounceRef.current = setTimeout(() => {
      safeSetItem(STORAGE_KEYS.notes, value);
    }, 500);
  };

  const handleUrlChange = (value: string) => {
    setUrl(normalizeUrl(value));
  };

  const addParam = () => {
    setParams((prev) => [...prev, createEmptyParamRow()]);
  };

  const updateParam = (id: string, field: "key" | "value", value: string) => {
    setParams((prev) =>
      prev.map((p) => (p.id === id ? { ...p, [field]: value } : p))
    );
  };

  const deleteParam = (id: string) => {
    setParams((prev) => {
      const next = prev.filter((p) => p.id !== id);
      return next.length > 0 ? next : [createEmptyParamRow()];
    });
  };

  const applyCommonParam = (key: string, value: string) => {
    setParams((prev) => {
      const existing = prev.find((p) => p.key === key);
      if (existing) {
        return prev.map((p) => (p.key === key ? { ...p, value } : p));
      }
      const emptyRow = prev.find((p) => !p.key && !p.value);
      if (emptyRow) {
        return prev.map((p) =>
          p.id === emptyRow.id ? { ...p, key, value } : p
        );
      }
      return [...prev, { id: generateId(), key, value }];
    });
  };

  const handleFetchHeaders = async () => {
    if (!loadedUrl) return;
    setHeaderFetchStatus("loading");
    setHeaders(null);

    const result = await fetchHeaders(loadedUrl);
    if (result) {
      setHeaders(result.headers);
      setHeaderFetchMethod(result.method);
      setHeaderFetchStatus("success");
    } else {
      setHeaderFetchStatus("cors-blocked");
    }
  };

  const handleShare = async () => {
    const shareUrl = buildShareUrl(
      window.location.origin + window.location.pathname,
      url,
      params,
      iframeSettings
    );
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
  };

  const handleSavePreset = () => {
    const name = presetName.trim();
    if (!name) {
      setPresetError("Name is required");
      return;
    }
    if (presets.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      setPresetError("A preset with this name already exists");
      return;
    }
    const preset: Preset = {
      id: generateId(),
      name,
      url,
      params,
      iframeSettings,
      savedAt: new Date().toISOString(),
    };
    const next = [...presets, preset];
    setPresets(next);
    safeSetItem(STORAGE_KEYS.presets, JSON.stringify(next));
    setPresetName("");
    setPresetError("");
    setSavingPreset(false);
  };

  const loadPreset = (preset: Preset) => {
    setUrl(preset.url);
    setParams(
      preset.params.length > 0 ? preset.params : [createEmptyParamRow()]
    );
    setIframeSettings(preset.iframeSettings);
  };

  const deletePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    safeSetItem(STORAGE_KEYS.presets, JSON.stringify(next));
  };

  const clearHistory = () => {
    setHistory([]);
    safeRemoveItem(STORAGE_KEYS.history);
  };

  const toggleHeaderExpand = (name: string) => {
    setExpandedHeaders((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const exportReport = () => {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const lines: string[] = [
      "===== FrameLab Test Report =====",
      `Generated: ${new Date().toLocaleString()}`,
      "",
      "--- Current Test ---",
      `URL: ${loadedUrl || "(none)"}`,
      `Constructed URL: ${constructedUrl || "(none)"}`,
      "",
      "--- Headers ---",
    ];

    if (headers) {
      for (const [key, value] of Object.entries(headers)) {
        lines.push(`${key}: ${value}`);
      }
    } else {
      lines.push("(no headers fetched)");
    }

    lines.push(
      "",
      "--- CSP Verdict ---",
      cspVerdict.verdict,
      "",
      "--- X-Frame-Options Verdict ---",
      xFrameVerdict.verdict,
      "",
      "--- URLs Tested (History) ---"
    );

    for (const entry of history) {
      lines.push(`${entry.loadedAt} — ${entry.url}`);
    }

    lines.push("", "--- Notes ---", notes || "(empty)", "", "================================");

    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `framelab-report-${timestamp}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const headerEntries = useMemo(() => {
    if (!headers) return [];
    return Object.entries(headers).sort(([a], [b]) => a.localeCompare(b));
  }, [headers]);

  const securityHeaderNames = useMemo(
    () => new Set(SECURITY_HEADERS.map((h) => h.name)),
    []
  );

  const getSecurityMeta = (name: string) =>
    SECURITY_HEADERS.find((h) => h.name === name);

  return (
    <div className="flex h-full flex-col">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b panel-border px-4 panel-bg">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-base font-bold text-slate-900 dark:text-white">
            {TOOL_NAME}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {TAGLINE}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleShare}
            className="rounded px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {shareCopied ? "Copied!" : "Share"}
          </button>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="GitHub repository"
          >
            <GitHubIcon />
          </a>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
        </div>
      </header>

      {/* Three-column layout */}
      <div className="flex min-h-0 flex-1">
        {/* Column 1 — URL Builder */}
        <aside className="flex w-[25%] min-w-0 flex-col border-r panel-border panel-bg">
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* URL Input */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                URL
              </label>
              <input
                type="text"
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                placeholder="https://example.com/page"
                className="w-full rounded border panel-border bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-violet-500 dark:bg-slate-950 dark:text-slate-50"
              />
            </div>

            {/* Query Params */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Query Params
                </span>
                <button
                  type="button"
                  onClick={addParam}
                  className="text-xs text-violet-500 hover:text-violet-400"
                >
                  Add param
                </button>
              </div>
              <div className="space-y-2">
                {params.map((row) => (
                  <div key={row.id} className="flex items-center gap-1">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) => updateParam(row.id, "key", e.target.value)}
                      placeholder="key"
                      className="w-[40%] rounded border panel-border bg-slate-50 px-2 py-1.5 font-mono text-xs outline-none focus:border-violet-500 dark:bg-slate-950"
                    />
                    <span className="text-xs text-slate-400">=</span>
                    <input
                      type="text"
                      value={row.value}
                      onChange={(e) => updateParam(row.id, "value", e.target.value)}
                      placeholder="value"
                      className="w-[40%] rounded border panel-border bg-slate-50 px-2 py-1.5 font-mono text-xs outline-none focus:border-violet-500 dark:bg-slate-950"
                    />
                    <button
                      type="button"
                      onClick={() => deleteParam(row.id)}
                      className="shrink-0 px-1 text-slate-400 hover:text-red-400"
                      aria-label="Delete param"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {COMMON_EMBED_PARAMS.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    title={chip.description}
                    onClick={() => applyCommonParam(chip.key, chip.value)}
                    className="rounded-full border border-transparent bg-slate-200 px-2.5 py-0.5 font-mono text-xs text-slate-700 transition hover:border-violet-500 dark:bg-slate-700 dark:text-slate-200"
                  >
                    {chip.key}={chip.value}
                  </button>
                ))}
              </div>
            </div>

            {/* iframe Settings */}
            <div>
              <span className="mb-2 block text-xs font-medium text-slate-500 dark:text-slate-400">
                iframe Settings
              </span>
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
                    Height
                  </label>
                  <select
                    value={iframeSettings.height}
                    onChange={(e) =>
                      setIframeSettings((s) => ({
                        ...s,
                        height: e.target.value,
                      }))
                    }
                    className="flex-1 rounded border panel-border bg-slate-50 px-2 py-1.5 text-xs outline-none focus:border-violet-500 dark:bg-slate-950"
                  >
                    {IFRAME_HEIGHT_PRESETS.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  {iframeSettings.height === "Custom" && (
                    <input
                      type="number"
                      min={100}
                      max={5000}
                      value={iframeSettings.customHeight}
                      onChange={(e) =>
                        setIframeSettings((s) => ({
                          ...s,
                          customHeight: Number(e.target.value) || 600,
                        }))
                      }
                      className="w-20 rounded border panel-border bg-slate-50 px-2 py-1.5 font-mono text-xs outline-none focus:border-violet-500 dark:bg-slate-950"
                    />
                  )}
                </div>

                <div>
                  <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                    Scrolling
                  </span>
                  <div className="flex rounded border panel-border overflow-hidden">
                    {(["auto", "hidden", "yes"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          setIframeSettings((s) => ({ ...s, scrolling: mode }))
                        }
                        className={`flex-1 px-2 py-1.5 text-xs capitalize transition ${
                          iframeSettings.scrolling === mode
                            ? "bg-violet-500 text-white"
                            : "bg-slate-50 text-slate-600 hover:bg-slate-100 dark:bg-slate-950 dark:text-slate-400 dark:hover:bg-slate-800"
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={iframeSettings.border}
                    onChange={(e) =>
                      setIframeSettings((s) => ({
                        ...s,
                        border: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-violet-500 focus:ring-violet-500"
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    Show border
                  </span>
                </label>
              </div>
            </div>

            {/* Load Button */}
            <button
              type="button"
              onClick={() => loadIframe()}
              className="w-full rounded bg-violet-500 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-600"
            >
              Load iframe
            </button>

            {/* Constructed URL */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                Constructed URL
              </span>
              <div className="flex items-center gap-1 rounded border panel-border bg-slate-50 px-2 py-1.5 dark:bg-slate-950">
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-700 dark:text-slate-300">
                  {constructedUrl || "—"}
                </span>
                <button
                  type="button"
                  disabled={!constructedUrl}
                  onClick={async () => {
                    if (constructedUrl) {
                      const ok = await copyToClipboard(constructedUrl);
                      if (ok) {
                        setConstructedCopied(true);
                        setTimeout(() => setConstructedCopied(false), 2000);
                      }
                    }
                  }}
                  className="shrink-0 rounded p-1 text-slate-400 hover:text-violet-500 disabled:opacity-40"
                  title={constructedCopied ? "Copied!" : "Copy URL"}
                >
                  <CopyIcon />
                </button>
              </div>
            </div>

            {/* Presets */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Presets
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSavingPreset(true);
                    setPresetError("");
                    setPresetName("");
                  }}
                  className="text-xs text-violet-500 hover:text-violet-400"
                >
                  Save current
                </button>
              </div>
              {savingPreset && (
                <div className="mb-2 space-y-1">
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={presetName}
                      onChange={(e) => {
                        setPresetName(e.target.value);
                        setPresetError("");
                      }}
                      placeholder="Preset name"
                      className="flex-1 rounded border panel-border bg-slate-50 px-2 py-1.5 text-xs outline-none focus:border-violet-500 dark:bg-slate-950"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSavePreset();
                        if (e.key === "Escape") {
                          setSavingPreset(false);
                          setPresetError("");
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleSavePreset}
                      className="rounded bg-violet-500 px-2 py-1.5 text-xs text-white hover:bg-violet-600"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSavingPreset(false);
                        setPresetError("");
                      }}
                      className="rounded px-2 py-1.5 text-xs text-slate-400 hover:text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>
                  {presetError && (
                    <p className="text-xs text-red-400">{presetError}</p>
                  )}
                </div>
              )}
              <div className="space-y-1">
                {presets.length === 0 && (
                  <p className="text-xs text-slate-400">No saved presets</p>
                )}
                {presets.map((preset) => (
                  <div
                    key={preset.id}
                    className="flex items-center gap-1 rounded border panel-border px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {preset.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => loadPreset(preset)}
                      className="shrink-0 text-xs text-violet-500 hover:text-violet-400"
                      title="Load preset"
                    >
                      →
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePreset(preset.id)}
                      className="shrink-0 text-slate-400 hover:text-red-400"
                      aria-label="Delete preset"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>

        {/* Column 2 — iframe Viewport */}
        <main className="flex w-[50%] min-w-0 flex-col panel-bg">
          {/* Toolbar */}
          <div className="flex h-10 shrink-0 items-center justify-between border-b panel-border px-3">
            <div className="flex min-w-0 items-center gap-1">
              <span className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">
                {loadedUrl || "No URL loaded"}
              </span>
              {loadedUrl && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyToClipboard(loadedUrl);
                    if (ok) {
                      setLoadedUrlCopied(true);
                      setTimeout(() => setLoadedUrlCopied(false), 2000);
                    }
                  }}
                  className="shrink-0 rounded p-0.5 text-slate-400 hover:text-violet-500"
                  title={loadedUrlCopied ? "Copied!" : "Copy loaded URL"}
                >
                  <CopyIcon />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1">
              {DEVICE_WIDTH_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  title={`Width: ${preset.width}`}
                  onClick={() => setActiveDeviceWidth(preset.width)}
                  className={`px-2 py-1 font-mono text-xs transition ${
                    activeDeviceWidth === preset.width
                      ? "border-b-2 border-violet-500 text-slate-900 dark:text-white"
                      : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (loadedUrl) {
                    setIframeLoading(true);
                    setIframeKey((k) => k + 1);
                  }
                }}
                disabled={!loadedUrl}
                className="rounded p-1.5 text-slate-400 hover:text-slate-600 disabled:opacity-40 dark:hover:text-slate-300"
                title="Reload iframe"
              >
                ↺
              </button>
              <button
                type="button"
                onClick={() => loadedUrl && window.open(loadedUrl, "_blank")}
                disabled={!loadedUrl}
                className="rounded p-1.5 text-slate-400 hover:text-slate-600 disabled:opacity-40 dark:hover:text-slate-300"
                title="Open in new tab"
              >
                ↗
              </button>
            </div>
          </div>

          {/* iframe Container */}
          <div className="relative flex flex-1 items-start justify-center overflow-hidden bg-slate-100 p-4 dark:bg-slate-950">
            {iframeLoading && (
              <div className="absolute left-0 right-0 top-0 z-10 h-0.5 overflow-hidden bg-violet-500/20">
                <div className="iframe-loading-bar h-full w-1/3 bg-violet-500" />
              </div>
            )}

            {!loadedUrl ? (
              <div className="flex h-full w-full flex-col items-center justify-center text-center">
                <span className="mb-2 font-mono text-3xl font-bold text-slate-300 dark:text-slate-600">
                  {TOOL_NAME}
                </span>
                <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
                  Enter a URL in the panel and click Load iframe
                </p>
                <span className="text-2xl text-violet-500" aria-hidden="true">
                  ←
                </span>
              </div>
            ) : (
              <div
                className="overflow-hidden transition-all"
                style={{
                  width: activeDeviceWidth,
                  maxWidth: "100%",
                  height: getIframeHeight(iframeSettings),
                }}
              >
                {/*
                  No sandbox attribute — sandbox interferes with CSP testing
                  by applying its own restrictions independent of the target
                  page's Content-Security-Policy headers.
                */}
                <iframe
                  key={iframeKey}
                  src={loadedUrl}
                  title="FrameLab preview"
                  width="100%"
                  height="100%"
                  scrolling={iframeSettings.scrolling}
                  allow="fullscreen"
                  className="block h-full w-full bg-white"
                  style={{
                    border: iframeSettings.border
                      ? "1px solid rgb(139 92 246)"
                      : "none",
                  }}
                  onLoad={() => setIframeLoading(false)}
                />
              </div>
            )}
          </div>
        </main>

        {/* Column 3 — Inspector */}
        <aside className="flex w-[25%] min-w-0 flex-col border-l panel-border panel-bg">
          {/* Tabs */}
          <div className="flex shrink-0 border-b panel-border">
            {(["headers", "history", "notes"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex-1 px-3 py-2.5 text-xs font-medium capitalize transition ${
                  activeTab === tab
                    ? "border-b-2 border-violet-500 text-slate-900 dark:text-white"
                    : "text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Headers Tab */}
            {activeTab === "headers" && (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <button
                  type="button"
                  onClick={handleFetchHeaders}
                  disabled={!loadedUrl || headerFetchStatus === "loading"}
                  className="w-full rounded bg-slate-700 py-2 text-xs font-medium text-white transition hover:bg-slate-600 disabled:opacity-40 dark:bg-slate-700"
                >
                  {headerFetchStatus === "loading"
                    ? "Fetching…"
                    : "Fetch Headers"}
                </button>

                {headerFetchMethod && headerFetchStatus === "success" && (
                  <p className="text-xs text-slate-400">
                    Fetched via {headerFetchMethod === "direct" ? "direct CORS" : "allorigins proxy"}
                  </p>
                )}

                {headerEntries.length > 0 && (
                  <div className="space-y-1">
                    {headerEntries.map(([name, value]) => {
                      const isSecurity = securityHeaderNames.has(name);
                      const meta = getSecurityMeta(name);
                      const isLong = value.length > 80;
                      const isExpanded = expandedHeaders.has(name);
                      const displayValue =
                        isLong && !isExpanded
                          ? `${value.slice(0, 80)}…`
                          : value;

                      let rowBg = "";
                      if (name === "content-security-policy") {
                        rowBg = "bg-violet-500/10";
                      } else if (name === "x-frame-options") {
                        rowBg = "bg-amber-500/10";
                      }

                      return (
                        <div
                          key={name}
                          className={`rounded px-2 py-1.5 ${rowBg} ${
                            isSecurity ? "cursor-pointer" : ""
                          }`}
                          onClick={() => {
                            if (isSecurity) toggleHeaderExpand(name);
                          }}
                          onKeyDown={(e) => {
                            if (isSecurity && (e.key === "Enter" || e.key === " ")) {
                              toggleHeaderExpand(name);
                            }
                          }}
                          role={isSecurity ? "button" : undefined}
                          tabIndex={isSecurity ? 0 : undefined}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="shrink-0">
                              {meta ? (
                                <span
                                  className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${securityHeaderColor(meta.color)}`}
                                >
                                  {name}
                                </span>
                              ) : (
                                <span className="font-mono text-xs text-slate-400">
                                  {name}
                                </span>
                              )}
                            </div>
                            <span className="min-w-0 break-all text-right font-mono text-xs text-slate-800 dark:text-white">
                              {displayValue}
                            </span>
                          </div>
                          {isSecurity && isLong && (
                            <span className="mt-0.5 block text-[10px] text-slate-400">
                              {isExpanded ? "Click to collapse" : "Click to expand"}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* CSP Analysis */}
                <div className="rounded border panel-border p-3">
                  <h3 className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    CSP Analysis
                  </h3>
                  <div className="space-y-2">
                    <p className={`text-xs ${verdictColorClass(cspVerdict.level)}`}>
                      {verdictIcon(cspVerdict.level)} {cspVerdict.verdict}
                    </p>
                    <p className={`text-xs ${verdictColorClass(xFrameVerdict.level)}`}>
                      {xFrameVerdict.value === null
                        ? "🟢 Not present"
                        : `${verdictIcon(xFrameVerdict.level)} ${xFrameVerdict.verdict}`}
                    </p>
                  </div>
                </div>

                {/* Manual inspection guide */}
                {(headerFetchStatus === "cors-blocked" ||
                  headerFetchStatus === "error") && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/5 p-3">
                    <h3 className="mb-2 text-xs font-semibold text-amber-400">
                      Headers unavailable
                    </h3>
                    <ol className="list-decimal space-y-1 pl-4 text-xs text-slate-500 dark:text-slate-400">
                      <li>Open DevTools (F12 or Cmd+Option+I)</li>
                      <li>Click the Network tab</li>
                      <li>Click the reload button (↺) above the iframe</li>
                      <li>
                        Find the request for{" "}
                        <span className="font-mono">{loadedDomain || "the domain"}</span>
                      </li>
                      <li>Click it → Response Headers</li>
                      <li>
                        Look for content-security-policy and x-frame-options
                      </li>
                    </ol>
                    {loadedUrl && (
                      <button
                        type="button"
                        onClick={() => copyToClipboard(loadedUrl)}
                        className="mt-2 w-full rounded border border-amber-500/40 py-1.5 text-xs text-amber-400 hover:bg-amber-500/10"
                      >
                        Copy URL
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* History Tab */}
            {activeTab === "history" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex-1 overflow-y-auto p-4 space-y-1">
                  {history.length === 0 && (
                    <p className="text-xs text-slate-400">No history yet</p>
                  )}
                  {history.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => loadIframe(entry.url)}
                      className="flex w-full items-start gap-2 rounded border panel-border px-2 py-2 text-left transition hover:border-violet-500/50 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      {faviconErrors.has(entry.id) ? (
                        <GlobeIcon className="mt-0.5 shrink-0 text-slate-400" />
                      ) : (
                        // External favicon URLs require a plain img element
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={entry.faviconUrl}
                          alt=""
                          width={16}
                          height={16}
                          className="mt-0.5 shrink-0"
                          onError={() =>
                            setFaviconErrors((prev) =>
                              new Set(prev).add(entry.id)
                            )
                          }
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold">
                            {entry.domain}
                          </span>
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {formatRelativeTime(entry.loadedAt)}
                          </span>
                        </div>
                        <span className="block truncate font-mono text-xs text-slate-400">
                          {entry.url}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
                {history.length > 0 && (
                  <div className="shrink-0 border-t panel-border p-3">
                    <button
                      type="button"
                      onClick={clearHistory}
                      className="text-xs text-red-400 hover:text-red-300"
                    >
                      Clear history
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Notes Tab */}
            {activeTab === "notes" && (
              <div className="flex min-h-0 flex-1 flex-col p-4">
                <textarea
                  value={notes}
                  onChange={(e) => handleNotesChange(e.target.value)}
                  placeholder="Write your testing observations here..."
                  className="min-h-0 flex-1 resize-none rounded border panel-border bg-slate-50 p-3 font-mono text-sm outline-none focus:border-violet-500 dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={exportReport}
                  className="mt-3 w-full rounded bg-slate-700 py-2 text-xs font-medium text-white transition hover:bg-slate-600 dark:bg-slate-700"
                >
                  Export report
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
