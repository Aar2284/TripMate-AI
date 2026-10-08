/* TripMate AI — chat page logic (step 3.5).
   WebSocket client for /ws/trip: bubbles + markdown, char-by-char typing
   effect on the final answer, live agent-feed panel updates, error banner
   with apology + retry, and the landing → chat auto-send handoff.

   Server protocol (see app.py):
     client → {"type":"start","message":str,"thread_id":str|null}
     server → agent_start|agent_thought|agent_error|agent_retry|
              budget_update|status   {type, detail}
              message                {type, content, final}
              done     {type, thread_id, answer, llm_calls, phase, itinerary_json}
              error    {type, detail}                                */

const THREAD_KEY = "travel_thread_id";
const ITINERARY_PREFIX = "trip_itinerary_";
const MAX_QUERY_CHARS = 4000;
const TYPE_TICK_MS = 16;

const state = {
    ws: null,
    wsPromise: null,
    running: false,
    threadId: null,
    lastMessage: "",
    bubble: null,      // AI bubble element for the current trip
    buffer: "",        // full answer (authoritative once done arrives)
    shown: 0,          // chars rendered so far by the typing effect
    typingTimer: null,
    dotsShown: false,
};

/* ---------------------------------------------------------------- utils */

/* escapeHtml lives in static/summary.js (loaded first). */

function renderMarkdown(text) {
    try {
        if (window.marked) return marked.parse(text);
    } catch (e) { /* fall through */ }
    return escapeHtml(text).replace(/\n/g, "<br>");
}

function nowStamp() {
    return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function el(id) {
    return document.getElementById(id);
}

/* ------------------------------------------------------- composer input */

function quickPrompt(text) {
    const input = el("chatInput");
    if (!input) return;
    input.value = text;
    input.focus();
    autoGrow(input);
}

function autoGrow(input) {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 160) + "px";
}

/* ---------------------------------------------------------- bubbles/scroll */

function messagesScroller() {
    return el("messages");
}

function nearBottom() {
    const m = messagesScroller();
    if (!m) return true;
    return m.scrollHeight - m.scrollTop - m.clientHeight < 140;
}

function scrollToEnd(force) {
    const m = messagesScroller();
    if (!m) return;
    if (force || nearBottom()) m.scrollTop = m.scrollHeight;
}

function hideChips() {
    const chips = document.querySelector(".chat-chips");
    if (chips) chips.classList.add("hidden");
}

function appendUserBubble(text) {
    const inner = el("messagesInner");
    if (!inner) return null;
    const row = document.createElement("div");
    row.className = "row user";
    row.innerHTML =
        '<div class="bubble">' + escapeHtml(text) +
        '<span class="stamp">' + nowStamp() + "</span></div>";
    inner.insertBefore(row, el("chatError") || el("typing"));
    scrollToEnd(true);
    return row;
}

function ensureAiBubble() {
    const inner = el("messagesInner");
    if (!inner) return null;
    const row = document.createElement("div");
    row.className = "row ai";
    row.innerHTML =
        '<div class="bubble"><div class="md"></div>' +
        '<span class="stamp hidden">' + nowStamp() + "</span></div>";
    inner.insertBefore(row, el("chatError") || el("typing"));
    state.bubble = row;
    return row;
}

function renderCurrentAnswer() {
    if (!state.bubble) return;
    const md = state.bubble.querySelector(".md");
    if (!md) return;
    const partial = state.buffer.slice(0, state.shown);
    const caret = state.shown < state.buffer.length
        ? '<span class="caret" aria-hidden="true"></span>'
        : "";
    md.innerHTML = renderMarkdown(partial) + caret;
    scrollToEnd(false);
}

/* ------------------------------------------------------- typing effect */

function showTypingDots() {
    const t = el("typing");
    if (!t) return;
    t.classList.remove("hidden");
    t.setAttribute("aria-hidden", "false");
    state.dotsShown = true;
    scrollToEnd(true);
}

