// Thin fetch wrapper. Every request sends the session cookie; errors become ApiError with the
// backend's stable {code, message, details} body.

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api";

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Query = Record<string, string | number | undefined | null>;

function buildUrl(path: string, query?: Query): string {
  let url = BASE + path;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
    }
    const text = params.toString();
    if (text) url += "?" + text;
  }
  return url;
}

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network_error", "Can't reach the server. Check the connection.", null);
  }
}

async function failure(res: Response): Promise<ApiError> {
  const data = await res.json().catch(() => null);
  const message = data?.message ?? `Request failed (${res.status}).`;
  if (res.status === 401) window.dispatchEvent(new Event("session-expired"));
  return new ApiError(res.status, data?.code ?? "http_error", message, data?.details ?? null);
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const res = await send(method, buildUrl(path, query), body);
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await failure(res);
  return (await res.json().catch(() => null)) as T;
}

// A file from the API (e.g. the guest register CSV), saved by the browser under the server's name.
async function download(path: string, query: Query | undefined, fallbackName: string): Promise<void> {
  const res = await send("GET", buildUrl(path, query));
  if (!res.ok) throw await failure(res);
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await res.blob());
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
  download,
};

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "invalid_request" && Array.isArray(err.details)) {
      const first = err.details[0] as { loc?: string[]; msg?: string } | undefined;
      if (first) return `${(first.loc ?? []).slice(1).join(".")}: ${first.msg}`;
    }
    return err.message;
  }
  return "Something went wrong.";
}
