// Cloudflare Pages Function: proxy Gemini + rate limit per IP.
// Secrets: GEMINI_API_KEY. KV binding: RATE_LIMIT_KV.
const MODEL = "gemini-3.1-flash-lite";
const API = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`;
const MAX_MESSAGES = 30;
const MAX_CHARS = 8000;

const LIMIT_MINUTE = 10;
const LIMIT_DAY = 100;

const SYSTEM_PROMPT =
  "Kamu adalah asisten AI yang ramah dan ringkas. Jawab dalam bahasa yang dipakai pengguna " +
  "(default Bahasa Indonesia). Jangan mengarang fakta; kalau tidak yakin, bilang tidak yakin.";

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

async function hashIP(ip) {
  const bytes = new TextEncoder().encode(ip);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function checkRateLimit(request, env) {
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return { allowed: false, unavailable: true };

  const hashedIP = await hashIP(ip);
  const now = Date.now();
  const minuteWindow = Math.floor(now / 60000);
  const dayWindow = Math.floor(now / 86400000);

  const minuteKey = `minute:${hashedIP}:${minuteWindow}`;
  const dayKey = `day:${hashedIP}:${dayWindow}`;

  const [minuteValue, dayValue] = await Promise.all([
    env.RATE_LIMIT_KV.get(minuteKey),
    env.RATE_LIMIT_KV.get(dayKey),
  ]);

  const minuteCount = Number(minuteValue || 0);
  const dayCount = Number(dayValue || 0);

  if (minuteCount >= LIMIT_MINUTE) {
    return {
      allowed: false,
      retryAfter: 60 - Math.floor((now % 60000) / 1000),
    };
  }

  if (dayCount >= LIMIT_DAY) {
    return {
      allowed: false,
      retryAfter: 86400 - Math.floor((now % 86400000) / 1000),
    };
  }

  // KV writes aren't atomic; simultaneous requests can briefly exceed the limit.
  await Promise.all([
    env.RATE_LIMIT_KV.put(minuteKey, String(minuteCount + 1), {
      expirationTtl: 120,
    }),
    env.RATE_LIMIT_KV.put(dayKey, String(dayCount + 1), {
      expirationTtl: 172800,
    }),
  ]);

  return { allowed: true };
}

export async function onRequestPost({ request, env }) {
  if (!env.GEMINI_API_KEY) {
    return json({ error: "Server belum dikonfigurasi (GEMINI_API_KEY kosong)." }, 500);
  }

  if (!env.RATE_LIMIT_KV) {
    return json({ error: "Rate limit belum dikonfigurasi." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Body tidak valid." }, 400);
  }

  const msgs = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  const contents = msgs
    .filter(
      (m) =>
        (m.role === "user" || m.role === "model") &&
        typeof m.text === "string" &&
        m.text.trim()
    )
    .map((m) => ({ role: m.role, parts: [{ text: m.text.slice(0, MAX_CHARS) }] }));

  if (!contents.length || contents[contents.length - 1].role !== "user") {
    return json({ error: "Pesan terakhir harus dari pengguna." }, 400);
  }

  let limit;
  try {
    limit = await checkRateLimit(request, env);
  } catch (error) {
    console.error("Rate limit storage error", error);
    return json({ error: "Rate limit sedang tidak tersedia. Coba lagi nanti." }, 503);
  }

  if (!limit.allowed) {
    if (limit.unavailable) {
      return json({ error: "Tidak dapat memverifikasi request." }, 503);
    }

    return json(
      { error: "Terlalu banyak request. Coba lagi nanti." },
      429,
      { "Retry-After": String(limit.retryAfter) }
    );
  }

  let upstream;
  try {
    upstream = await fetch(API, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
      }),
    });
  } catch (error) {
    console.error("Gemini request failed", error);
    return json({ error: "Gagal menghubungi model." }, 502);
  }

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => "");
    console.error("Gemini error", upstream.status, detail.slice(0, 500));

    const isRateLimited = upstream.status === 429;
    return json(
      {
        error: isRateLimited
          ? "Kuota/limit Gemini tercapai, coba lagi sebentar."
          : "Gagal menghubungi model.",
      },
      isRateLimited ? 429 : 502
    );
  }

  return new Response(upstream.body, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