function hideTypingDots() {
    const t = el("typing");
    if (!t) return;
    t.classList.add("hidden");
    t.setAttribute("aria-hidden", "true");
    state.dotsShown = false;
}

function startTyping() {
    if (state.typingTimer) return;
    state.typingTimer = setInterval(() => {
        const pending = state.buffer.length - state.shown;
        if (pending <= 0) {
            stopTyping();
            return;
        }
        // fast while the backlog is long, easing out near the end
        const step = Math.min(6, Math.max(2, Math.ceil(pending * 0.05)));
        state.shown = Math.min(state.buffer.length, state.shown + step);
        renderCurrentAnswer();
    }, TYPE_TICK_MS);
}

function stopTyping() {
    if (state.typingTimer) {
        clearInterval(state.typingTimer);
        state.typingTimer = null;
    }
    if (state.buffer && state.shown < state.buffer.length) {
        state.shown = state.buffer.length;
        renderCurrentAnswer();
    }
}

/* --------------------------------------------------------- agent panel */

function setAgentPanel(name, detail) {
    const nameEl = el("agentName");
    const detailEl = el("agentDetail");
    if (nameEl && name) nameEl.textContent = name;
    if (detailEl && detail) {
        const clean = String(detail);
        detailEl.textContent = clean.length > 180 ? clean.slice(0, 177) + "…" : clean;
    }
}

function trackNode(agent) {
    if (!agent) return null;
    return document.querySelector('.agent-track li[data-agent="' + agent + '"]');
}

function activateNode(agent) {
    const node = trackNode(agent);
    if (!node) return;
    document.querySelectorAll(".agent-track li.active").forEach((n) => {
        if (n !== node) n.classList.remove("active");
    });
    node.classList.add("active");
    node.classList.remove("done");
}

function finishNode(agent) {
    const node = trackNode(agent);
    if (!node) return;
    node.classList.remove("active");
    node.classList.add("done");
}

function finishAllNodes() {
    document.querySelectorAll(".agent-track li").forEach((n) => {
        n.classList.remove("active");
        n.classList.add("done");
    });
}

/* Which track node does this detail talk about? */
function nodeFor(detail) {
    const d = String(detail).toLowerCase();
    if (d.includes("flight")) return "flight";
    if (d.includes("hotel") || d.includes("stay")) return "hotel";
    if (d.includes("activity") || d.includes("things to do") || d.includes("day-card"))
        return "activity";
    if (
        d.includes("budget") || d.includes("approved") || d.includes("recheck") ||
        d.includes("rejected") || d.includes("recalculating") || d.includes("gate")
    )
        return "budget";
    if (
        d.includes("manager") || d.includes("request") ||
        d.includes("assembling") || d.includes("replan") || d.includes("parsed trip")
    )
        return "manager";
    return null;
}

const AGENT_LABEL = {
    manager: "Planner Manager",
    budget: "Budget Worker",
    flight: "Flight Worker",
    hotel: "Hotel Worker",
    activity: "Activity Worker",
};

function applyAgentEvent(ev) {
    const detail = ev.detail || "";
    const node = nodeFor(detail);

    if (ev.type === "budget_update") {
        activateNode("budget");
        setAgentPanel(AGENT_LABEL.budget, detail);
        return;
    }

    if (ev.type === "agent_retry" || ev.type === "agent_error") {
        setAgentPanel(node ? AGENT_LABEL[node] : "Rechecking", detail);
        if (node) activateNode(node);
        return;
    }

    // agent_start / agent_thought / status
    if (node) activateNode(node);
    setAgentPanel(node ? AGENT_LABEL[node] : "Working", detail);

    // "handed … to the Budget Worker" closes this worker's own step
    if (/handed/.test(detail)) {
        if (node && node !== "budget") finishNode(node);
        activateNode("budget");
    }
    if (/assembling/i.test(detail)) {
        finishNode("budget");
        activateNode("manager");
    }
}

