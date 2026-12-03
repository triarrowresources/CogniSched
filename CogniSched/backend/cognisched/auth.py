"""FR1: registration, login, logout and study-preference profile (Sprint 1)."""
from functools import wraps
import json
import re
import secrets
import time

from flask import Blueprint, current_app, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from .db import get_db, one
from .timeutil import hhmm_to_minutes, iso, now_utc, zone

bp = Blueprint("auth", __name__, url_prefix="/api")

EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PROFILE_FIELDS = ("display_name", "timezone", "preferred_study_start", "preferred_study_end", "difficulty_tolerance",
                  "daily_budget_minutes", "focus_minutes", "break_minutes", "peak_period")
CUE_KINDS = ("no_face", "looking_away", "looking_down", "eyes_closed", "tab_hidden",
             "phone_detected", "gadget_detected", "extra_person", "talking", "zoning_out")
NUDGE_KINDS = ("drowsy", "blink", "posture", "stuck", "eye_break")
MONITOR_DEFAULTS = {
    "sensitivity": "balanced",
    "detect": {kind: True for kind in CUE_KINDS},
    "grace_seconds": {"no_face": 8, "looking_away": 4, "looking_down": 5, "eyes_closed": 3, "tab_hidden": 6,
                      "phone_detected": 2, "gadget_detected": 4, "extra_person": 8, "talking": 8, "zoning_out": 20},
    "nudges": {kind: True for kind in NUDGE_KINDS},
    "paper_notes_mode": False,
    "auto_camera": True,
    "sound": True, "sound_style": "chime", "volume": 0.7, "repeat_seconds": 10, "escalate": True,
    "voice": False, "vibrate": True, "notifications": False, "mirror": True, "show_mesh": True,
}
APP_DEFAULTS = {"supportive_tone": True, "assistant": True, "assistant_context": True,
                "telegram_reminders": True, "telegram_nudges": True,
                "telegram_weekly": True, "telegram_cheers": True}
FAILED_LOGINS = {}
MAX_FAILURES, FAILURE_WINDOW = 5, 15 * 60


def public_user(user):
    data = {key: user[key] for key in ("user_id", "email", *PROFILE_FIELDS, "created_at", "chronotype", "chronotype_score")}
    data["monitor_settings"] = monitor_settings(user)
    data["app_settings"] = app_settings(user)
    data["telegram_connected"] = bool(user["telegram_chat_id"])
    return data


def app_settings(user):
    try:
        stored = json.loads(user["app_settings"] or "{}")
    except (TypeError, ValueError):
        stored = {}
    return {**APP_DEFAULTS, **{key: value for key, value in stored.items() if key in APP_DEFAULTS}}


def supportive(user):
    return app_settings(user)["supportive_tone"]


def monitor_settings(user):
    try:
        stored = json.loads(user["monitor_settings"] or "{}")
    except (TypeError, ValueError):
        stored = {}
    merged = json.loads(json.dumps(MONITOR_DEFAULTS))
    for key, value in stored.items():
        if isinstance(merged.get(key), dict) and isinstance(value, dict):
            merged[key].update(value)
        elif key in merged:
            merged[key] = value
    return merged


def validate_monitor_settings(data):
    if not isinstance(data, dict):
        raise ValueError("Monitoring settings must be an object.")
    clean = {}
    for key, value in data.items():
        default = MONITOR_DEFAULTS.get(key)
        if key == "sensitivity":
            if value not in ("relaxed", "balanced", "strict"):
                raise ValueError("Sensitivity must be relaxed, balanced or strict.")
        elif key == "sound_style":
            if value not in ("chime", "beep", "alarm"):
                raise ValueError("Choose chime, beep or alarm.")
        elif key == "volume":
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 <= value <= 1:
                raise ValueError("Volume must be between 0 and 1.")
        elif key == "repeat_seconds":
            if type(value) is not int or not 0 <= value <= 120:
                raise ValueError("Repeat interval must be 0–120 seconds.")
        elif key == "detect":
            if not isinstance(value, dict) or any(k not in CUE_KINDS or not isinstance(v, bool) for k, v in value.items()):
                raise ValueError("Unknown detection option.")
        elif key == "nudges":
            if not isinstance(value, dict) or any(k not in NUDGE_KINDS or not isinstance(v, bool) for k, v in value.items()):
                raise ValueError("Unknown wellbeing nudge.")
        elif key == "grace_seconds":
            if not isinstance(value, dict) or any(k not in CUE_KINDS or type(v) is not int or not 2 <= v <= 120
                                                  for k, v in value.items()):
                raise ValueError("Each warning delay must be 2–120 whole seconds.")
        elif isinstance(default, bool):
            if not isinstance(value, bool):
                raise ValueError(f"{key} must be true or false.")
        else:
            raise ValueError(f"Unknown monitoring setting: {key}.")
        clean[key] = value
    return clean


