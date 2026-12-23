const workspace = document.getElementById("workspace");
const chatScroll = document.getElementById("chat-scroll");
const chatBox = document.getElementById("chat-box");
const form = document.getElementById("chat-form");
const input = document.getElementById("prompt");
const sendBtn = document.getElementById("send-btn");
const resetBtn = document.getElementById("reset-btn");
const followupBar = document.getElementById("followup-bar");
const searchPill = document.getElementById("search-pill");
const codePill = document.getElementById("code-pill");
const menuBtn = document.getElementById("menu-btn");
const sidebar = document.getElementById("sidebar");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");
const toastEl = document.getElementById("toast");
const modelSelect = document.getElementById("model-select");
const CSRF_TOKEN = document.querySelector('meta[name="csrf-token"]')?.content || "";
const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeImageDataUrl(url) {
  return typeof url === "string" && SAFE_IMAGE_DATA_URL_RE.test(url);
}

function sanitizeHtml(dirtyHtml) {
  const ALLOWED_TAGS = new Set([
    "P", "BR", "STRONG", "B", "EM", "I", "U", "S", "DEL", "CODE", "PRE",
    "BLOCKQUOTE", "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6",
    "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "HR", "A", "SPAN",
  ]);
  const DROP_TAGS = new Set([
    "SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "SVG", "MATH",
    "FORM", "INPUT", "BUTTON", "TEXTAREA", "SELECT", "LINK", "META",
    "BASE", "NOSCRIPT", "TEMPLATE",
  ]);
  const SAFE_CLASS_RE = /^(?:language-[a-zA-Z0-9_+-]+|hljs(?:-[a-zA-Z0-9_+-]+)?)$/;
  const SAFE_ALIGN = new Set(["left", "center", "right"]);

  const parser = new DOMParser();
  const doc = parser.parseFromString(String(dirtyHtml || ""), "text/html");

  function cloneSafe(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.nodeValue);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const tag = node.tagName.toUpperCase();
    if (DROP_TAGS.has(tag)) {
      return null;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      const frag = document.createDocumentFragment();
      node.childNodes.forEach((child) => {
        const safeChild = cloneSafe(child);
        if (safeChild) frag.appendChild(safeChild);
      });
      return frag;
    }

    const cleanEl = document.createElement(tag.toLowerCase());
    if (tag === "A") {
      const href = node.getAttribute("href") || "";
      try {
        const parsed = new URL(href, window.location.href);
        if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
          cleanEl.setAttribute("href", parsed.href);
          cleanEl.setAttribute("target", "_blank");
          cleanEl.setAttribute("rel", "noopener noreferrer");
        }
      } catch {
        // Ignore malformed URLs
      }
    } else if (tag === "CODE" || tag === "SPAN") {
      const cls = node.getAttribute("class") || "";
      const safeClasses = cls.split(/\s+/).filter((c) => SAFE_CLASS_RE.test(c));
      if (safeClasses.length) cleanEl.setAttribute("class", safeClasses.join(" "));
    } else if (tag === "TH" || tag === "TD") {
      const align = (node.getAttribute("align") || "").toLowerCase();
      if (SAFE_ALIGN.has(align)) cleanEl.setAttribute("align", align);
    }

    node.childNodes.forEach((child) => {
      const safeChild = cloneSafe(child);
      if (safeChild) cleanEl.appendChild(safeChild);
    });
    return cleanEl;
  }

  const out = document.createElement("div");
  doc.body.childNodes.forEach((child) => {
    const safeChild = cloneSafe(child);
    if (safeChild) out.appendChild(safeChild);
  });
  return out.innerHTML;
}

let activeMode = { search: false, code: false };
let toastTimer = null;
let currentChatId = null;
let currentChatMessages = [];

if (typeof marked !== "undefined") {
  marked.setOptions({ gfm: true, breaks: true });
}

function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2000);
}

// Mobile sidebar toggle
function toggleSidebar(force) {
  const open = typeof force === "boolean" ? force : !sidebar.classList.contains("open");
  if (open) {
    if (typeof closeHistory === "function") closeHistory();
    if (typeof closeGallery === "function") closeGallery();
    if (typeof closeSettings === "function") closeSettings();
  }
  sidebar.classList.toggle("open", open);
  sidebarBackdrop.classList.toggle("open", open);
}
menuBtn.addEventListener("click", () => toggleSidebar());
sidebarBackdrop.addEventListener("click", () => toggleSidebar(false));

// Sidebar icons & coming-soon placeholders
document.querySelectorAll(".side-icon").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tool = btn.dataset.tool;
    document.querySelectorAll(".side-icon").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    if (tool === "search") {
      searchPill.click();
    } else if (tool === "code") {
      codePill.click();
    } else if (tool === "history") {
      openHistory();
    } else if (tool === "settings") {
      openSettings("account");
    } else if (tool === "media") {
      openGallery();
    } else if (tool !== "chat") {
      showToast(`${btn.title} will be added soon`);
    }
    toggleSidebar(false);
  });
});

// ---------- File & Image Attach ----------
const attachBtn = document.getElementById("attach-btn");
const fileInput = document.getElementById("file-input");
const attachPreview = document.getElementById("attach-preview");
let currentAttachment = null;

