"""Destination knowledge tool (step 1.12) — retrieval-grounded generation.

Builds a short, sourced destination brief that grounds the planner:

1. **Wikivoyage** (keyless) — stable facts: overview, climate/season,
   getting around, costs. Paragraphs are keyword-scored and the most
   relevant ones are kept (a mini-retrieval over one page).
2. **Tavily** (existing key) — visa/entry rules and current season
   advice; also covers destinations Wikivoyage has no page for.

Everything is cached in ``data/cache/knowledge.json`` so repeat runs
are offline and deterministic (stable demos, stable evals). When both
sources fail the function returns ``""`` — the planner runs
ungrounded instead of crashing.

No embeddings, no vector store, no new API keys.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Callable

import requests

from tools.tavily_tool import tavily_search

EventEmit = Callable[[str, str], None]

_CACHE_PATH = (
    Path(__file__).resolve().parent.parent / "data" / "cache" / "knowledge.json"
)
_WIKI_API = "https://en.wikivoyage.org/w/api.php"
_WIKI_UA = "ItineraryPlanner/1.0 (travel concierge student project)"
_TIMEOUT_SECONDS = 12
_BRIEF_MAX_CHARS = 3000
_PARA_MAX_CHARS = 1800  # wikivoyage share of the brief

# Paragraph-scoring keywords by topic
_TOPIC_KEYWORDS: tuple[tuple[str, ...], ...] = (
    ("season", "climate", "weather", "rainy", "dry season", "temperature",
     "humid", "best time", "typhoon", "snow", "blossom", "summer", "winter"),
    ("train", "metro", "subway", "bus", "station", "airport", "transport",
     "railway", "ticket", "fare", "taxi"),
    ("cost", "price", "budget", "currency", "cheap", "fee", "entrance",
     "yen", "dollar", "money", "atm", "exchange"),
    ("visa", "passport", "entry", "immigration", "arrival"),
    ("safe", "safety", "crime", "scam", "emergency", "caution"),
    ("food", "cuisine", "restaurant", "dish", "eat", "market", "street food"),
)
_ALL_KEYWORDS = tuple(k for ks in _TOPIC_KEYWORDS for k in ks)


# ---------------------------------------------------------------------
# Wikivoyage (keyless)
# ---------------------------------------------------------------------

def _wikivoyage_paragraphs(destination: str) -> list[str]:
    """Plain-text paragraphs for *destination*, or [] on any failure."""
    try:
        resp = requests.get(
            _WIKI_API,
            params={
                "action": "query",
                "prop": "extracts",
                "explaintext": "1",
                "exsectionformat": "plain",
                "titles": destination,
                "redirects": "1",
                "format": "json",
            },
            headers={"User-Agent": _WIKI_UA},
            timeout=_TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        pages = resp.json().get("query", {}).get("pages", {})
        page = next(iter(pages.values()), {})
        if "missing" in page:
            return []
        text = page.get("extract") or ""
    except Exception:
        return []

    paragraphs: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        para = " ".join(para.split())
        # drop headings and fragments
        if len(para) >= 60:
            paragraphs.append(para)
    return paragraphs


def _score_paragraph(para: str, interests: list[str] | None) -> int:
    low = para.lower()
    score = sum(1 for kw in _ALL_KEYWORDS if kw in low)
    for interest in interests or []:
        if interest and interest.lower() in low:
            score += 2
    return score


def _select_paragraphs(
    paragraphs: list[str], interests: list[str] | None
) -> list[str]:
    """Keep the overview (para 0) plus top-scored paragraphs, in order."""
    if not paragraphs:
        return []
    scored = sorted(
        (
            (_score_paragraph(p, interests), i, p)
            for i, p in enumerate(paragraphs)
        ),
        key=lambda item: (-item[0], item[1]),
    )
    chosen: set[int] = {0}  # always keep the overview
    used = len(paragraphs[0])
    for score, idx, para in scored:
        if idx == 0:
            continue
        if score <= 0:
            break
        if used + len(para) > _PARA_MAX_CHARS:
            continue
        chosen.add(idx)
        used += len(para)
    return [p for i, p in enumerate(paragraphs) if i in chosen]


# ---------------------------------------------------------------------
# Tavily (existing key)
# ---------------------------------------------------------------------

def _tavily_facts(destination: str, need_transport: bool) -> str:
    queries = [
        f"{destination} visa requirements entry rules for tourists",
        f"{destination} best time to visit weather season crowds",
    ]
    if need_transport:
        queries.append(f"{destination} getting around public transport tips")

    blocks: list[str] = []
    for query in queries:
        try:
            out = tavily_search(query)
        except Exception:
            continue
        if not out:
            continue
        # keep the first 3 formatted results per query (~2 are plenty)
        chunks = [c for c in out.split("\n\n") if c.strip()][:3]
        blocks.append("\n\n".join(chunks))
    return "\n\n".join(blocks)


# ---------------------------------------------------------------------
# Cache
# ---------------------------------------------------------------------

def _cache_load() -> dict:
    try:
        data = json.loads(_CACHE_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _cache_save(data: dict) -> None:
    try:
        _CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        _CACHE_PATH.write_text(
            json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    except Exception:
        pass  # cache is best-effort


# ---------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------

def destination_brief(
    destination: str,
    interests: list[str] | None = None,
    emit: EventEmit | None = None,
) -> str:
    """Return a sourced ~400-word brief for *destination*, or ``""``.

    Cache-first: repeat destinations are instant and offline. Never
    raises — total source failure returns an empty string so the
    planner keeps working ungrounded.
    """
    def _noop(event_type: str, detail: str) -> None:
        return None

    emit = emit or _noop
    destination = (destination or "").strip()
    if not destination:
        return ""

    key = destination.lower()
    cached = _cache_load().get(key)
    if isinstance(cached, dict) and cached.get("brief"):
        emit("agent_thought", f"Destination facts for {destination} loaded from cache.")
        return str(cached["brief"])

    emit("agent_start", f"Fetching destination knowledge for {destination}…")

    # 1) Wikivoyage — free, stable facts
    wiki_paras = _wikivoyage_paragraphs(destination)
    wiki_part = ""
    if wiki_paras:
        selected = _select_paragraphs(wiki_paras, interests)
        wiki_part = "\n\n".join(selected)
        if wiki_part:
            wiki_part += "\n(source: Wikivoyage)"

    # 2) Tavily — visa + season always; transport when wiki had nothing
    tav_part = _tavily_facts(destination, need_transport=not wiki_part)

    parts: list[str] = []
    if wiki_part:
        parts.append(f"Overview & practical facts:\n{wiki_part}")
    if tav_part:
        parts.append(f"Current entry & season info (web search):\n{tav_part}")

    if not parts:
        emit(
            "agent_retry",
            f"No destination knowledge available for {destination} — "
            "planning without grounding.",
        )
        return ""

    brief = "\n\n".join(parts)
    if len(brief) > _BRIEF_MAX_CHARS:
        brief = brief[:_BRIEF_MAX_CHARS].rsplit(" ", 1)[0] + "…"

    _cache_save({**_cache_load(), key: {
        "brief": brief,
        "sources": [s for s, ok in (("wikivoyage", bool(wiki_part)),
                                    ("tavily", bool(tav_part))) if ok],
        "ts": time.time(),
    }})
    emit(
        "agent_thought",
        f"Grounded {len(brief)} chars of destination facts for {destination}.",
    )
    return brief
