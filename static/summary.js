/* Trip summary renderer — shared by the chat page (step 3.6) and the
   /trip/{id} report page (step 3.7). Pure view code: takes itinerary_json
   and paints budget bar + cost-split donut into #tripSummary. */

const TS_COLORS = {
    flights: "#D9542B",
    hotels: "#0E7C7B",
    activities: "#E9A13B",
    transport: "#5B544C",
};
const TS_LABELS = {
    flights: "Flights",
    hotels: "Stays",
    activities: "Activities",
    transport: "Transport",
};

function escapeHtml(text) {
    return text
        .replace(/&/g, "&")
        .replace(/</g, "<")
        .replace(/>/g, ">")
        .replace(/"/g, "&quot;");
}

function money(value, currency) {
    if (typeof value !== "number" || !isFinite(value)) return "—";
    const n = Math.round(value).toLocaleString("en-US");
    return currency ? currency + " " + n : n;
}

function shortMoney(value) {
    if (value >= 10000) return (value / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(Math.round(value));
}

/* Category sums. flights/hotels/transport cost lives on the top-level
   items; activity costs live on the day-card lines (kind === "activity"). */
function categorySplit(itin) {
    const sum = (items) =>
        (items || []).reduce((acc, it) => {
            const c = it && it.cost;
            return acc + (typeof c === "number" && isFinite(c) && c >= 0 ? c : 0);
        }, 0);
    const acts = [];
    (itin.days || []).forEach((d) => {
        (d.activities || []).forEach((a) => {
            if (a.kind === "activity") acts.push(a);
        });
    });
    return {
        flights: sum(itin.flights),
        hotels: sum(itin.hotels),
        transport: sum(itin.transport),
        activities: sum(acts),
    };
}

function donutSvg(split) {
    const total =
        split.flights + split.hotels + split.activities + split.transport;
    if (!total) {
        return '<div class="ts-empty">No verified prices to split yet.</div>';
    }
    const r = 40;
    const c = 2 * Math.PI * r;
    let offset = 0;
    const arcs = ["flights", "hotels", "activities", "transport"]
        .filter((k) => split[k] > 0)
        .map((k) => {
            const len = (split[k] / total) * c;
            const arc =
                '<circle r="' + r + '" cx="60" cy="60" fill="none" stroke="' +
                TS_COLORS[k] + '" stroke-width="16" stroke-dasharray="' +
                len + " " + (c - len) + '" stroke-dashoffset="' + -offset + '"/>';
            offset += len;
            return arc;
        })
        .join("");
    const center =
        '<text x="60" y="57" text-anchor="middle" class="ts-hole-label">' +
        shortMoney(total) +
        '</text><text x="60" y="73" text-anchor="middle" class="ts-hole-sub">verified</text>';
    return (
        '<svg viewBox="0 0 120 120" role="img" aria-label="Verified cost split">' +
        '<circle r="40" cx="60" cy="60" fill="none" stroke="#ECE4D6" stroke-width="16"/>' +
        '<g transform="rotate(-90 60 60)">' + arcs + "</g>" + center + "</svg>"
    );
}

/* renderTripSummary(itinerary_json, reportUrl?)
   reportUrl — when given, the head gets a "Full report →" link (chat page). */
function renderTripSummary(itin, reportUrl) {
    const section = document.getElementById("tripSummary");
    if (!section || !itin || !itin.trip) return;

    const trip = itin.trip;
    const totals = itin.totals || {};
    const currency = totals.currency || trip.currency || "";
    const budget =
        typeof totals.budget_total === "number" && totals.budget_total > 0
            ? totals.budget_total
            : (typeof trip.budget_total === "number" ? trip.budget_total : 0);
    const verified =
        typeof totals.verified_cost === "number" ? totals.verified_cost : 0;
    const unverified =
        typeof totals.unverified_items === "number" ? totals.unverified_items : 0;

    const pct =
        budget > 0
            ? Math.min(100, (verified / budget) * 100)
            : verified > 0
                ? 100
                : 0;
    const over = budget > 0 && verified > budget;

    const origin = trip.origin ? escapeHtml(String(trip.origin)) : "";
    const dest = trip.destination ? escapeHtml(String(trip.destination)) : "Your trip";
    const title = origin ? origin + " → " + dest : dest;
    const days =
        (typeof trip.days === "number" ? trip.days : "?") +
        (trip.days === 1 ? " day" : " days") +
        (currency ? " · " + escapeHtml(String(currency)) : "");

    const reportLink = reportUrl
        ? '<a class="ts-report" href="' +
          escapeHtml(String(reportUrl)) +
          '">Full report →</a>'
        : "";

    const budgetLine =
        budget > 0
            ? money(verified, currency) + " of " + money(budget, currency)
            : money(verified, currency) + " verified";
    const remainingLine =
        budget > 0
            ? "<span>Remaining <b>" +
              money(Math.max(budget - verified, 0), currency) +
              "</b></span>"
            : "";
    const unverifiedLine =
        unverified > 0
            ? '<span class="ts-warn">' +
              unverified +
              (unverified === 1 ? " price unverified" : " prices unverified") +
              "</span>"
            : '<span class="ts-ok">All prices verified</span>';

    const split = categorySplit(itin);
    const legend =
        ["flights", "hotels", "activities", "transport"]
            .filter((k) => split[k] > 0)
            .map(
                (k) =>
                    '<li><span class="sw" style="background:' +
                    TS_COLORS[k] +
                    '"></span>' +
                    TS_LABELS[k] +
                    "<b>" +
                    money(split[k], currency) +
                    "</b></li>"
            )
            .join("") ||
        '<li class="ts-empty">Nothing priced yet</li>';

    section.innerHTML =
        '<div class="ts-head">' +
        '<div><span class="ts-eyebrow">Trip summary</span>' +
        "<h2>" + title + "</h2></div>" +
        reportLink +
        '<span class="ts-chip">' + days + "</span>" +
        "</div>" +
        '<div class="ts-grid">' +
        '<div class="ts-budget">' +
        '<div class="ts-budget-top"><span>Verified spend vs budget</span>' +
        "<strong>" + budgetLine + "</strong></div>" +
        '<div class="ts-bar"><div class="ts-bar-fill' +
        (over ? " over" : "") +
        '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
        '<div class="ts-budget-legend"><span>Verified <b>' +
        money(verified, currency) +
        "</b></span>" +
        remainingLine +
        unverifiedLine +
        "</div>" +
        "</div>" +
        '<div class="ts-split"><div class="ts-donut">' +
        donutSvg(split) +
        '</div><ul class="ts-legend">' +
        legend +
        "</ul></div>" +
        "</div>";

    section.classList.remove("hidden");
}