function clearAttachment() {
  currentAttachment = null;
  fileInput.value = "";
  attachPreview.innerHTML = "";
  attachPreview.hidden = true;
}

function renderAttachmentPreview(att) {
  attachPreview.innerHTML = "";
  const chip = document.createElement("div");
  chip.className = "attach-chip";

  if (att.type === "image" && isSafeImageDataUrl(att.dataUrl)) {
    const img = document.createElement("img");
    img.src = att.dataUrl;
    img.className = "attach-thumb";
    img.alt = att.name;
    chip.appendChild(img);
  }

  const name = document.createElement("span");
  name.className = "attach-name";
  name.textContent = att.type === "image" ? att.name : `📄 ${att.name}`;

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "attach-remove";
  removeBtn.textContent = "✕";
  removeBtn.title = "Remove attachment";
  removeBtn.addEventListener("click", clearAttachment);

  chip.appendChild(name);
  chip.appendChild(removeBtn);
  attachPreview.appendChild(chip);
  attachPreview.hidden = false;
}

attachBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (file.size > 4 * 1024 * 1024) {
    showToast("File too large (max 4 MB)");
    fileInput.value = "";
    return;
  }

  const reader = new FileReader();
  if (file.type.startsWith("image/")) {
    reader.onload = () => {
      if (!isSafeImageDataUrl(reader.result)) {
        showToast("Unsupported image format (use PNG, JPG, WebP, or GIF)");
        fileInput.value = "";
        return;
      }
      currentAttachment = {
        type: "image",
        name: file.name,
        mimeType: file.type,
        dataUrl: reader.result,
      };
      renderAttachmentPreview(currentAttachment);
    };
    reader.readAsDataURL(file);
  } else {
    reader.onload = () => {
      currentAttachment = {
        type: "text",
        name: file.name,
        content: String(reader.result || "").slice(0, 15000),
      };
      renderAttachmentPreview(currentAttachment);
    };
    reader.readAsText(file);
  }
});

// Voice Input (Free Web Speech API)
const micBtn = document.getElementById("mic-btn");
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const isLocalhostHost = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const isSecureForMic = window.isSecureContext || isLocalhostHost;

if (!isSecureForMic) {
  micBtn.addEventListener("click", () => {
    showToast("Voice input needs HTTPS on mobile Wi-Fi (or open via localhost)");
  });
} else if (SpeechRecognition) {
  const recognition = new SpeechRecognition();
  recognition.lang = "en-IN";
  recognition.interimResults = true;
  recognition.continuous = true;
  let isListening = false;

  micBtn.addEventListener("click", () => {
    if (isListening) {
      recognition.stop();
    } else {
      try {
        recognition.start();
      } catch {
        showToast("Mic already starting — try again");
      }
    }
  });

  recognition.onstart = () => {
    isListening = true;
    micBtn.classList.add("is-listening");
    showToast("Listening... speak now");
  };

  recognition.onresult = (e) => {
    const transcript = Array.from(e.results)
      .map((r) => r[0].transcript)
      .join("");
    input.value = transcript;
    resizeTextarea();
  };

  recognition.onerror = (e) => {
    const err = e?.error || "";
    if (err === "not-allowed" || err === "service-not-allowed") {
      showToast("Mic permission blocked — allow microphone in browser settings");
    } else if (err === "no-speech") {
      showToast("No speech detected — try again");
    } else if (err === "network") {
      showToast("Speech service unavailable — check internet connection");
    } else {
      showToast("Mic error — check browser mic permission");
    }
  };

  recognition.onend = () => {
    isListening = false;
    micBtn.classList.remove("is-listening");
    input.focus();
  };
} else {
  micBtn.addEventListener("click", () => showToast("Voice input not supported in this browser"));
}

document.getElementById("code-top-btn").addEventListener("click", () => codePill.click());
document.getElementById("model-select").addEventListener("change", (e) => {
  showToast(`Switched to ${e.target.options[e.target.selectedIndex].text}`);
});

// Search & Code toggle pills
searchPill.addEventListener("click", () => {
  activeMode.search = !activeMode.search;
  searchPill.classList.toggle("active", activeMode.search);
});

codePill.addEventListener("click", () => {
  activeMode.code = !activeMode.code;
  codePill.classList.toggle("active", activeMode.code);
});

// Starter chips
document.querySelectorAll(".starter-chip").forEach((chip) => {
  chip.addEventListener("click", () => sendMessage(chip.dataset.prompt));
});

// Auto-expand textarea
function resizeTextarea() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 160) + "px";
}
input.addEventListener("input", resizeTextarea);

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

function scrollToBottom() {
  chatScroll.scrollTop = chatScroll.scrollHeight;
}

function renderMarkdown(rawText) {
  if (typeof marked !== "undefined") {
    return sanitizeHtml(marked.parse(rawText, { gfm: true, breaks: true }));
  }
  return escapeHtml(rawText).replace(/\n/g, "<br>");
}

async function copyTextToClipboard(text) {
  const value = String(text ?? "");
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to legacy textarea copy fallback for mobile/HTTP
    }
  }
  const ta = document.createElement("textarea");
  ta.value = value;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-9999px";
  ta.style.left = "-9999px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

