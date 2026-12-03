"""Study assistant: a small AI tutor students can ask during a focus session.

The server talks to a free, OpenAI-compatible chat API (Groq by default; Google Gemini, a local Ollama or any other
compatible service also work), so the API key never reaches the browser. Answers stream back to the app as
newline-delimited JSON. Nothing is stored: questions go to the AI service and back, never into the database.

Set these as environment variables or in backend/.env (see .env.example):
  GROQ_API_KEY               free key from https://console.groq.com/keys (no credit card needed)
  COGNISCHED_AI_PROVIDER     groq (default) | gemini | ollama | custom
  COGNISCHED_AI_API_KEY      key for the chosen provider (instead of GROQ_API_KEY / GEMINI_API_KEY)
  COGNISCHED_AI_MODEL        model id, or several separated by commas (tried in order when one is busy)
  COGNISCHED_AI_BASE_URL     for "custom" (any OpenAI-compatible .../v1 address) or a non-default Ollama
"""
from collections import defaultdict, deque
import json
import logging
import os
import threading
import time
from urllib import error as urlerror
from urllib import request as urlrequest

from flask import Blueprint, Response, current_app, jsonify, request

from .auth import app_settings, current_user, login_required
from .db import get_db, one
from .sessions import with_live_seconds
from .timeutil import now_utc

bp = Blueprint("assistant", __name__, url_prefix="/api/assistant")
log = logging.getLogger(__name__)

PROVIDERS = {
    "groq": {"label": "Groq", "base_url": "https://api.groq.com/openai/v1", "key_env": "GROQ_API_KEY",
             "models": ("openai/gpt-oss-20b", "openai/gpt-oss-120b")},
    "gemini": {"label": "Google Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
               "key_env": "GEMINI_API_KEY", "models": ("gemini-3.5-flash-lite", "gemini-flash-latest")},
    "ollama": {"label": "Ollama", "base_url": "http://localhost:11434/v1", "key_env": None, "models": ("llama3.2",)},
    "custom": {"label": "AI service", "base_url": "", "key_env": None, "models": ()},
}
USER_LIMITS = ((10 * 60, 20), (24 * 60 * 60, 120))   # (window in seconds, questions allowed) per student
MAX_TURNS = 12                                         # earlier messages sent along for context
MAX_QUESTION_CHARS = 2000
MAX_ANSWER_CHARS = 6000
MAX_OUTPUT_TOKENS = 1200
TIMEOUT_SECONDS = 45
SKIP_MISSING_MODEL = 6 * 60 * 60                       # a model the service doesn't offer is skipped for 6 hours

GUIDE = """You are the study assistant inside CogniSched, a study planner with a focus timer and a webcam focus coach. \
University students ask you questions, often in the middle of a focus session, so every minute you save them matters.

How to answer:
- Answer in the language the student writes in.
- Be clear, correct and brief: usually under 150 words. Start with the answer, then only the essentials. Use short \
paragraphs or a short list. Simple Markdown (bold, lists, `code`) is fine; no tables.
- Write maths in plain text, for example x^2 + 3x or sqrt(2), not LaTeX.
- Teach rather than do graded work: explain ideas, show a worked example on a similar problem, give hints and check \
understanding. If asked to write an assignment, essay or exam answer for them, help them plan and improve their own \
version instead.
- For planning, motivation or getting started, suggest one small, concrete step they can take in the next 5 minutes.
- If you are not sure, say so. Never invent facts, quotes, sources or references.
- If the student seems very stressed or unsafe, be kind and encourage them to talk to someone they trust or to their \
university's counselling service.
- When it fits, end with one short line that sends them back to their work."""
TONE = {True: "Tone: warm and encouraging, never preachy.",
        False: "Tone: direct and factual. Skip encouragement and small talk."}


class AssistantUnavailable(Exception):
    def __init__(self, status, message, code):
        super().__init__(message)
        self.status, self.message, self.code = status, message, code


def settings():
    """The AI service to use, read from the environment on every request (so tests and .env changes apply)."""
    name = (os.environ.get("COGNISCHED_AI_PROVIDER") or "groq").strip().lower()
    if name not in PROVIDERS:
        name = "custom"
    preset = PROVIDERS[name]
    key = (os.environ.get("COGNISCHED_AI_API_KEY") or (os.environ.get(preset["key_env"]) if preset["key_env"] else "")
           or "").strip()
    base = (os.environ.get("COGNISCHED_AI_BASE_URL") or preset["base_url"]).strip().rstrip("/")
    models = tuple(m.strip() for m in (os.environ.get("COGNISCHED_AI_MODEL") or "").split(",") if m.strip()) \
        or preset["models"]
    enabled = bool(base and models and (key or not preset["key_env"]))
    return {"provider": name, "label": preset["label"], "key": key, "base": base, "models": models, "enabled": enabled}