/* ------------------------------------------------------------ errors */

function showError(text) {
    const banner = el("chatError");
    const textEl = el("chatErrorText");
    if (!banner) return;
    if (textEl) textEl.textContent = text;
    banner.classList.remove("hidden");
    scrollToEnd(true);
}

function hideError() {
    const banner = el("chatError");
    if (!banner) return;
    banner.classList.add("hidden");
    const textEl = el("chatErrorText");
    if (textEl) textEl.textContent = "";
}

/* ------------------------------------------------- run lifecycle */

function setRunning(running) {
    state.running = running;
    const send = el("chatSend");
    if (send) send.disabled = running;
    if (running) showTypingDots();
    else hideTypingDots();
}

function resetForNewTrip() {
    state.buffer = "";
    state.shown = 0;
    state.bubble = null;
    stopTyping();
    hideError();
    document
        .querySelectorAll(".agent-track li.active, .agent-track li.done")
        .forEach((n) => n.classList.remove("active", "done"));
    setAgentPanel("Standing by", "Agents are working on your request…");
}

function updateThreadLabels(threadId) {
    const label = el("threadLabel");
    if (label) label.textContent = threadId;
    document.body.dataset.threadId = threadId;
    try {
        localStorage.setItem(THREAD_KEY, threadId);
    } catch (e) { /* private mode */ }
}

/* ----------------------------------------------------- WS plumbing */

function wsUrl() {
    const proto = location.protocol === "https:" ? "wss://" : "ws://";
    return proto + location.host + "/ws/trip";
}

function ensureWS() {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        return Promise.resolve(state.ws);
    }
    if (state.wsPromise) return state.wsPromise;

    state.wsPromise = new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl());
        state.ws = ws;

        ws.onopen = () => {
            state.wsPromise = null;
            resolve(ws);
        };
        ws.onmessage = (msg) => {
            let ev;
            try {
                ev = JSON.parse(msg.data);
            } catch (e) {
                return;
            }
            handleEvent(ev);
        };
        ws.onerror = () => {
            state.wsPromise = null;
            reject(new Error("WebSocket error"));
        };
        ws.onclose = () => {
            state.wsPromise = null;
            state.ws = null;
            if (state.running) {
                setRunning(false);
                stopTyping();
                showError(
                    "Sorry — the connection to the planning agents was lost. " +
                    "Press Retry and we'll recheck your trip."
                );
                setAgentPanel("Disconnected", "Connection lost — press Retry to resume.");
            }
        };
    });
    return state.wsPromise;
}

async function sendStart(message) {
    const ws = await ensureWS();
    ws.send(
        JSON.stringify({
            type: "start",
            message: message,
            thread_id: state.threadId || null,
        })
    );
}

/* ----------------------------------------------------- event handling */

function handleEvent(ev) {
    switch (ev.type) {
        case "agent_start":
        case "agent_thought":
        case "agent_error":
        case "agent_retry":
        case "budget_update":
        case "status":
            applyAgentEvent(ev);
            break;

        case "message": {
            if (state.dotsShown) hideTypingDots();
            if (!state.bubble) ensureAiBubble();
            state.buffer += ev.content || "";
            startTyping();
            break;
        }

        case "done":
            finishTrip(ev);
            break;

        case "error":
            failTrip(ev.detail || "The planning agents hit an unexpected error.");
            break;

        default:
            break; // unknown events are ignored (forward compatible)
    }
}