function enhanceCodeBlocks(container) {
  container.querySelectorAll("pre").forEach((pre) => {
    if (pre.parentElement.classList.contains("code-block-wrap")) return;
    const codeEl = pre.querySelector("code");
    if (!codeEl) return;

    // Highlight syntax if highlight.js is loaded
    if (typeof hljs !== "undefined") {
      hljs.highlightElement(codeEl);
    }

    // Detect language name (e.g., python, cpp, javascript)
    const langClass = [...codeEl.classList].find((c) => c.startsWith("language-"));
    const lang = langClass ? langClass.replace("language-", "") : "code";

    const wrap = document.createElement("div");
    wrap.className = "code-block-wrap";

    const header = document.createElement("div");
    header.className = "code-block-header";
    const langSpan = document.createElement("span");
    langSpan.className = "code-lang";
    langSpan.textContent = lang;
    header.appendChild(langSpan);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "code-copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(codeEl.innerText);
      if (ok) {
        copyBtn.textContent = "Copied";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
      } else {
        showToast("Could not copy — select and copy manually");
      }
    });

    header.appendChild(copyBtn);
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(header);
    wrap.appendChild(pre);
  });
}

function formatTime() {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function attachMessageActions(container, rawText) {
  const actions = document.createElement("div");
  actions.className = "msg-actions";

  const time = document.createElement("span");
  time.textContent = formatTime();

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "action-link";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(rawText);
    if (ok) {
      copyBtn.textContent = "Copied";
      setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
    } else {
      showToast("Could not copy — select and copy manually");
    }
  });

  actions.appendChild(time);
  actions.appendChild(copyBtn);
  container.appendChild(actions);
}

function renderFollowups(replyText) {
  followupBar.innerHTML = "";
  const lower = replyText.toLowerCase();
  let suggestions = ["Summarize briefly", "Explain in detail", "Give an example"];

  if (lower.includes("score") || lower.includes("match") || lower.includes("odi") || lower.includes("runs")) {
    suggestions = ["Show full batting scorecard", "Bowling figures", "Next match schedule"];
  } else if (replyText.includes("```")) {
    suggestions = ["Explain line by line", "Optimize this code", "Show edge cases"];
  }

  suggestions.forEach((label) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "followup-chip";
    btn.textContent = label;
    btn.addEventListener("click", () => {
      followupBar.innerHTML = "";
      sendMessage(label);
    });
    followupBar.appendChild(btn);
  });
}

function createMessageElement(role) {
  workspace.classList.remove("is-empty");
  const wrapper = document.createElement("article");
  wrapper.className = `msg ${role}`;

  if (role === "assistant") {
    const meta = document.createElement("div");
    meta.className = "assistant-meta";
    meta.innerHTML = `<span class="assistant-dot"></span><span>Naoxy</span>`;
    wrapper.appendChild(meta);
  }

  const body = document.createElement("div");
  body.className = "msg-body";
  wrapper.appendChild(body);
  chatBox.appendChild(wrapper);
  return { wrapper, body };
}

function addUserMessage(text) {
  const { wrapper, body } = createMessageElement("user");
  body.textContent = text;
  attachMessageActions(wrapper, text);
  scrollToBottom();
}

function addThinkingIndicator() {
  const { wrapper, body } = createMessageElement("assistant");
  body.innerHTML = `
    <div class="thinking-state">
      <span class="pulse-dot"></span>
      <span class="thinking-label">Thinking...</span>
    </div>
  `;
  const label = body.querySelector(".thinking-label");
  const t1 = setTimeout(() => {
    if (label) label.textContent = "Searching live sources...";
  }, 2400);
  const t2 = setTimeout(() => {
    if (label) label.textContent = "Almost ready...";
  }, 6500);

  wrapper.dataset.timers = JSON.stringify([t1, t2]);
  scrollToBottom();
  return wrapper;
}

function clearThinking(node) {
  JSON.parse(node.dataset.timers || "[]").forEach(clearTimeout);
  node.remove();
}

async function resetSession() {
  currentChatId = null;
  currentChatMessages = [];
  chatBox.innerHTML = "";
  followupBar.innerHTML = "";
  workspace.classList.add("is-empty");
  input.disabled = false;
  sendBtn.disabled = false;
  input.value = "";
  resizeTextarea();
  toggleSidebar(false);

  try {
    await fetch("/reset", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": CSRF_TOKEN,
      },
      body: JSON.stringify({}),
    });
  } catch (err) {
    console.warn("Reset request failed:", err);
  }
  input.focus();
}

resetBtn.addEventListener("click", resetSession);
resetSession();

let activeAbortController = null;
const SEND_ICON_SVG = sendBtn.innerHTML;
const STOP_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5"></rect></svg>`;

function setGeneratingState(isGenerating) {
  input.disabled = isGenerating;
  sendBtn.disabled = false;
  sendBtn.classList.toggle("is-stopping", isGenerating);
  sendBtn.setAttribute("aria-label", isGenerating ? "Stop generating" : "Send message");
  sendBtn.innerHTML = isGenerating ? STOP_ICON_SVG : SEND_ICON_SVG;
  sendBtn.type = isGenerating ? "button" : "submit";
}

