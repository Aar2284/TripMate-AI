/* Landing-only logic (step 3.4): validate the first query, keep the
   thread id, then hand off to the chat page — /chat?thread_id=...&q=...
   The chat itself (WebSocket client, bubbles, live agent panel, typing
   effect) lives in static/chat.js.

   The landing no longer renders results inline: it is a pure entry point.
   Copy/PDF move to the Trip Summary panel (steps 3.6 / 3.7). */

const THREAD_KEY = "travel_thread_id";
const MAX_QUERY_CHARS = 4000; // matches the WS /ws/trip limit

function setPrompt(text) {
    const input = document.getElementById("userInput");
    if (!input) return;
    input.value = text;
    input.focus();
}

function showError(message) {
    const errorBox = document.getElementById("errorBox");
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
}

function hideError() {
    const errorBox = document.getElementById("errorBox");
    if (!errorBox) return;
    errorBox.classList.add("hidden");
    errorBox.textContent = "";
}

function loadThreadId() {
    try {
        return localStorage.getItem(THREAD_KEY);
    } catch (e) {
        return null;
    }
}

/* Same shape the server generates: user_<32 hex chars>. */
function newThreadId() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return (
        "user_" +
        Array.from(bytes)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
    );
}

function sendMessage() {
    hideError();

    const input = document.getElementById("userInput");
    const message = (input && input.value ? input.value : "").trim();

    if (!message) {
        showError("Please enter your travel request first.");
        if (input) input.focus();
        return;
    }

    if (message.length > MAX_QUERY_CHARS) {
        showError(
            "Please keep your request under " +
                MAX_QUERY_CHARS +
                " characters."
        );
        return;
    }

    // Reuse the stored thread for multi-turn continuity, else start fresh.
    const threadId = loadThreadId() || newThreadId();
    try {
        localStorage.setItem(THREAD_KEY, threadId);
    } catch (e) {
        /* private mode — the server will mint a thread id anyway */
    }

    const params = new URLSearchParams({ thread_id: threadId, q: message });
    window.location.href = "/chat?" + params.toString();
}

document.addEventListener("keydown", function (event) {
    if (event.ctrlKey && event.key === "Enter") {
        sendMessage();
    }
});
