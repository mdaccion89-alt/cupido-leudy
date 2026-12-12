export type SafeFetchJsonResult<T> = {
  ok: boolean
  status: number
  data: T | null
  rawText: string
  error?: string
}

export async function safeFetchJson<T = unknown>(
  url: string,
  options?: RequestInit,
): Promise<SafeFetchJsonResult<T>> {
  try {
    const res = await fetch(url, options)
    const rawText = await res.text()
    let data: T | null = null
    if (rawText) {
      try {
        data = JSON.parse(rawText) as T
      } catch {
        data = null
      }
    }
    if (!res.ok) {
      const message =
        (data && typeof data === "object" && "message" in (data as Record<string, unknown>) && typeof (data as Record<string, unknown>).message === "string"
          ? String((data as Record<string, unknown>).message)
          : rawText || `HTTP ${res.status}`)
      return { ok: false, status: res.status, data, rawText, error: message }
    }
    return { ok: true, status: res.status, data, rawText }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: null,
      rawText: "",
      error: error instanceof Error ? error.message : "Network error",
    }
  }
}
