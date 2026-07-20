import { getAnnotatorId } from "./annotator";

export const API_BASE = "http://localhost:8000";

async function request<T>(
  url: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  data?: unknown
): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      // Identifies this browser/user so the backend can reserve queue
      // entries per annotator.
      "X-Annotator-Id": getAnnotatorId(),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });

  if (!res.ok) {
    const error = new Error(`API request failed: ${method} ${url}`);
    console.error(`API Error (${method} ${url}):`, res.status, res.statusText);

    try {
      // @ts-expect-error - We don't know the type of the info property.
      error.info = await res.json();
    } catch (e) {
      console.error("Failed to parse error response JSON:", e);
      // @ts-expect-error - We don't know the type of the info property.
      error.info = { message: res.statusText };
    }

    // @ts-expect-error - We don't know the type of the status property.
    error.status = res.status;
    throw error;
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const fetcher = async (url: string): Promise<any> => request(url, "GET");

export async function postData<T>(url: string, data?: unknown): Promise<T> {
  return request<T>(url, "POST", data ?? {});
}

export async function patchData<T>(url: string, data: unknown): Promise<T> {
  return request<T>(url, "PATCH", data);
}

export async function deleteData(url: string) {
  return request(url, "DELETE");
}

/** Extracts the FastAPI error detail string from a thrown API error, if any. */
export function apiErrorDetail(e: unknown): string | undefined {
  const info = (e as { info?: { detail?: unknown } } | null)?.info;
  return typeof info?.detail === "string" ? info.detail : undefined;
}

/** Extracts the HTTP status from a thrown API error, if any. */
export function apiErrorStatus(e: unknown): number | undefined {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}
