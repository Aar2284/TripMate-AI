"""Travel Itinerary Planning Concierge — backend package.

Manager-worker multi-agent architecture built on LangGraph.

Legacy names from the old monolithic root ``backend.py`` (removed at
step 1.14) are kept alive as lazy re-exports, so imports like
``from backend import run_travel_agent`` keep working:
``TripState``/``TravelState``, ``run_travel_agent``, ``travel_graph``,
``checkpointer``, ``truncate``, ``invoke_llm``, ``time``.
"""

from __future__ import annotations

import importlib
from typing import Any

__all__ = [
    "TripState",
    "TravelState",
    "run_travel_agent",
    "travel_graph",
    "checkpointer",
    "truncate",
    "invoke_llm",
    "time",
]

_LAZY: dict[str, tuple[str, str]] = {
    "TripState": ("backend.state", "TripState"),
    "TravelState": ("backend.state", "TripState"),
    "run_travel_agent": ("backend.graph", "run_travel_agent"),
    "travel_graph": ("backend.graph", "travel_graph"),
    "checkpointer": ("backend.graph", "checkpointer"),
    "truncate": ("backend.llm", "truncate"),
    "invoke_llm": ("backend.llm", "invoke_llm"),
    "time": ("backend.llm", "time"),
}


def __getattr__(name: str) -> Any:
    """PEP 562 lazy re-export — resolves on first access only."""
    if name in _LAZY:
        module_name, attr = _LAZY[name]
        return getattr(importlib.import_module(module_name), attr)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