function finishTrip(ev) {
    stopTyping();
    state.buffer = ev.answer || state.buffer;
    state.shown = state.buffer.length;
    if (!state.bubble) ensureAiBubble();
    renderCurrentAnswer();

    const stamp = state.bubble && state.bubble.querySelector(".stamp");
    if (stamp) {
        stamp.textContent = nowStamp();
        stamp.classList.remove("hidden");
    }

    finishAllNodes();
    setAgentPanel(
        "Trip ready",
        (ev.llm_calls || 0) + " LLM calls · itinerary assembled" +
        (ev.phase && ev.phase !== "done" ? " · phase: " + ev.phase : "")
    );

    if (ev.thread_id) {
        state.threadId = ev.thread_id;
        updateThreadLabels(ev.thread_id);
    }

    if (ev.itinerary_json) {
        try {
            localStorage.setItem(
                ITINERARY_PREFIX + (ev.thread_id || state.threadId || ""),
                JSON.stringify(ev.itinerary_json)
            );
        } catch (e) { /* quota / private mode */ }
    }

    setRunning(false);
    document.dispatchEvent(
        new CustomEvent("trip:done", { detail: ev })
    );
}

function failTrip(detail) {
    stopTyping();
    setRunning(false);
    showError(
        "Sorry — something went wrong while planning: " + detail +
        " We're rechecking now — press Retry to run it again."
    );
    setAgentPanel("Needs attention", detail);
}

/* ------------------------------------------------------- user actions */

async function sendChat(messageOverride) {
    if (state.running) return;

    const input = el("chatInput");
    const text = String(
        messageOverride !== undefined ? messageOverride : input ? input.value : ""
    ).trim();

    if (!text) {
        if (input) input.focus();
        showError("Please describe your trip first — where to, how long, budget.");
        return;
    }
    if (text.length > MAX_QUERY_CHARS) {
        showError("Please keep your request under " + MAX_QUERY_CHARS + " characters.");
        return;
    }

    hideError();
    resetForNewTrip();
    state.lastMessage = text;
    hideChips();
    appendUserBubble(text);
    if (input) {
        input.value = "";
        autoGrow(input);
    }

    setRunning(true);
    setAgentPanel("Connecting", "Opening a live channel to the planning agents…");

    try {
        await sendStart(text);
        setAgentPanel("Planner Manager", "Request sent — the manager is reading it…");
    } catch (e) {
        failTrip("could not reach the planning service.");
    }
}

function retryTrip() {
    if (state.running) return;
    if (!state.lastMessage) return;
    hideError();
    sendChat(state.lastMessage);
}

document.addEventListener("trip:done", function (e) {
    const itin = e && e.detail && e.detail.itinerary_json;
    if (itin) {
        renderTripSummary(
            itin,
            state.threadId ? "/trip/" + state.threadId : null
        );
    }
});

/* --------------------------------------------------------- bootstrap */

document.addEventListener("DOMContentLoaded", function () {
    const params = new URLSearchParams(window.location.search);

    // landing → chat handoff (step 3.4): keep the thread, capture the query
    const urlThread = params.get("thread_id");
    if (urlThread) state.threadId = urlThread;
    const q = params.get("q");
    if (q) {
        quickPrompt(q);
        params.delete("q");
        const clean = params.toString();
        window.history.replaceState(
            null, "", window.location.pathname + (clean ? "?" + clean : "")
        );
    }
    if (!state.threadId) {
        try {
            state.threadId = localStorage.getItem(THREAD_KEY) || null;
        } catch (e) { /* private mode */ }
    }
    const bodyThread = document.body.dataset.threadId;
    if (!state.threadId && bodyThread && bodyThread !== "new trip") {
        state.threadId = bodyThread;
    }

    const input = el("chatInput");
    if (input) {
        input.addEventListener("input", function () { autoGrow(input); });
        input.addEventListener("keydown", function (e) {
            if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendChat();
            }
        });
    }

    // restore this thread's trip summary after a refresh (step 3.6)
    if (!q && state.threadId) {
        try {
            const stash = localStorage.getItem(ITINERARY_PREFIX + state.threadId);
            renderTripSummary(JSON.parse(stash), state.threadId ? "/trip/" + state.threadId : null);
        } catch (e) { /* corrupt stash / private mode */ }
    }

    // first query from the landing runs immediately
    if (q) setTimeout(function () { sendChat(q); }, 120);
});
