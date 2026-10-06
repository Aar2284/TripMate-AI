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
