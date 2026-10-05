"""FastAPI app — REST endpoints + streaming WebSocket trip planner.

WS protocol (/ws/trip):
  client → server:
    {"type": "start", "message": str, "thread_id": str | null}
  server → client events:
    agent_start | agent_thought | agent_error | agent_retry |
    budget_update | status          → {"type": ..., "detail": str}
    message (chunks)                → {"type": "message", "content": str, "final": bool}
    done                            → {"type": "done", "thread_id": ..., "answer": ...,
                                       "llm_calls": N, "phase": ..., "itinerary_json": ...}
    error                           → {"type": "error", "detail": str}
"""

from pathlib import Path
import traceback
import uvicorn

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

from backend import run_travel_agent
from backend.events import stream_trip

BASE_DIR = Path(__file__).resolve().parent

MAX_WS_MESSAGE_CHARS = 4000

app = FastAPI(
    title="TripMate AI",
    description="LangGraph Multi-Agent Travel Planner with FastAPI Frontend",
    version="1.0.0",
)

app.mount(
    "/static",
    StaticFiles(directory=str(BASE_DIR / "static")),
    name="static",
)

templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))


class TravelRequest(BaseModel):
    message: str
    thread_id: str | None = None


@app.get("/", response_class=HTMLResponse)
async def home(request: Request):
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={},
    )


@app.get("/chat", response_class=HTMLResponse)
async def chat(request: Request, thread_id: str | None = None):
    """Chat page (step 2.3). Full UI lands in Phase 3.2; ``thread_id`` is
    accepted here so the landing → ``/chat?thread_id=...`` redirect works."""
    return templates.TemplateResponse(
        request=request,
        name="chat.html",
        context={"thread_id": thread_id or ""},
    )


@app.post("/api/travel")
async def travel_planner(request_data: TravelRequest):
    try:
        user_message = request_data.message.strip()

        if not user_message:
            return JSONResponse(
                status_code=400,
                content={
                    "success": False,
                    "error": "Message cannot be empty.",
                },
            )

        result = run_travel_agent(
            user_input=user_message,
            thread_id=request_data.thread_id,
        )

        return JSONResponse(
            content={
                "success": True,
                "thread_id": result["thread_id"],
                "answer": result["answer"],
                "flight_results": result["flight_results"],
                "hotel_results": result["hotel_results"],
                "itinerary": result["itinerary"],
                "llm_calls": result["llm_calls"],
            }
        )

    except Exception as e:
        print("ERROR:", e)
        traceback.print_exc()

        return JSONResponse(
            status_code=500,
            content={
                "success": False,
                "error": str(e),
            },
        )


@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "message": "AI Travel Planner API is running",
        "ws": "/ws/trip",
    }


@app.get("/favicon.ico")
async def favicon():
    return JSONResponse(content={})


@app.websocket("/ws/trip")
async def ws_trip(websocket: WebSocket):
    await websocket.accept()
    while True:
        try:
            data = await websocket.receive_json()
        except WebSocketDisconnect:
            return
        except Exception:
            await websocket.send_json(
                {"type": "error", "detail": "Invalid JSON. Send {\"type\": \"start\", \"message\": ...}."}
            )
            continue

        if not isinstance(data, dict) or data.get("type") != "start":
            await websocket.send_json(
                {"type": "error", "detail": "Expected {\"type\": \"start\", \"message\": ..., \"thread_id\": ...}."}
            )
            continue

        message = str(data.get("message") or "").strip()
        if not message:
            await websocket.send_json(
                {"type": "error", "detail": "Message cannot be empty."}
            )
            continue
        if len(message) > MAX_WS_MESSAGE_CHARS:
            await websocket.send_json(
                {"type": "error", "detail": f"Message too long (max {MAX_WS_MESSAGE_CHARS} characters)."}
            )
            continue

        thread_id = data.get("thread_id")
        thread_id = str(thread_id) if thread_id else None

        try:
            async for event in stream_trip(message, thread_id=thread_id):
                await websocket.send_json(event)
        except WebSocketDisconnect:
            raise
        except Exception as exc:
            traceback.print_exc()
            try:
                await websocket.send_json({"type": "error", "detail": str(exc)})
            except Exception:
                pass  # socket already gone


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
    )
