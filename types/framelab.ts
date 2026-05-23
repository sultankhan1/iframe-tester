export type ParamRow = {
  id: string;
  key: string;
  value: string;
};

export type IframeSettings = {
  height: string;
  customHeight: number;
  scrolling: "auto" | "hidden" | "yes";
  border: boolean;
};

export type Preset = {
  id: string;
  name: string;
  url: string;
  params: ParamRow[];
  iframeSettings: IframeSettings;
  savedAt: string;
};

export type HistoryEntry = {
  id: string;
  url: string;
  domain: string;
  faviconUrl: string;
  loadedAt: string;
};

export type FrameAncestorsVerdict = {
  directive: string | null;
  verdict: string;
  level: "blocked" | "restricted" | "allowed" | "open" | "unknown";
};

export type XFrameVerdict = {
  value: string | null;
  verdict: string;
  level: "blocked" | "restricted" | "allowed";
};

export type HeaderFetchResult = {
  headers: Record<string, string>;
  method: "direct" | "proxy" | "unavailable";
};

export type Theme = "dark" | "light";

export type HeaderFetchStatus =
  | "idle"
  | "loading"
  | "success"
  | "cors-blocked"
  | "error";

export type ActiveTab = "headers" | "history" | "notes";
