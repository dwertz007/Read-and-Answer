import Anthropic from "@anthropic-ai/sdk";
import mammoth from "mammoth/mammoth.browser.js";

const MODEL = "claude-opus-5-5";
const MAX_REQUEST_BYTES = 30 * 1024 * 1024; // API limit is 32 MB per request
const $ = (id) => document.getElementById(id);

// ---------- small IndexedDB store so the reference files stay between visits ----------
const db = await new Promise((res, rej) => {
  const r = indexedDB.open("read-and-answer", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "name" });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = (mode) => db.transaction("files", mode).objectStore("files");
const allFiles = () => new Promise((res) => { const r = tx("readonly").getAll(); r.onsuccess = () => res(r.result); });
const putFile = (f) => new Promise((res) => { const r = tx("readwrite").put(f); r.onsuccess = res; });
const clearAll = () => new Promise((res) => { const r = tx("readwrite").clear(); r.onsuccess = res; });

// ---------- helpers ----------
const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
async function shrinkImage(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
  return toBase64(await blob.arrayBuffer());
}

// Turn a picked file into something storable: {name, kind, data}
async function prepare(file) {
  const name = file.name, lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return { name, kind: "pdf", data: toBase64(await file.arrayBuffer()) };
  if (lower.endsWith(".docx")) {
    const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { name, kind: "text", data: value };
  }
  if (file.type.startsWith("image/")) return { name, kind: "image", data: await shrinkImage(file) };
  return { name, kind: "text", data: await file.text() };
}

async function showFiles() {
  const files = await allFiles();
  $("fileList").innerHTML = files.length
    ? `<p>${files.length} file(s) ready:</p><ul>${files.map((f) => `<li>${f.name}</li>`).join("")}</ul>`
    : "<p>No reference files yet.</p>";
  updateAsk();
}

let questionImage = null;
function updateAsk() {
  allFiles().then((f) => { $("ask").disabled = !(f.length && (questionImage || $("typed").value.trim()) && localStorage.apiKey); });
}

// ---------- wiring ----------
if (localStorage.apiKey) $("keyCard").style.display = "none";
$("saveKey").onclick = () => { localStorage.apiKey = $("apiKey").value.trim(); $("keyCard").style.display = "none"; updateAsk(); };

$("filePick").onchange = async (e) => {
  $("fileList").textContent = "Reading files…";
  for (const f of e.target.files) {
    try { await putFile(await prepare(f)); } catch (err) { console.error(err); alertLine(`Could not read ${f.name}`); }
  }
  e.target.value = ""; showFiles();
};
$("clearFiles").onclick = async () => { await clearAll(); showFiles(); };

$("camera").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  questionImage = await shrinkImage(f, 2000);
  $("photo").src = "data:image/jpeg;base64," + questionImage; $("photo").style.display = "block";
  updateAsk();
};
$("typed").oninput = updateAsk;

function alertLine(msg) { $("answerCard").style.display = "block"; $("answer").innerHTML = `<span class="err">${msg}</span>`; }

$("ask").onclick = async () => {
  const files = await allFiles();
  const content = [];
  for (const f of files) {
    if (f.kind === "pdf") content.push({ type: "document", title: f.name, source: { type: "base64", media_type: "application/pdf", data: f.data } });
    else if (f.kind === "text") content.push({ type: "document", title: f.name, source: { type: "text", media_type: "text/plain", data: f.data } });
    else { content.push({ type: "text", text: `Reference image: ${f.name}` });
           content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.data } }); }
  }
  // Cache the reference files so later questions on the same folder cost less.
  if (content.length) content[content.length - 1].cache_control = { type: "ephemeral" };

  if (questionImage) {
    content.push({ type: "text", text: "This photo shows the question to answer:" });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: questionImage } });
  }
  const typed = $("typed").value.trim();
  content.push({ type: "text", text: typed ? `The question: ${typed}` : "Read the question in the photo and answer it." });

  if (JSON.stringify(content).length > MAX_REQUEST_BYTES) {
    return alertLine("The reference files are too large to send at once (over about 30 MB). Pick fewer or smaller files.");
  }

  $("ask").disabled = true; $("answerCard").style.display = "block"; $("answer").textContent = "Thinking…";
  try {
    const client = new Anthropic({ apiKey: localStorage.apiKey, dangerouslyAllowBrowser: true });
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: "You answer a question that the user photographed, using only the reference files provided. " +
              "First state the question as you read it. Then give a clear, direct answer. " +
              "After the answer, name the file (and page, if a PDF) the answer came from. " +
              "If the reference files do not contain the answer, say so plainly instead of guessing.",
      messages: [{ role: "user", content }],
    });
    let text = ""; $("answer").textContent = "";
    stream.on("text", (t) => { text += t; $("answer").textContent = text; });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") $("answer").textContent = "Claude declined to answer this question.";
    else if (!text) $("answer").textContent = "No answer came back. Please try again.";
  } catch (err) {
    console.error(err);
    const status = err?.status;
    alertLine(status === 401 ? "The API key was not accepted. Tap below to enter it again."
            : status === 429 ? "Too many requests right now. Wait a minute and try again."
            : `Something went wrong: ${err?.message || err}`);
    if (status === 401) { delete localStorage.apiKey; $("keyCard").style.display = "block"; }
  } finally { updateAsk(); }
};

showFiles();
