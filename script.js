const log = document.getElementById("log");
const form = document.getElementById("form");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const KEY = "gebot-chat-v1";

let messages = [];
try { messages = JSON.parse(localStorage.getItem(KEY)) || []; } catch { messages = []; }
let busy = false;

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(messages.slice(-40))); } catch {} };

// Render aman: escape HTML dulu, baru ubah ```kode```, `inline`, dan **tebal**.
function esc(s) { return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function render(text) {
  let h = esc(text);
  h = h.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, (_, c) => `<pre><code>${c.replace(/\n$/, "")}</code></pre>`);
  h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  h = h.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  return h;
}

function addBubble(role, text, extra = "") {
  const el = document.createElement("div");
  el.className = `msg ${role} ${extra}`.trim();
  if (role === "user") el.textContent = text; else el.innerHTML = render(text);
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}

function showAll() {
  log.innerHTML = "";
  if (!messages.length) {
    log.innerHTML = '<div class="empty"><h2>Halo! 👋</h2><p>Tanya apa aja. Enter untuk kirim, Shift+Enter untuk baris baru.</p></div>';
    return;
  }
  messages.forEach((m) => addBubble(m.role, m.text));
}

function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 144) + "px"; }
input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
});

document.getElementById("clear").addEventListener("click", () => {
  if (busy) return;
  messages = []; save(); showAll();
});

async function ask() {
  const bubble = addBubble("model", "", "typing");
  let acc = "";
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
    });
    if (!res.ok) {
      let msg = "Terjadi kesalahan.";
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const j = JSON.parse(data);
          const parts = j.candidates?.[0]?.content?.parts || [];
          for (const p of parts) if (typeof p.text === "string" && !p.thought) acc += p.text;
          bubble.innerHTML = render(acc);
          log.scrollTop = log.scrollHeight;
        } catch {}
      }
    }
    bubble.classList.remove("typing");
    if (!acc) { bubble.textContent = "(Tidak ada jawaban dari model.)"; bubble.classList.add("err"); return; }
    messages.push({ role: "model", text: acc });
    save();
  } catch (e) {
    bubble.classList.remove("typing");
    bubble.classList.add("err");
    bubble.textContent = e.message || "Gagal terhubung.";
    if (acc) { messages.push({ role: "model", text: acc }); save(); }
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;
  busy = true; sendBtn.disabled = true;
  if (!messages.length) log.innerHTML = "";
  messages.push({ role: "user", text });
  addBubble("user", text);
  input.value = ""; autosize();
  await ask();
  busy = false; sendBtn.disabled = false; input.focus();
});

showAll();