sendBtn.addEventListener("click", () => {
  if (activeAbortController) {
    activeAbortController.abort();
  }
});

async function sendMessage(text) {
  if (!text && !currentAttachment) return;
  if (activeAbortController) return;

  const sentAttachment = currentAttachment;
  if (sentAttachment && sentAttachment.type === "image") saveImageToGallery(sentAttachment);
  const displayText = sentAttachment
    ? (text ? `📎 ${sentAttachment.name}\n${text}` : `📎 ${sentAttachment.name}`)
    : text;

  followupBar.innerHTML = "";
  addUserMessage(displayText);
  input.value = "";
  clearAttachment();
  resizeTextarea();

  activeAbortController = new AbortController();
  setGeneratingState(true);

  const thinkingNode = addThinkingIndicator();
  let assistantWrapper = null;
  let assistantBody = null;
  let rawAccumulated = "";
  let finalReply = "";
  let streamError = false;
  let lastRender = 0;

  function ensureAssistantBubble() {
    if (!assistantBody) {
      clearThinking(thinkingNode);
      const el = createMessageElement("assistant");
      assistantWrapper = el.wrapper;
      assistantBody = el.body;
      assistantBody.classList.add("is-streaming");
    }
  }

  function processSsePart(part) {
    if (!part || !part.startsWith("data: ")) return "continue";
    let payload;
    try {
      payload = JSON.parse(part.slice(6));
    } catch {
      return "continue";
    }

    if (payload.type === "status") {
      const label = thinkingNode.querySelector(".thinking-label");
      if (label) label.textContent = payload.text;
    } else if (payload.type === "reset_stream") {
      rawAccumulated = "";
      finalReply = "";
      if (assistantBody) {
        assistantBody.innerHTML = "";
      }
    } else if (payload.type === "token") {
      ensureAssistantBubble();
      rawAccumulated += payload.text;
      const now = performance.now();
      if (now - lastRender >= 40) {
        lastRender = now;
        assistantBody.innerHTML = renderMarkdown(rawAccumulated);
        scrollToBottom();
      }
    } else if (payload.type === "done") {
      finalReply = payload.reply || rawAccumulated;
    } else if (payload.type === "ended") {
      clearThinking(thinkingNode);
      const banner = document.createElement("div");
      banner.className = "info-banner";
      banner.textContent = payload.reply;
      chatBox.appendChild(banner);
      scrollToBottom();
      return "stop";
    } else if (payload.type === "error") {
      streamError = true;
      ensureAssistantBubble();
      finalReply = payload.text;
    } else if (payload.type === "login_required") {
      clearThinking(thinkingNode);
      openLoginModal(payload.text);
      return "stop";
    }
    return "continue";
  }

  try {
    const res = await fetch("/chat_stream", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": CSRF_TOKEN,
      },
      signal: activeAbortController.signal,
      body: JSON.stringify({
        message: text || `Please inspect the attached file: ${sentAttachment.name}`,
        model: modelSelect ? modelSelect.value : "naoxy-pro",
        search: activeMode.search,
        code: activeMode.code,
        attachment: sentAttachment,
      }),
    });

    if (res.status === 401) {
      clearThinking(thinkingNode);
      let msg = "Please sign in to continue chatting.";
      try {
        const errData = await res.json();
        if (errData && errData.reply) msg = errData.reply;
      } catch {
        // Ignore parse error
      }
      openLoginModal(msg);
      return;
    }

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";

      for (const part of parts) {
        if (processSsePart(part) === "stop") return;
      }
    }

    // Flush any trailing SSE event left in the buffer
    if (buffer.trim()) {
      for (const part of buffer.split("\n\n")) {
        if (processSsePart(part) === "stop") return;
      }
    }

    if (assistantBody) {
      assistantBody.classList.remove("is-streaming");
      const textToShow = finalReply || rawAccumulated;
      assistantBody.innerHTML = renderMarkdown(textToShow);
      enhanceCodeBlocks(assistantBody);
      attachMessageActions(assistantWrapper, textToShow);
      if (!streamError && textToShow) {
        saveMessageToHistory("user", displayText);
        saveMessageToHistory("assistant", textToShow);
        renderFollowups(textToShow);
      }
    } else {
      clearThinking(thinkingNode);
    }
  } catch (err) {
    if (err.name === "AbortError") {
      if (assistantBody) {
        assistantBody.classList.remove("is-streaming");
        const partial = rawAccumulated.trim();
        if (partial) {
          assistantBody.innerHTML = renderMarkdown(partial);
          enhanceCodeBlocks(assistantBody);
          attachMessageActions(assistantWrapper, partial);
          saveMessageToHistory("user", displayText);
          saveMessageToHistory("assistant", partial);
        }
      } else {
        clearThinking(thinkingNode);
      }
      showToast("Generation stopped");
    } else {
      clearThinking(thinkingNode);
      const { body } = createMessageElement("assistant");
      body.textContent = "Unable to reach the server.";
    }
  } finally {
    activeAbortController = null;
    setGeneratingState(false);
    scrollToBottom();
    input.focus();
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  sendMessage(input.value.trim());
});

