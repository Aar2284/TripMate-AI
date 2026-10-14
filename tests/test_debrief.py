"""Tests for the short chat debrief (UX rework 3B.3b).

The debrief is what streams into the chat bubble — it must stay
conversational (no markdown headings), report what the team found
(counts + budget verdict), point at the left-hand report, and fall
back to a clear apology when no itinerary exists.
"""

from backend.graph import _render_debrief


def make_result(**overrides):
    itinerary = {
        "trip": {
            "origin": "Dhaka",
            "destination": "Tokyo",
            "days": 7,
            "interests": ["food", "culture"],
            "budget_total": 200000,
            "currency": "BDT",
        },
        "flights": [
            {"description": "BG 147 (DAC → HND)", "cost": None},
            {"description": "BG 148 (HND → DAC)", "cost": None},
        ],
        "hotels": [{"name": "Sakura Inn", "cost": 7200}],
        "transport": [],
        "days": [
            {"day": 1, "summary": "2 planned", "activities": [
                {"time": "09:00", "activity": "Senso-ji Temple",
                 "cost": 0, "kind": "activity"},
                {"time": "13:00", "activity": "Sushi lunch",
                 "cost": None, "kind": "activity"},
                {"time": "—", "activity": "✈ BG 147", "cost": None,
                 "kind": "flight"},
            ]},
            {"day": 2, "summary": "1 planned", "activities": [
                {"time": "10:00", "activity": "TeamLab",
                 "cost": 3500, "kind": "activity"},
            ]},
        ],
        "good_to_know": "Tokyo metro cards work everywhere.",
        "totals": {
            "verified_cost": 10700,
            "unverified_items": 3,
            "budget_total": 200000,
            "remaining_verified": 189300,
            "within_budget": True,
            "budget_check_complete": False,
            "currency": "BDT",
        },
    }
    itinerary.update(overrides)
    return {"itinerary_json": itinerary, "llm_calls": 4}


def test_within_budget_debrief():
    text = _render_debrief(make_result())
    assert "Done — your 7-day Dhaka → Tokyo trip is ready." in text
    assert "Within budget" in text
    assert "189,300 BDT left" in text


def test_counts_reported():
    text = _render_debrief(make_result())
    assert "2 live flight option(s)" in text
    assert "1 stay(s)" in text
    assert "3 activities across 7 days" in text


def test_unverified_flagged_not_guessed():
    text = _render_debrief(make_result())
    assert "3 price(s) still unverified — flagged, not guessed" in text


def test_points_at_left_report():
    text = _render_debrief(make_result())
    assert "left" in text
    assert "charts" in text


def test_no_markdown_headings():
    text = _render_debrief(make_result())
    assert "#" not in text
    assert not any(line.startswith(("- ", "* ")) for line in text.splitlines())


def test_over_budget_variant():
    itin_over = make_result()["itinerary_json"]
    itin_over["totals"].update(
        {"verified_cost": 250000, "within_budget": False,
         "remaining_verified": 0}
    )
    text = _render_debrief({"itinerary_json": itin_over})
    assert "Over budget by 50,000 BDT" in text
    assert "Within budget" not in text


def test_no_itinerary_apology():
    text = _render_debrief({"itinerary_json": None})
    assert "couldn't build an itinerary" in text
    assert "recheck" in text


def test_deterministic():
    a = _render_debrief(make_result())
    b = _render_debrief(make_result())
    assert a == b


def test_all_verified_wording():
    itin = make_result()["itinerary_json"]
    itin["totals"]["unverified_items"] = 0
    text = _render_debrief({"itinerary_json": itin})
    assert "every price verified" in text
