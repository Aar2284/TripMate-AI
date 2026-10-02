"""Trip profile memory (step 1.12) — honest, non-RAG persistence.

When a trip completes we append a small structured record to
``data/profile.json``. On the next planning request the manager
injects a one-line history into the planner prompt so follow-up trips
feel continuous ("last time you went to Tokyo…").

No LLM, no embeddings, no vectors — plain JSON. This is *memory*,
and we deliberately do not call it RAG.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

_PROFILE_PATH = Path(__file__).resolve().parent.parent / "data" / "profile.json"
_MAX_TRIPS = 20


def save_trip(state: dict[str, Any]) -> None:
    """Append a compact record of a completed trip. Never raises."""
    try:
        destination = str(state.get("destination") or "").strip()
        if not destination:
            return
        record = {
            "date": time.strftime("%Y-%m-%d"),
            "destination": destination,
            "days": int(state.get("days") or 0),
            "budget_total": float(state.get("budget_total") or 0),
            "currency": str(state.get("currency") or ""),
            "interests": [str(i) for i in (state.get("interests") or [])],
        }
        trips = _load()
        trips.append(record)
        trips = trips[-_MAX_TRIPS:]
        _PROFILE_PATH.parent.mkdir(parents=True, exist_ok=True)
        _PROFILE_PATH.write_text(
            json.dumps(trips, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    except Exception:
        pass  # memory is best-effort; never break a trip over it


def _load() -> list[dict[str, Any]]:
    try:
        data = json.loads(_PROFILE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def profile_lines() -> str:
    """One-line history of the last 3 trips, or ``""`` when empty."""
    trips = _load()
    if not trips:
        return ""
    parts: list[str] = []
    for trip in trips[-3:]:
        destination = trip.get("destination", "?")
        days = trip.get("days", 0)
        budget = trip.get("budget_total", 0)
        currency = trip.get("currency") or ""
        interests = ", ".join(trip.get("interests") or []) or "-"
        try:
            budget_str = f"{float(budget):,.0f}"
        except (TypeError, ValueError):
            budget_str = "?"
        parts.append(f"{destination} ({days}d, {budget_str} {currency}; {interests})")
    return "Past trips: " + "; ".join(parts)