// ---------- Saved Chat History (localStorage) ----------
const HISTORY_KEY = "naoxy_chat_history";
const historyPanel = document.getElementById("history-panel");
const historyBackdrop = document.getElementById("history-backdrop");
const historyList = document.getElementById("history-list");
const closeHistoryBtn = document.getElementById("close-history-btn");
const clearHistoryBtn = document.getElementById("clear-history-btn");

function loadAllChats() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
}

function saveAllChats(chats) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(chats));
  } catch {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(chats.slice(0, 10)));
      showToast("Storage nearly full — kept latest 10 chats");
    } catch {
      showToast("Chat storage full — clear gallery or old chats");
    }
  }
}

function saveMessageToHistory(role, text) {
  if (!text) return;
  if (!currentChatId) {
    currentChatId = "chat_" + Date.now();
  }
  currentChatMessages.push({ role, text });

  const chats = loadAllChats();
  const title =
    currentChatMessages.find((m) => m.role === "user")?.text.slice(0, 40) || "New Chat";

  const idx = chats.findIndex((c) => c.id === currentChatId);
  const entry = {
    id: currentChatId,
    title,
    updatedAt: Date.now(),
    messages: currentChatMessages,
  };

  if (idx >= 0) {
    chats.splice(idx, 1);
  }
  chats.unshift(entry);
  saveAllChats(chats.slice(0, 30)); // Keep latest 30 chats
}

function renderHistoryList() {
  const chats = loadAllChats();
  historyList.innerHTML = "";

  if (chats.length === 0) {
    historyList.innerHTML = `<div class="history-empty">No saved chats yet.</div>`;
    return;
  }

  chats.forEach((chat) => {
    const item = document.createElement("div");
    item.className = "history-item" + (chat.id === currentChatId ? " active" : "");

    const titleEl = document.createElement("span");
    titleEl.className = "history-item-title";
    titleEl.textContent = chat.title;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "history-item-del";
    delBtn.textContent = "✕";
    delBtn.title = "Delete chat";
    delBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(`Delete "${chat.title}"?`)) return;
      const updated = loadAllChats().filter((c) => c.id !== chat.id);
      saveAllChats(updated);
      if (chat.id === currentChatId) {
        await resetSession();
      }
      renderHistoryList();
      showToast("Chat deleted");
    });

    item.addEventListener("click", () => {
      openSavedChat(chat);
      closeHistory();
    });

    item.appendChild(titleEl);
    item.appendChild(delBtn);
    historyList.appendChild(item);
  });
}

async function openSavedChat(chat) {
  chatBox.innerHTML = "";
  followupBar.innerHTML = "";
  workspace.classList.remove("is-empty");
  currentChatId = chat.id;
  currentChatMessages = [...chat.messages];

  chat.messages.forEach((m) => {
    const { wrapper, body } = createMessageElement(m.role);
    if (m.role === "user") {
      body.textContent = m.text;
    } else {
      body.innerHTML = renderMarkdown(m.text);
      if (typeof enhanceCodeBlocks === "function") {
        enhanceCodeBlocks(body);
      }
    }
    attachMessageActions(wrapper, m.text);
  });

  scrollToBottom();
  input.disabled = false;
  sendBtn.disabled = false;
  input.focus();

  // Sync saved conversation history back to Flask memory
  try {
    const res = await fetch("/load_chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": CSRF_TOKEN,
      },
      body: JSON.stringify({ messages: chat.messages }),
    });
    if (!res.ok) throw new Error("Failed to sync chat");
  } catch (err) {
    console.warn("Could not sync saved chat to server:", err);
    showToast("Chat opened (context sync failed)");
  }
}

function openHistory() {
  toggleSidebar(false);
  if (typeof closeGallery === "function") closeGallery();
  if (typeof closeSettings === "function") closeSettings();
  renderHistoryList();
  historyPanel.classList.add("open");
  historyBackdrop.classList.add("open");
}

function closeHistory() {
  historyPanel.classList.remove("open");
  historyBackdrop.classList.remove("open");
}

closeHistoryBtn.addEventListener("click", closeHistory);
historyBackdrop.addEventListener("click", closeHistory);
clearHistoryBtn.addEventListener("click", async () => {
  if (!loadAllChats().length) {
    showToast("No saved chats to clear");
    return;
  }
  if (!confirm("Clear all saved chat history? This cannot be undone.")) return;
  localStorage.removeItem(HISTORY_KEY);
  await resetSession();
  renderHistoryList();
  showToast("History cleared");
});

// ---------- Settings Modal ----------
const PROFILE_KEY = "naoxy_user_profile";
const settingsModal = document.getElementById("settings-modal");
const settingsBackdrop = document.getElementById("settings-backdrop");
const closeSettingsBtn = document.getElementById("close-settings-btn");
const settingsTabs = document.querySelectorAll(".settings-tab");
const settingsPanes = document.querySelectorAll(".settings-pane");

const accountForm = document.getElementById("account-form");
const accountNameInput = document.getElementById("account-name");
const accountEmailInput = document.getElementById("account-email");
const settingsAvatarPreview = document.getElementById("settings-avatar-preview");
const settingsNamePreview = document.getElementById("settings-name-preview");
const settingsEmailPreview = document.getElementById("settings-email-preview");
const topAvatar = document.querySelector(".avatar");

