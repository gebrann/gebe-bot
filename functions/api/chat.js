// Cloudflare Pages Function: proxy ke Gemini API.
// API key disimpan sebagai secret GEMINI_API_KEY (bukan di kode frontend).
const MODEL = "gemini-3.1-flash-lite";
const API = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`;
const MAX_MESSAGES = 30;
const MAX_CHARS = 8000;

const SYSTEM_PROMPT =
  "Kamu adalah asisten AI yang ramah dan ringkas. Jawab dalam bahasa yang dipakai pengguna " +
  "(default Bahasa Indonesia). Jangan mengarang fakta; kalau tidak yakin, bilang tidak yakin.";

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export async function onRequestPost({ request, env }) {
  if (!env.GEMINI_API_KEY) return json({ error: "Server belum dikonfigurasi (GEMINI_API_KEY kosong)." }, 500);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Body tidak valid." }, 400); }

  const msgs = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  const contents = msgs
    .filter((m) => (m.role === "user" || m.role === "model") && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ role: m.role, parts: [{ text: m.text.slice(0, MAX_CHARS) }] }));

  if (!contents.length || contents[contents.length - 1].role !== "user")
    return json({ error: "Pesan terakhir harus dari pengguna." }, 400);

  const upstream = await fetch(API, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents,
    }),
  });

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => "");
    console.error("Gemini error", upstream.status, detail.slice(0, 500));
    const msg = upstream.status === 429 ? "Kuota/limit tercapai, coba lagi sebentar." : "Gagal menghubungi model.";
    return json({ error: msg }, upstream.status === 429 ? 429 : 502);
  }

  return new Response(upstream.body, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" },
  });
}
