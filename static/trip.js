/* Trip report page logic (step 3.7).
   Renders the shared trip summary + markdown plan into the read-only
   /trip/{thread_id} report, and wires Copy link / Download PDF. */

(function () {
    const data = window.TRIP_DATA;
    const answer = window.TRIP_ANSWER || "";
    const trip = (data && data.trip) || {};

    // ---- hero title + meta ------------------------------------------
    const origin = trip.origin ? String(trip.origin) : "";
    const dest = trip.destination ? String(trip.destination) : "";
    const titleEl = document.getElementById("reportTitle");
    if (titleEl) {
        titleEl.textContent =
            origin && dest ? origin + " → " + dest : dest || "Your trip";
    }

    const metaEl = document.getElementById("reportMeta");
    if (metaEl) {
        const bits = [];
        if (typeof trip.days === "number") {
            bits.push(trip.days + (trip.days === 1 ? " day" : " days"));
        }
        if (trip.currency) bits.push(String(trip.currency));
        if (Array.isArray(trip.interests) && trip.interests.length) {
            bits.push(trip.interests.join(", "));
        }
        metaEl.textContent = bits.join(" · ") || "Itinerary ready";
    }

    // ---- summary panel (shared renderer from summary.js) -------------
    if (data) renderTripSummary(data, null);

    // ---- markdown plan ------------------------------------------------
    const ansEl = document.getElementById("tripAnswer");
    if (ansEl) {
        let html;
        try {
            html = window.marked ? marked.parse(answer) : null;
        } catch (e) {
            html = null;
        }
        if (html == null) {
            html = escapeHtml(answer).replace(/\n/g, "<br>");
        }
        ansEl.innerHTML = html || "<p>No itinerary text was produced.</p>";
    }
})();

function copyTripLink() {
    const url = window.location.href;
    const done = (btn) => {
        const b = btn || document.querySelector(".copy-btn");
        if (!b) return;
        const original = b.textContent;
        b.textContent = "Copied!";
        setTimeout(() => { b.textContent = original; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(
            () => done(),
            () => fallbackCopy(url, done)
        );
    } else {
        fallbackCopy(url, done);
    }
}

function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand("copy");
        done();
    } catch (e) {
        /* clipboard unavailable — the URL is in the address bar anyway */
    }
    document.body.removeChild(ta);
}

function downloadPDF() {
    const node = document.getElementById("printable");
    if (!node || typeof html2pdf === "undefined") return;
    const thread = window.TRIP_THREAD || "trip";
    html2pdf()
        .set({
            margin: 10,
            filename: "trip-report-" + thread + ".pdf",
            html2canvas: { scale: 2, useCORS: true },
            jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        })
        .from(node)
        .save();
}