function getDefaultProfile() {
  return {
    name: (document.body.dataset.userName || "Guest").trim(),
    email: (document.body.dataset.userEmail || "").trim(),
  };
}

function loadProfile() {
  try {
    return JSON.parse(localStorage.getItem(PROFILE_KEY)) || getDefaultProfile();
  } catch {
    return getDefaultProfile();
  }
}

function applyProfileUI(profile) {
  const defaults = getDefaultProfile();
  const displayName = (profile.name || defaults.name || "Guest").trim();
  const displayEmail = (profile.email || "").trim();
  const initial = displayName.charAt(0).toUpperCase() || "G";

  accountNameInput.value = displayName;
  accountEmailInput.value = displayEmail;
  settingsAvatarPreview.textContent = initial;
  settingsNamePreview.textContent = displayName;
  settingsEmailPreview.textContent = displayEmail || "No email set";

  if (topAvatar) {
    topAvatar.textContent = initial;
    topAvatar.title = displayName;
  }
}

function openSettings(defaultTab = "account") {
  toggleSidebar(false);
  if (typeof closeHistory === "function") closeHistory();
  if (typeof closeGallery === "function") closeGallery();
  applyProfileUI(loadProfile());
  switchSettingsTab(defaultTab);
  settingsModal.classList.add("open");
  settingsBackdrop.classList.add("open");
}

function closeSettings() {
  settingsModal.classList.remove("open");
  settingsBackdrop.classList.remove("open");
}

function switchSettingsTab(tabName) {
  settingsTabs.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  settingsPanes.forEach((pane) => {
    pane.classList.toggle("active", pane.id === `pane-${tabName}`);
  });
}

settingsTabs.forEach((btn) => {
  btn.addEventListener("click", () => switchSettingsTab(btn.dataset.tab));
});

closeSettingsBtn.addEventListener("click", closeSettings);
settingsBackdrop.addEventListener("click", closeSettings);

if (topAvatar) {
  topAvatar.style.cursor = "pointer";
  topAvatar.addEventListener("click", () => openSettings("account"));
}

accountForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const updated = {
    name: accountNameInput.value.trim() || getDefaultProfile().name || "Guest",
    email: accountEmailInput.value.trim(),
  };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
  applyProfileUI(updated);
  showToast("Account saved");
});

document.getElementById("export-chats-btn").addEventListener("click", () => {
  const chats = loadAllChats();
  if (!chats.length) {
    showToast("No chats to export yet");
    return;
  }
  const blob = new Blob([JSON.stringify(chats, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "naoxy-chat-history.json";
  a.click();
  URL.revokeObjectURL(url);
  showToast("Chats exported");
});

document.getElementById("settings-clear-btn").addEventListener("click", async () => {
  if (!loadAllChats().length) {
    showToast("No saved chats to clear");
    return;
  }
  if (!confirm("Clear all saved chat history? This cannot be undone.")) return;
  localStorage.removeItem(HISTORY_KEY);
  await resetSession();
  if (typeof renderHistoryList === "function") renderHistoryList();
  showToast("All chats cleared");
});

const reportForm = document.getElementById("report-form");
const reportType = document.getElementById("report-type");
const reportText = document.getElementById("report-text");

function buildReportBody() {
  const profile = loadProfile();
  return `Issue Type: ${reportType.value}\nUser: ${profile.name}\nDate: ${new Date().toLocaleString()}\n\nDetails:\n${reportText.value.trim()}`;
}

reportForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const subject = encodeURIComponent(`[Naoxy AI] ${reportType.value}`);
  const body = encodeURIComponent(buildReportBody());
  window.location.href = `mailto:ubuntunaoxy@gmail.com?subject=${subject}&body=${body}`;
  showToast("Opening email app...");
});

document.getElementById("copy-report-btn").addEventListener("click", async () => {
  if (!reportText.value.trim()) {
    showToast("Describe the issue first");
    return;
  }
  const ok = await copyTextToClipboard(buildReportBody());
  showToast(ok ? "Report copied to clipboard" : "Could not copy automatically");
});

// Load saved profile initial on page startup
applyProfileUI(loadProfile());

// ---------- Custom Sleek Dropdowns ----------
function enhanceSelect(selectEl, fullWidth = false) {
  if (!selectEl || selectEl.dataset.enhanced) return;
  selectEl.dataset.enhanced = "true";
  selectEl.classList.add("native-select-hidden");

  const wrapper = document.createElement("div");
  wrapper.className = "custom-select" + (fullWidth ? " full-width" : "");

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "custom-select-trigger";

  const labelSpan = document.createElement("span");
  const SVG_NS = "http://www.w3.org/2000/svg";
  const chevron = document.createElementNS(SVG_NS, "svg");
  chevron.setAttribute("viewBox", "0 0 24 24");
  chevron.setAttribute("fill", "none");
  chevron.setAttribute("stroke", "currentColor");
  chevron.setAttribute("stroke-width", "2");
  chevron.setAttribute("stroke-linecap", "round");
  chevron.setAttribute("stroke-linejoin", "round");
  chevron.classList.add("custom-select-chevron");
  const poly = document.createElementNS(SVG_NS, "polyline");
  poly.setAttribute("points", "6 9 12 15 18 9");
  chevron.appendChild(poly);

  trigger.appendChild(labelSpan);
  trigger.appendChild(chevron);

  const menu = document.createElement("div");
  menu.className = "custom-select-menu";

  function syncUI() {
    const activeOpt = selectEl.options[selectEl.selectedIndex];
    labelSpan.textContent = activeOpt ? activeOpt.textContent : "";
    menu.querySelectorAll(".custom-select-option").forEach((btn) => {
      btn.classList.toggle("selected", btn.dataset.value === selectEl.value);
    });
  }

  Array.from(selectEl.options).forEach((opt) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "custom-select-option";
    item.dataset.value = opt.value;
    const optLabel = document.createElement("span");
    optLabel.textContent = opt.textContent;
    const optCheck = document.createElement("span");
    optCheck.className = "custom-select-check";
    optCheck.textContent = "✓";
    item.appendChild(optLabel);
    item.appendChild(optCheck);

    item.addEventListener("click", () => {
      selectEl.value = opt.value;
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      syncUI();
      wrapper.classList.remove("open");
    });

    menu.appendChild(item);
  });

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    const wasOpen = wrapper.classList.contains("open");
    document.querySelectorAll(".custom-select.open").forEach((el) => el.classList.remove("open"));
    if (!wasOpen) wrapper.classList.add("open");
  });

  syncUI();
  wrapper.appendChild(trigger);
  wrapper.appendChild(menu);
  selectEl.parentNode.insertBefore(wrapper, selectEl.nextSibling);
}

