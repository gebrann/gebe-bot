# Gebot — chatbot AI (Gemini)

Chatbot web statis + satu Cloudflare Pages Function sebagai proxy ke Gemini API
(`gemini-3.1-flash-lite`). API key **tidak** ada di kode frontend.

## Deploy
1. Push folder ini ke repo GitHub baru.
2. Cloudflare Pages → Create → connect repo. Build command: kosong. Output directory: `/`.
3. Settings → Variables and Secrets → tambah **secret** `GEMINI_API_KEY` (key dari Google AI Studio). Redeploy.

## Jalan lokal
```
npx wrangler pages dev . --binding GEMINI_API_KEY=ISI_KEY_KAMU
```
(atau buat file `.dev.vars` berisi `GEMINI_API_KEY=...`; jangan di-commit.)