def validate_profile(data, current):
    changes = {}
    for key in PROFILE_FIELDS:
        if key not in data:
            continue
        value = data[key]
        if key == "display_name":
            if not isinstance(value, str) or not 1 <= len(value.strip()) <= 80:
                raise ValueError("Use a name between 1 and 80 characters.")
            value = value.strip()
        elif key == "timezone":
            zone(value)
        elif key in ("preferred_study_start", "preferred_study_end"):
            hhmm_to_minutes(value)
        elif key == "peak_period":
            if value not in ("morning", "afternoon", "evening", "night"):
                raise ValueError("Peak period must be morning, afternoon, evening or night.")
        else:
            limits = {"difficulty_tolerance": (1, 5), "daily_budget_minutes": (30, 960), "focus_minutes": (10, 180),
                      "break_minutes": (0, 60)}[key]
            if type(value) is not int or not limits[0] <= value <= limits[1]:
                raise ValueError(f"{key.replace('_', ' ').capitalize()} must be a whole number from {limits[0]} to {limits[1]}.")
        changes[key] = value
    start = changes.get("preferred_study_start", current["preferred_study_start"])
    end = changes.get("preferred_study_end", current["preferred_study_end"])
    if start == end:
        raise ValueError("Your study window needs different start and end times.")
    return changes


def current_user():
    if "user" not in g:
        user_id = session.get("user_id")
        g.user = one(get_db().execute("SELECT * FROM users WHERE user_id = ?", (user_id,))) if user_id else None
    return g.user


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if current_user() is None:
            return jsonify(error="Please sign in again.", code="auth_required"), 401
        return view(*args, **kwargs)
    return wrapped


def fresh_session(user_id=None):
    session.clear()
    session["csrf_token"] = secrets.token_urlsafe(32)
    if user_id is not None:
        session["user_id"] = user_id
        session.permanent = True
    g.pop("user", None)
    return session["csrf_token"]


@bp.get("/bootstrap")
def bootstrap():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_urlsafe(32)
    user = current_user()
    return jsonify(csrfToken=session["csrf_token"], user=public_user(user) if user else None)


@bp.get("/health")
def health():
    return jsonify(status="ok", database="sqlite", version=current_app.config["VERSION"])


@bp.post("/auth/register")
def register():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")
    name = data.get("display_name", "")
    if not EMAIL.match(email) or len(email) > 254:
        return jsonify(error="Enter a valid email address."), 400
    if not isinstance(password, str) or not 8 <= len(password) <= 128:
        return jsonify(error="Use a password of 8–128 characters."), 400
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
        return jsonify(error="Tell us what to call you (1–80 characters)."), 400
    timezone_name = data.get("timezone") or "Asia/Kuala_Lumpur"
    try:
        zone(timezone_name)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    db = get_db()
    if db.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        return jsonify(error="An account with this email already exists. Sign in instead."), 409
    cursor = db.execute(
        "INSERT INTO users (email, display_name, password_hash, timezone, created_at) VALUES (?, ?, ?, ?, ?)",
        (email, name.strip(), generate_password_hash(password, method="pbkdf2:sha256"), timezone_name, iso(now_utc())))
    db.commit()
    token = fresh_session(cursor.lastrowid)
    return jsonify(user=public_user(current_user()), csrfToken=token), 201


@bp.post("/auth/login")
def login():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", "")).strip().lower()
    password = data.get("password", "")
    now = time.monotonic()
    failures = [stamp for stamp in FAILED_LOGINS.get(email, []) if now - stamp < FAILURE_WINDOW]
    if len(failures) >= MAX_FAILURES:
        return jsonify(error="Too many attempts. Wait 15 minutes, then try again."), 429
    user = one(get_db().execute("SELECT * FROM users WHERE email = ?", (email,)))
    if user is None or not isinstance(password, str) or not check_password_hash(user["password_hash"], password):
        FAILED_LOGINS[email] = failures + [now]
        return jsonify(error="That email and password do not match."), 401
    FAILED_LOGINS.pop(email, None)
    token = fresh_session(user["user_id"])
    return jsonify(user=public_user(current_user()), csrfToken=token)


@bp.post("/auth/logout")
def logout():
    return jsonify(csrfToken=fresh_session())


@bp.get("/me")
@login_required
def me():
    return jsonify(user=public_user(current_user()))


@bp.patch("/me")
@login_required
def update_me():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Send a JSON object with your changes."), 400
    user = current_user()
    try:
        changes = validate_profile(data, user)
        if "app_settings" in data:
            extra = data["app_settings"]
            if not isinstance(extra, dict) or any(key not in APP_DEFAULTS or not isinstance(value, bool)
                                                  for key, value in extra.items()):
                raise ValueError("Unknown app setting.")
            changes["app_settings"] = json.dumps({**app_settings(user), **extra})
        if "monitor_settings" in data:
            merged = monitor_settings(user)
            for key, value in validate_monitor_settings(data["monitor_settings"]).items():
                if isinstance(merged.get(key), dict):
                    merged[key].update(value)
                else:
                    merged[key] = value
            changes["monitor_settings"] = json.dumps(merged)
    except ValueError as error:
        return jsonify(error=str(error)), 400
    if changes:
        db = get_db()
        db.execute(f"UPDATE users SET {', '.join(f'{key} = ?' for key in changes)} WHERE user_id = ?",
                   (*changes.values(), user["user_id"]))
        db.commit()
        g.pop("user", None)
    return jsonify(user=public_user(current_user()))
