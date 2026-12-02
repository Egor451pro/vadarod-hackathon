const apiOrigin = import.meta.env?.VITE_API_ORIGIN ?? "";

export function backendFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(apiOrigin + path, init);
}

function encodeAudio(audio: Blob): Promise<string> {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(audio);
  });
}

export async function transcribeAudio(audio: Blob, token: string, signal: AbortSignal, final: boolean): Promise<string> {
  const path = final ? "/voice/transcribe?final=true" : "/voice/transcribe";
  const headers = { authorization: `Bearer ${token}`, "content-type": audio.type || "audio/webm" };
  let status: number;
  let data: { text?: string; code?: string };
  if (import.meta.env?.MODE === "ios") {
    const { CapacitorHttp } = await import("@capacitor/core");
    const file = await encodeAudio(audio);
    signal.throwIfAborted();
    // The WebView bridge must decode these bytes as a file, rather than serialize a Blob as JSON.
    const response = await CapacitorHttp.post({
      url: apiOrigin + path,
      headers,
      data: file,
      dataType: "file",
      responseType: "json",
      readTimeout: 65000,
    });
    signal.throwIfAborted();
    ({ status, data } = response);
  } else {
    const response = await backendFetch(path, { method: "POST", headers, body: audio, signal });
    status = response.status;
    data = await response.json().catch(() => ({}));
  }
  if (status >= 200 && status < 300) return typeof data?.text === "string" ? data.text : "";
  if (data?.code === "EMPTY_RESULT") return "";
  throw new Error("Audio transcription request failed");
}

export async function fetchSpeechAudio(token: string, body: string, signal: AbortSignal) {
  const path = "/voice/tts";
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  if (import.meta.env?.MODE === "ios") {
    const { CapacitorHttp } = await import("@capacitor/core");
    signal.throwIfAborted();
    const response = await CapacitorHttp.post({
      url: apiOrigin + path,
      headers,
      data: body,
      responseType: "blob",
    });
    signal.throwIfAborted();
    if (response.status < 200 || response.status >= 300 || typeof response.data !== "string") {
      throw new Error("Audio request failed");
    }
    const bytes = Uint8Array.from(atob(response.data), (byte) => byte.charCodeAt(0));
    const responseHeaders = new Headers(response.headers);
    return {
      audio: new Blob([bytes], { type: responseHeaders.get("content-type") ?? "" }),
      caption: responseHeaders.get("x-spoken-text"),
    };
  }

  const response = await backendFetch(path, { method: "POST", headers, body, signal });
  if (!response.ok) throw new Error("Audio request failed");
  return { audio: await response.blob(), caption: response.headers.get("x-spoken-text") };
}