def state():
    """Per-app memory: recent questions per student (rate limit) and models to skip for a while."""
    return current_app.extensions.setdefault(
        "assistant", {"asked": defaultdict(deque), "skip": {}, "lock": threading.Lock()})


def over_limit(user_id, now):
    """Return the window (seconds) whose limit is reached, or None after recording this question."""
    memory = state()
    with memory["lock"]:
        times = memory["asked"][user_id]
        longest = max(window for window, _ in USER_LIMITS)
        while times and now - times[0] >= longest:
            times.popleft()
        for window, allowed in USER_LIMITS:
            if sum(1 for at in times if now - at < window) >= allowed:
                return window
        times.append(now)
    return None


def clean_messages(raw):
    """Validate the conversation from the app. Consecutive messages from the same side are merged."""
    if not isinstance(raw, list) or not raw:
        raise ValueError("Ask a question first.")
    cleaned = []
    for item in raw[-MAX_TURNS:]:
        if not isinstance(item, dict) or item.get("role") not in ("user", "assistant") \
                or not isinstance(item.get("content"), str):
            raise ValueError("Each message needs a role (user or assistant) and some text.")
        text = item["content"].strip()
        if item["role"] == "user" and len(text) > MAX_QUESTION_CHARS:
            raise ValueError(f"Keep each question under {MAX_QUESTION_CHARS:,} characters.")
        text = text[:MAX_ANSWER_CHARS]
        if not text:
            continue
        if cleaned and cleaned[-1]["role"] == item["role"]:
            cleaned[-1]["content"] += f"\n\n{text}"
        else:
            cleaned.append({"role": item["role"], "content": text})
    while cleaned and cleaned[0]["role"] == "assistant":
        cleaned.pop(0)
    if not cleaned or cleaned[-1]["role"] != "user":
        raise ValueError("The last message must be your question.")
    return cleaned


def study_context(user):
    """One sentence about the running session: task name, subject, difficulty and minutes so far. No notes, no video."""
    item = one(get_db().execute("SELECT * FROM task_sessions WHERE user_id = ? AND state IN ('active', 'paused')",
                                (user["user_id"],)))
    if not item:
        return None
    live = with_live_seconds(item, now_utc())
    task = live.get("task")
    if not task:
        return None
    minutes = round(live["live_active_seconds"] / 60)
    where = "in a focus session" if item["state"] == "active" else "in a paused focus session"
    return (f'Context from the app: the student is {where} on the task "{task["title"]}" (subject: {task["subject"]}, '
            f'difficulty {task["difficulty_level"]}/5), {minutes} minute{"" if minutes == 1 else "s"} in so far.')


def system_prompt(supportive, context):
    return "\n\n".join(part for part in (GUIDE, TONE[bool(supportive)], context) if part)


def provider_message(error):
    try:
        body = json.loads(error.read().decode("utf-8", "replace") or "{}")
        detail = body.get("error", body)
        return str(detail.get("message") if isinstance(detail, dict) else detail)
    except (ValueError, AttributeError, OSError):
        return str(getattr(error, "reason", "") or error)


def retry_after(error):
    try:
        return min(600, max(5, int(float(error.headers.get("Retry-After", "60")))))
    except (TypeError, ValueError, AttributeError):
        return 60


def is_model_problem(detail):
    text = detail.lower()
    return "model" in text and any(word in text for word in (
        "not found", "does not exist", "decommissioned", "deprecated", "not supported", "do not have access",
        "no access", "unknown", "not available", "invalid model"))


def request_body(cfg, model, messages):
    body = {"model": model, "messages": messages, "stream": True, "temperature": 0.4}
    if cfg["provider"] == "groq":
        body["max_completion_tokens"] = MAX_OUTPUT_TOKENS
        if model.startswith("openai/gpt-oss"):                 # reasoning models: think briefly, show only the answer
            body.update(reasoning_effort="low", include_reasoning=False)
    else:
        body["max_tokens"] = MAX_OUTPUT_TOKENS
    return body


