"""Telegram reminders: CogniSched comes to the student instead of waiting to be opened.

Setup (one time, free):
  1. In Telegram, message @BotFather, send /newbot, choose a name -> you receive a bot token.
  2. Start the backend with  TELEGRAM_BOT_TOKEN=<token>  (and COGNISCHED_APP_URL=<your site address>).
  3. Each student opens Settings -> Connect Telegram, which opens the bot with a one-time link code.

Only the standard library is used (urllib), so there is nothing extra to install.
"""
import json
import logging
import os
import secrets
from datetime import timedelta
from urllib import error as urlerror
from urllib import request as urlrequest

from flask import Blueprint, jsonify

from .auth import current_user, login_required
from .db import get_db
from .engines.scheduler import Prefs
from .timeutil import iso, now_utc, parse_instant

log = logging.getLogger("cognisched.telegram")

bp = Blueprint("telegram", __name__, url_prefix="/api/telegram")
LINK_MINUTES = 15
_bot_username = {}


def token():
    return os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()


def api_url():
    """Normally https://api.telegram.org. Override only for local testing against a fake Telegram server."""
    return os.environ.get("TELEGRAM_API_URL", "https://api.telegram.org").rstrip("/")


def app_url():
    return os.environ.get("COGNISCHED_APP_URL", "http://127.0.0.1:5173").rstrip("/")


def call(method, payload=None, timeout=10):
    """POST to the Telegram Bot API. Returns the 'result' or None (errors never crash the app)."""
    if not token():
        return None
    data = json.dumps(payload or {}).encode()
    req = urlrequest.Request(f"{api_url()}/bot{token()}/{method}", data=data,
                             headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urlrequest.urlopen(req, timeout=timeout) as response:
            body = json.loads(response.read().decode())
            return body.get("result") if body.get("ok") else None
    except (urlerror.URLError, TimeoutError, ValueError, OSError) as failure:
        log.warning("Telegram %s failed: %s", method, failure)
        return None


def send(chat_id, text):
    return call("sendMessage", {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}) is not None


def bot_username():
    configured = os.environ.get("TELEGRAM_BOT_USERNAME", "").strip().lstrip("@")
    if configured:
        return configured
    if token() and token() not in _bot_username:
        me = call("getMe")
        _bot_username[token()] = (me or {}).get("username")
    return _bot_username.get(token())


@bp.get("")
@login_required
def status():
    user = current_user()
    return jsonify(configured=bool(token()), connected=bool(user["telegram_chat_id"]), bot=bot_username() if token() else None)


@bp.post("/link")
@login_required
def link():
    if not token():
        return jsonify(error="Telegram isn't set up on this server yet. See START_HERE.md, section 6A."), 503
    user, db = current_user(), get_db()
    code = secrets.token_urlsafe(9).replace("-", "x").replace("_", "y")
    db.execute("UPDATE users SET telegram_link_code = ?, telegram_link_expires = ? WHERE user_id = ?",
               (code, iso(now_utc() + timedelta(minutes=LINK_MINUTES)), user["user_id"]))
    db.commit()
    bot = bot_username()
    return jsonify(code=code, bot=bot, url=f"https://t.me/{bot}?start={code}" if bot else None,
                   expires_minutes=LINK_MINUTES)


@bp.delete("")
@login_required
def unlink():
    db = get_db()
    db.execute("UPDATE users SET telegram_chat_id = NULL WHERE user_id = ?", (current_user()["user_id"],))
    db.commit()
    return "", 204


@bp.post("/test")
@login_required
def test():
    user = current_user()
    if not user["telegram_chat_id"]:
        return jsonify(error="Connect Telegram first."), 409
    ok = send(user["telegram_chat_id"], "✧ CogniSched test: reminders will arrive here. You've got this!")
    return (jsonify(ok=True), 200) if ok else (jsonify(error="Telegram didn't accept the message. Check the bot token."), 502)


def handle_update(db, update, now):
    """Process one incoming Telegram message (/start CODE, /stop, /today, /help)."""
    message = update.get("message") or {}
    chat = (message.get("chat") or {}).get("id")
    text = (message.get("text") or "").strip()
    if not chat or not text.startswith("/"):
        return None
    command, _, argument = text.partition(" ")
    command = command.split("@")[0].lower()
    if command == "/start" and argument:
        user = db.execute("SELECT * FROM users WHERE telegram_link_code = ?", (argument.strip(),)).fetchone()
        if user is None or not user["telegram_link_expires"] or parse_instant(user["telegram_link_expires"]) < now:
            return send(chat, "That link has expired. Open CogniSched → Settings → Connect Telegram to get a new one.")
        db.execute("UPDATE users SET telegram_chat_id = ?, telegram_link_code = NULL, telegram_link_expires = NULL "
                   "WHERE user_id = ?", (str(chat), user["user_id"]))
        db.commit()
        return send(chat, f"✧ Connected, {user['display_name'].split(' ')[0]}! I'll remind you 15 minutes before each "
                          "planned block and nudge you gently if a start slips. Send /today for today's plan or /stop to disconnect.")
    user = db.execute("SELECT * FROM users WHERE telegram_chat_id = ?", (str(chat),)).fetchone()
    if command == "/stop":
        if user:
            db.execute("UPDATE users SET telegram_chat_id = NULL WHERE user_id = ?", (user["user_id"],))
            db.commit()
        return send(chat, "Disconnected. You can reconnect any time from CogniSched → Settings.")
    if command == "/today" and user:
        tz = Prefs.from_user(dict(user)).tz
        today = now.astimezone(tz).date()
        rows = [row for row in db.execute(
            "SELECT title, planned_start_time, status FROM tasks WHERE user_id = ? AND planned_start_time IS NOT NULL "
            "AND status NOT IN ('COMPLETED', 'REVIEWED') ORDER BY planned_start_time", (user["user_id"],))
            if parse_instant(row["planned_start_time"]).astimezone(tz).date() == today]
        if not rows:
            return send(chat, "Nothing planned for today. Rest counts too ✧")
        lines = [f"{parse_instant(r['planned_start_time']).astimezone(tz).strftime('%H:%M')}  {r['title']}" for r in rows]
        return send(chat, "Today's plan:\n" + "\n".join(lines) + f"\n\nOpen: {app_url()}/#/today")
    return send(chat, "CogniSched bot ✧\n/today – today's plan\n/stop – disconnect\nConnect from CogniSched → Settings.")