// Close open custom dropdowns on outside click
document.addEventListener("click", () => {
  document.querySelectorAll(".custom-select.open").forEach((el) => el.classList.remove("open"));
});

enhanceSelect(document.getElementById("model-select"), false);
enhanceSelect(document.getElementById("report-type"), true);

// ---------- Notifications ("What's New") Dropdown ----------
const NOTIF_READ_KEY = "naoxy_notif_read_v1";
const notifBtn = document.getElementById("notif-btn");
const notifDot = document.getElementById("notif-dot");
const notifDropdown = document.getElementById("notif-dropdown");
const notifMarkRead = document.getElementById("notif-mark-read");

function syncNotifState() {
  const isRead = localStorage.getItem(NOTIF_READ_KEY) === "true";
  if (notifDot) notifDot.hidden = isRead;
  if (notifDropdown) {
    notifDropdown.querySelectorAll(".notif-item").forEach((item) => {
      if (isRead) item.classList.remove("unread");
    });
  }
}

function closeNotifDropdown() {
  if (!notifDropdown || !notifBtn) return;
  notifDropdown.classList.remove("open");
  notifBtn.setAttribute("aria-expanded", "false");
}

function markAllNotifsRead() {
  localStorage.setItem(NOTIF_READ_KEY, "true");
  syncNotifState();
}

if (notifBtn && notifDropdown) {
  notifBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = notifDropdown.classList.toggle("open");
    notifBtn.setAttribute("aria-expanded", String(isOpen));
    document.querySelectorAll(".custom-select.open").forEach((el) => el.classList.remove("open"));
  });

  notifDropdown.addEventListener("click", (e) => e.stopPropagation());

  if (notifMarkRead) {
    notifMarkRead.addEventListener("click", () => {
      markAllNotifsRead();
      showToast("All updates marked as read");
    });
  }

  document.addEventListener("click", closeNotifDropdown);

  syncNotifState();
}

// ---------- Media Gallery Drawer ----------
const GALLERY_KEY = "naoxy_gallery_images";
const galleryPanel = document.getElementById("gallery-panel");
const galleryBackdrop = document.getElementById("gallery-backdrop");
const galleryGrid = document.getElementById("gallery-grid");
const closeGalleryBtn = document.getElementById("close-gallery-btn");
const clearGalleryBtn = document.getElementById("clear-gallery-btn");

const lightbox = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightbox-img");
const lightboxName = document.getElementById("lightbox-name");
const lightboxDownload = document.getElementById("lightbox-download");
const lightboxClose = document.getElementById("lightbox-close");

function loadGallery() {
  try {
    return JSON.parse(localStorage.getItem(GALLERY_KEY)) || [];
  } catch {
    return [];
  }
}

function saveImageToGallery(att) {
  if (!att || att.type !== "image" || !isSafeImageDataUrl(att.dataUrl)) return;
  const items = loadGallery();
  items.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: att.name || "image.png",
    dataUrl: att.dataUrl,
    date: new Date().toLocaleDateString(),
  });
  // Keep latest 12 images to stay within browser storage limits
  const trimmed = items.slice(0, 12);
  try {
    localStorage.setItem(GALLERY_KEY, JSON.stringify(trimmed));
  } catch {
    // If storage is full, keep only the newest few images
    try {
      localStorage.setItem(GALLERY_KEY, JSON.stringify(trimmed.slice(0, 4)));
    } catch {
      showToast("Gallery storage full — clear old images");
    }
  }
}

