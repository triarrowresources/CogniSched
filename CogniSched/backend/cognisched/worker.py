"""Background worker: the Chapter 3 "System Timer" that keeps running when no browser tab is open.

Every 30 seconds it, for every student:
  * stores a delay-risk prediction 15 minutes before each planned block (so predictions exist even if the
    app is closed) and resolves past predictions with the real outcome,
  * every 5 minutes reschedules overdue tasks (earliest deadline first) and re-checks procrastination rules,
  * sends Telegram reminders, late-start nudges, reschedule notices, buddy cheers and the Monday Study Wrapped
    (only when TELEGRAM_BOT_TOKEN is set and the student connected Telegram).

Started automatically by `python app.py` (set COGNISCHED_WORKER=0 to disable), or run on its own with
`flask --app app worker` when the website is served by gunicorn/waitress.
"""
from datetime import timedelta
import logging
import threading
import time

from . import telegram
from .auth import app_settings
from .coach import week_stats
from .db import connect
from .engines import kindness, prediction, procrastination
from .engines.scheduler import Prefs, reschedule_overdue
from .timeutil import iso, local_at, now_utc, parse_instant

log = logging.getLogger("cognisched.worker")
TICK_SECONDS = 30
RESCHEDULE_EVERY_SECONDS = 300


class Worker:
    def __init__(self, app):
        self.app = app
        self.offset = None
        self.last_reschedule = float("-inf")
        self.stopping = threading.Event()

    def start(self):
        thread = threading.Thread(target=self.run, name="cognisched-worker", daemon=True)
        thread.start()
        return thread

    def run(self):
        log.info("CogniSched background worker started (Telegram %s)", "on" if telegram.token() else "off")
        while not self.stopping.is_set():
            try:
                self.tick()
            except Exception:                                   # never let one bad tick stop the worker
                log.exception("Worker tick failed")
            self.stopping.wait(TICK_SECONDS)

    def tick(self, now=None):
        now = now or now_utc()
        reschedule = time.monotonic() - self.last_reschedule >= RESCHEDULE_EVERY_SECONDS
        sent = []
        with self.app.app_context():
            db = connect(self.app.config["DATABASE"])
            try:
                if telegram.token():
                    self.poll(db, now)
                for user in [dict(row) for row in db.execute("SELECT * FROM users")]:
                    sent += self.for_user(db, user, now, reschedule)
                    db.commit()
            finally:
                db.close()
        if reschedule:
            self.last_reschedule = time.monotonic()
        return sent

    def poll(self, db, now):
        updates = telegram.call("getUpdates", {"offset": self.offset, "timeout": 0, "allowed_updates": ["message"]}) or []
        for update in updates:
            self.offset = update["update_id"] + 1
            telegram.handle_update(db, update, now)

    def once(self, db, user, kind, ref, now):
        """True the first time (user, telegram, kind, ref) is seen; records it."""
        cursor = db.execute("INSERT OR IGNORE INTO notification_log (user_id, channel, kind, ref, sent_at) "
                            "VALUES (?, 'telegram', ?, ?, ?)", (user["user_id"], kind, ref, iso(now)))
        return cursor.rowcount == 1

    def for_user(self, db, user, now, reschedule):
        sent = []
        chat = user["telegram_chat_id"] if telegram.token() else None
        settings = app_settings(user)
        tz = Prefs.from_user(user).tz
        events = reschedule_overdue(db, user, now) if reschedule else []
        if reschedule:
            procrastination.evaluate(db, user["user_id"], iso(now))
        prediction.resolve(db, user["user_id"], now)
        nudges = prediction.upcoming_nudges(db, user, now, channel="telegram" if chat else "worker")
        if not chat:
            return sent
        link = telegram.app_url()
        for nudge in nudges:
            task, support = nudge["task"], nudge["support"]
            if nudge["kind"] == "start" and settings["telegram_reminders"]:
                when = parse_instant(task["planned_start_time"]).astimezone(tz).strftime("%H:%M")
                lines = [f"⏰ {when} · {task['title']}", support["message"]]
                if support["if_then"]:
                    lines.append(f"Your plan: if {support['if_then']['if']}, then {support['if_then']['then']}.")
                if nudge["prediction"]["risk_level"] != "low":
                    lines.append(f"Delay risk: {nudge['prediction']['risk_level']} ({nudge['prediction']['risk_score']}%).")
                lines.append(f"Start: {link}/#/focus?task={task['task_id']}")
                sent.append(("start", telegram.send(chat, "\n".join(lines))))
            elif nudge["kind"] == "late" and settings["telegram_nudges"]:
                sent.append(("late", telegram.send(chat, f"{support['message']}\n{link}/#/focus?task={task['task_id']}")))
        if settings["telegram_reminders"]:
            for event in events:
                when = parse_instant(event["new_start"]).astimezone(tz).strftime("%a %d %b, %H:%M") if event["new_start"] else None
                text = (kindness.missed_block(event["title"], when, event["task_id"]) if event["outcome"] == "RESCHEDULED"
                        else kindness.at_risk(event["title"], event["reason"], event["task_id"]))
                sent.append(("reschedule", telegram.send(chat, text)))
        if settings["telegram_cheers"]:
            for row in db.execute("SELECT c.cheer_id, c.message, u.display_name FROM cheers c JOIN users u ON u.user_id = c.from_user "
                                  "WHERE c.to_user = ? AND c.created_at > ?", (user["user_id"], iso(now - timedelta(hours=1)))).fetchall():
                if self.once(db, user, "cheer", str(row["cheer_id"]), now):
                    sent.append(("cheer", telegram.send(chat, f"👏 {row['display_name']}: {row['message']}")))
        local = now.astimezone(tz)
        if settings["telegram_weekly"] and local.weekday() == 0 and 9 <= local.hour < 12:
            week = local.date() - timedelta(days=7)
            if self.once(db, user, "weekly", week.isoformat(), now):
                lo = local_at(week, 0, tz)
                stats = week_stats(db, user["user_id"], tz, lo, lo + timedelta(days=7))
                lines = [f"✧ Your Study Wrapped ({week.strftime('%d %b')}–{(week + timedelta(days=6)).strftime('%d %b')})",
                         f"{stats['sessions']} focus sessions · {stats['focus_minutes']} minutes",
                         f"On-time starts: {stats['on_time_rate']}%" if stats["on_time_rate"] is not None else "No planned starts last week",
                         "New week, fresh start. Plan just the first 2 minutes of Monday's task.",
                         f"See more: {link}/#/wrapped"]
                sent.append(("weekly", telegram.send(chat, "\n".join(lines))))
        return sent