def open_reply(cfg, messages):
    """Start a streamed answer, trying each configured model in turn. Returns (response, model)."""
    memory, now = state(), time.monotonic()
    models = [m for m in cfg["models"] if memory["skip"].get(m, 0) <= now] or list(cfg["models"])
    headers = {"Content-Type": "application/json", "Accept": "text/event-stream", "User-Agent": "CogniSched-assistant"}
    if cfg["key"]:
        headers["Authorization"] = f"Bearer {cfg['key']}"
    problem = "down"
    for model in models:
        body = json.dumps(request_body(cfg, model, messages)).encode("utf-8")
        req = urlrequest.Request(f"{cfg['base']}/chat/completions", data=body, headers=headers, method="POST")
        try:
            return urlrequest.urlopen(req, timeout=TIMEOUT_SECONDS), model
        except urlerror.HTTPError as error:
            detail = provider_message(error)
            log.warning("Assistant: %s answered %s for %s: %s", cfg["label"], error.code, model, detail[:200])
            if error.code == 429:
                memory["skip"][model] = now + retry_after(error)
                problem = "busy"
            elif error.code in (400, 403, 404) and is_model_problem(detail):
                memory["skip"][model] = now + SKIP_MISSING_MODEL
                problem = "model"
            elif error.code in (401, 403):
                raise AssistantUnavailable(503, "The AI service rejected this server's key. Check the key in "
                                                "backend/.env, then restart the server.", "assistant_key") from error
            elif error.code >= 500:
                problem = "down"
            else:
                raise AssistantUnavailable(502, "The AI service couldn't answer that one. Try rephrasing your "
                                                "question.", "assistant_rejected") from error
        except (urlerror.URLError, OSError) as error:           # no internet, DNS, timeout: same for every model
            log.warning("Assistant: could not reach %s: %s", cfg["label"], error)
            raise AssistantUnavailable(503, f"Can't reach the AI service ({cfg['label']}) right now. Check the "
                                            "server's internet connection.", "assistant_offline") from error
    if problem == "busy":
        raise AssistantUnavailable(429, "The free AI is busy right now. Try again in a minute.", "assistant_busy")
    if problem == "model":
        raise AssistantUnavailable(503, "The AI model isn't available. Set COGNISCHED_AI_MODEL to a model your "
                                        "AI service offers.", "assistant_model")
    raise AssistantUnavailable(503, "The AI service is having problems. Try again shortly.", "assistant_down")


def event(kind, **data):
    return json.dumps({"type": kind, **data}, ensure_ascii=False) + "\n"


def relay(response, model):
    """Turn the service's server-sent events into the app's newline-delimited JSON events."""
    yield event("meta", model=model)
    truncated = False
    try:
        with response:
            for raw in response:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except ValueError:
                    continue
                if chunk.get("error"):
                    detail = chunk["error"]
                    log.warning("Assistant: error inside the stream: %s", str(detail)[:200])
                    yield event("error", message="The AI stopped partway through. Try asking again.")
                    return
                for choice in chunk.get("choices") or []:
                    text = (choice.get("delta") or {}).get("content")
                    if text:
                        yield event("delta", text=text)
                    if choice.get("finish_reason") == "length":
                        truncated = True
    except (OSError, ValueError) as error:                      # connection dropped or timed out mid-answer
        log.warning("Assistant: stream interrupted: %s", error)
        yield event("error", message="The connection to the AI dropped. Try asking again.")
        return
    yield event("done", truncated=truncated)


@bp.get("/status")
@login_required
def status():
    cfg = settings()
    return jsonify(enabled=cfg["enabled"], provider=cfg["label"], model=cfg["models"][0] if cfg["models"] else None,
                   limits={"per_10_minutes": USER_LIMITS[0][1], "per_day": USER_LIMITS[1][1]})


@bp.post("/chat")
@login_required
def chat():
    cfg = settings()
    if not cfg["enabled"]:
        return jsonify(error="The study assistant isn't switched on for this server yet.", code="assistant_off"), 503
    data = request.get_json(silent=True) or {}
    try:
        messages = clean_messages(data.get("messages"))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    user = current_user()
    window = over_limit(user["user_id"], time.monotonic())
    if window:
        message = ("You've asked a lot in the last 10 minutes. Give it a few minutes, then ask again."
                   if window <= USER_LIMITS[0][0] else "You've reached today's questions. The assistant is back tomorrow.")
        return jsonify(error=message, code="assistant_limit"), 429
    prefs = app_settings(user)
    context = study_context(user) if prefs.get("assistant_context", True) else None
    try:
        response, model = open_reply(cfg, [{"role": "system", "content": system_prompt(prefs["supportive_tone"], context)},
                                           *messages])
    except AssistantUnavailable as error:
        return jsonify(error=error.message, code=error.code), error.status
    return Response(relay(response, model), mimetype="application/x-ndjson", headers={"X-Accel-Buffering": "no"})