function openLightbox(item) {
  if (!item || !isSafeImageDataUrl(item.dataUrl)) return;
  lightboxImg.src = item.dataUrl;
  lightboxName.textContent = item.name;
  lightboxDownload.href = item.dataUrl;
  lightboxDownload.download = item.name;
  lightboxDownload.rel = "noopener noreferrer";
  lightbox.classList.add("open");
}

function closeLightbox() {
  lightbox.classList.remove("open");
}

function renderGallery() {
  const items = loadGallery();
  galleryGrid.innerHTML = "";

  if (!items.length) {
    galleryGrid.innerHTML = `<div class="gallery-empty">No images yet.<br />Attach a screenshot or photo in chat and it will appear here automatically.</div>`;
    return;
  }

  items.forEach((item) => {
    if (!item || !isSafeImageDataUrl(item.dataUrl)) return;
    const card = document.createElement("div");
    card.className = "gallery-card";

    const img = document.createElement("img");
    img.src = item.dataUrl;
    img.alt = item.name;

    const meta = document.createElement("div");
    meta.className = "gallery-card-meta";
    meta.textContent = item.name;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "gallery-card-del";
    delBtn.title = "Delete image";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const updated = loadGallery().filter((x) => x.id !== item.id);
      localStorage.setItem(GALLERY_KEY, JSON.stringify(updated));
      renderGallery();
      showToast("Image removed");
    });

    card.addEventListener("click", () => openLightbox(item));
    card.appendChild(img);
    card.appendChild(meta);
    card.appendChild(delBtn);
    galleryGrid.appendChild(card);
  });
}

function openGallery() {
  toggleSidebar(false);
  if (typeof closeHistory === "function") closeHistory();
  if (typeof closeSettings === "function") closeSettings();
  renderGallery();
  galleryPanel.classList.add("open");
  galleryBackdrop.classList.add("open");
}

function closeGallery() {
  galleryPanel.classList.remove("open");
  galleryBackdrop.classList.remove("open");
}

closeGalleryBtn.addEventListener("click", closeGallery);
galleryBackdrop.addEventListener("click", closeGallery);
lightboxClose.addEventListener("click", closeLightbox);
lightbox.addEventListener("click", (e) => {
  if (e.target === lightbox) closeLightbox();
});

clearGalleryBtn.addEventListener("click", () => {
  if (!loadGallery().length) {
    showToast("Gallery is already empty");
    return;
  }
  if (!confirm("Delete all saved images from Gallery? This cannot be undone.")) return;
  localStorage.removeItem(GALLERY_KEY);
  renderGallery();
  showToast("Gallery cleared");
});

// ---------- Upgrade / Plans Modal ----------
const upgradeBtn = document.getElementById("upgrade-btn");
const upgradeModal = document.getElementById("upgrade-modal");
const upgradeBackdrop = document.getElementById("upgrade-backdrop");
const closeUpgradeBtn = document.getElementById("close-upgrade-btn");
const upgradeStayBtn = document.getElementById("upgrade-stay-btn");
const upgradeRequestBtn = document.getElementById("upgrade-request-btn");

function openUpgradeModal() {
  if (!upgradeModal || !upgradeBackdrop) return;
  upgradeModal.classList.add("open");
  upgradeBackdrop.classList.add("open");
}

function closeUpgradeModal() {
  if (!upgradeModal || !upgradeBackdrop) return;
  upgradeModal.classList.remove("open");
  upgradeBackdrop.classList.remove("open");
}

if (upgradeBtn) upgradeBtn.addEventListener("click", openUpgradeModal);
if (closeUpgradeBtn) closeUpgradeBtn.addEventListener("click", closeUpgradeModal);
if (upgradeStayBtn) upgradeStayBtn.addEventListener("click", closeUpgradeModal);
if (upgradeBackdrop) upgradeBackdrop.addEventListener("click", closeUpgradeModal);

if (upgradeRequestBtn) {
  upgradeRequestBtn.addEventListener("click", () => {
    closeUpgradeModal();
    if (typeof openSettings === "function") openSettings("report");
  });
}

// ---------- Login Required Modal ----------
const loginModal = document.getElementById("login-modal");
const loginModalBackdrop = document.getElementById("login-modal-backdrop");
const loginModalText = document.getElementById("login-modal-text");
const closeLoginModalBtn = document.getElementById("close-login-modal-btn");

function openLoginModal(message) {
  if (message && loginModalText) loginModalText.textContent = message;
  if (loginModal && loginModalBackdrop) {
    loginModal.classList.add("open");
    loginModalBackdrop.classList.add("open");
  }
}

function closeLoginModal() {
  if (loginModal && loginModalBackdrop) {
    loginModal.classList.remove("open");
    loginModalBackdrop.classList.remove("open");
  }
}

if (closeLoginModalBtn) closeLoginModalBtn.addEventListener("click", closeLoginModal);
if (loginModalBackdrop) loginModalBackdrop.addEventListener("click", closeLoginModal);

// Unified Escape handler for all overlays and menus
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeLoginModal();
  closeUpgradeModal();
  closeLightbox();
  closeGallery();
  closeSettings();
  closeHistory();
  closeNotifDropdown();
  toggleSidebar(false);
  document.querySelectorAll(".custom-select.open").forEach((el) => el.classList.remove("open"));
});