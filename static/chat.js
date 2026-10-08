/* TripMate AI — chat page logic (step 3.5 fills this in):
   WebSocket client for /ws/trip, live agent panel updates, error banner,
   markdown bubbles, auto-scroll and the char-by-char typing effect.
   Until then, only the non-WS helpers below are live. */

function quickPrompt(text) {
    const input = document.getElementById("chatInput");
    if (!input) return;
    input.value = text;
    input.focus();
    autoGrow(input);
}

function autoGrow(el) {
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
}

function sendChat() {
    /* wired to /ws/trip in step 3.5 */
}

function retryTrip() {
    /* wired to /ws/trip in step 3.5 */
}

document.addEventListener("DOMContentLoaded", function () {
    const params = new URLSearchParams(window.location.search);

    // landing → chat handoff (step 3.4): keep the thread + prefill the first query
    const threadId = params.get("thread_id");
    if (threadId) {
        try {
            localStorage.setItem("travel_thread_id", threadId);
        } catch (e) { /* private mode */ }
    }
    const q = params.get("q");
    if (q) {
        quickPrompt(q);
        params.delete("q");
        const clean = params.toString();
        window.history.replaceState(
            null, "", window.location.pathname + (clean ? "?" + clean : "")
        );
    }

    const input = document.getElementById("chatInput");
    if (!input) return;
    input.addEventListener("input", function () { autoGrow(input); });
    input.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            sendChat();
        }
    });
});
