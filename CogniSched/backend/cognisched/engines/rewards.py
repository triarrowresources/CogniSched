"""Motivation that rewards the behaviour CogniSched is trying to change: STARTING ON TIME.

XP is earned mostly for on-time starts, beating a high delay prediction, finishing before deadlines and
honest reviewing. Raw hours give only a little (1 XP per 10 minutes) so the game never rewards grinding.
Streak = consecutive planned days with at least one on-time start. Days with nothing planned are rest
days and never break a streak. Every 7 successful days earns a streak shield (max 2) that protects one
missed day, so a single bad day doesn't wipe weeks of effort.
Everything is computed from the stored records, so it can't drift out of sync with the data.
"""
from datetime import timedelta

from ..timeutil import parse_instant

ON_TIME, CLOSE = 10, 30          # minutes after the planned start
XP = {"on_time_start": 20, "close_start": 10, "beat_prediction": 15, "finished_before_deadline": 15,
      "focus_10min": 1, "honest_label": 2, "alert_review": 2, "if_then_used": 3}
LEVELS = [(0, "Seed"), (100, "Sprout"), (250, "Seedling"), (500, "Sapling"), (900, "Young tree"), (1400, "Tree"),
          (2000, "Grove"), (2800, "Forest"), (3800, "Old forest"), (5000, "Rainforest")]
MAX_SHIELDS, SHIELD_EVERY = 2, 7


def level_for(xp):
    index = max(i for i, (floor, _) in enumerate(LEVELS) if xp >= floor)
    floor, name = LEVELS[index]
    nxt = LEVELS[index + 1][0] if index + 1 < len(LEVELS) else None
    return {"level": index + 1, "name": name, "floor": floor, "next": nxt,
            "progress": round((xp - floor) / (nxt - floor), 3) if nxt else 1.0}


def _first_sessions(db, user_id):
    return [dict(row) for row in db.execute(
        "SELECT s.*, t.title, t.subject FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id WHERE s.user_id = ? "
        "AND s.state IN ('finished', 'active', 'paused') AND s.is_first_session = 1 AND s.start_deviation_minutes IS NOT NULL",
        (user_id,))]


def xp_breakdown(db, user_id):
    counts = {key: 0 for key in XP}
    for s in _first_sessions(db, user_id):
        if s["start_deviation_minutes"] <= ON_TIME:
            counts["on_time_start"] += 1
        elif s["start_deviation_minutes"] <= CLOSE:
            counts["close_start"] += 1
    counts["beat_prediction"] = db.execute(
        "SELECT COUNT(*) FROM delay_predictions WHERE user_id = ? AND risk_level = 'high' AND outcome_delayed = 0",
        (user_id,)).fetchone()[0]
    counts["finished_before_deadline"] = db.execute(
        "SELECT COUNT(*) FROM tasks WHERE user_id = ? AND status IN ('COMPLETED', 'REVIEWED') AND completed_at <= deadline",
        (user_id,)).fetchone()[0]
    minutes = db.execute(   # long forgotten timers are capped at twice the plan
        "SELECT COALESCE(SUM(MIN(actual_duration_minutes, 2 * planned_duration_snapshot)), 0) FROM task_sessions "
        "WHERE user_id = ? AND state = 'finished'", (user_id,)).fetchone()[0]
    counts["focus_10min"] = int(minutes // 10)
    counts["honest_label"] = db.execute("SELECT COUNT(*) FROM distraction_events WHERE user_id = ? AND user_label IS NOT NULL",
                                        (user_id,)).fetchone()[0]
    counts["alert_review"] = db.execute("SELECT COUNT(*) FROM procrastination_alerts WHERE user_id = ? AND user_verdict IS NOT NULL",
                                        (user_id,)).fetchone()[0]
    counts["if_then_used"] = db.execute(
        "SELECT COUNT(DISTINCT t.task_id) FROM tasks t JOIN task_sessions s ON s.task_id = t.task_id WHERE t.user_id = ? "
        "AND t.then_action != '' AND s.state = 'finished'", (user_id,)).fetchone()[0]
    items = [{"rule": key, "count": counts[key], "xp": counts[key] * XP[key], "each": XP[key]} for key in XP]
    return sum(item["xp"] for item in items), items


def start_xp(db, session):
    """XP a session earned at the moment it started (on-time start, beating a high delay prediction).
    It is counted as soon as the session starts, so the finish summary adds it back to show the full total."""
    deviation = session["start_deviation_minutes"]
    if not session["is_first_session"] or deviation is None:
        return 0
    xp = XP["on_time_start"] if deviation <= ON_TIME else XP["close_start"] if deviation <= CLOSE else 0
    beat = db.execute("SELECT 1 FROM delay_predictions WHERE task_id = ? AND planned_start = ? AND risk_level = 'high' "
                      "AND outcome_delayed = 0", (session["task_id"], session["planned_start_snapshot"])).fetchone()
    return xp + (XP["beat_prediction"] if beat else 0)


def day_states(db, user_id, tz, today):
    """{local date: 'success' | 'missed'} for every day that had a planned block."""
    planned_days, success_days = set(), set()
    for s in _first_sessions(db, user_id):
        if s["planned_start_snapshot"]:
            day = parse_instant(s["planned_start_snapshot"]).astimezone(tz).date()
            planned_days.add(day)
            if s["start_deviation_minutes"] <= CLOSE:
                success_days.add(day)
    for row in db.execute("SELECT old_start FROM reschedule_events WHERE user_id = ? AND old_start IS NOT NULL", (user_id,)):
        planned_days.add(parse_instant(row["old_start"]).astimezone(tz).date())
    for row in db.execute("SELECT planned_start FROM delay_predictions WHERE user_id = ? AND outcome_delayed = 1", (user_id,)):
        planned_days.add(parse_instant(row["planned_start"]).astimezone(tz).date())
    states = {}
    for day in planned_days:
        if day in success_days:
            states[day] = "success"
        elif day < today:
            states[day] = "missed"
        else:
            states[day] = "pending"
    return states


def streak(db, user_id, tz, today):
    states = day_states(db, user_id, tz, today)
    current = best = shields = run_successes = 0
    timeline = {}
    if states:
        day, last = min(states), today
        while day <= last:
            state = states.get(day, "rest")
            if state == "success":
                current += 1
                run_successes += 1
                best = max(best, current)
                if run_successes % SHIELD_EVERY == 0:
                    shields = min(MAX_SHIELDS, shields + 1)
            elif state == "missed":
                if shields:
                    shields -= 1
                    state = "shielded"
                else:
                    current = run_successes = 0
            timeline[day] = state
            day += timedelta(days=1)
    strip = [{"date": (today - timedelta(days=offset)).isoformat(),
              "state": timeline.get(today - timedelta(days=offset), "rest")} for offset in range(13, -1, -1)]
    return {"current": current, "best": best, "shields": shields, "days": strip}


BADGES = [
    ("first_on_time", "First on-time start", "Start a planned block within 10 minutes."),
    ("streak_3", "Three in a row", "3 planned days with an on-time start."),
    ("streak_7", "Week of momentum", "A 7-day streak (earns a shield)."),
    ("beat_prediction", "Prediction breaker", "Start on time when CogniSched predicted a high delay risk."),
    ("early_bird", "Early bird", "Finish a task at least 24 hours before its deadline."),
    ("deep_focus", "Deep focus", "25+ camera-monitored minutes with 90%+ on-screen time."),
    ("honest_reviewer", "Honest reviewer", "Label 10 camera cues or alerts."),
    ("planner_pro", "If-then planner", "Use if-then plans on 5 tasks."),
    ("know_yourself", "Know your rhythm", "Complete the chronotype quiz."),
    ("buddy_up", "Study buddy", "Connect with a study buddy."),
]


def badges(db, user, items, streak_info):
    count = {item["rule"]: item["count"] for item in items}
    uid = user["user_id"]
    early = db.execute("SELECT COUNT(*) FROM tasks WHERE user_id = ? AND status IN ('COMPLETED', 'REVIEWED') AND "
                       "julianday(deadline) - julianday(completed_at) >= 1", (uid,)).fetchone()[0]
    deep = db.execute("SELECT COUNT(*) FROM task_sessions WHERE user_id = ? AND state = 'finished' AND monitored_seconds >= 1500 "
                      "AND distracted_seconds <= monitored_seconds * 0.1", (uid,)).fetchone()[0]
    plans = db.execute("SELECT COUNT(*) FROM tasks WHERE user_id = ? AND then_action != ''", (uid,)).fetchone()[0]
    buddies = db.execute("SELECT COUNT(*) FROM buddies WHERE user_id = ?", (uid,)).fetchone()[0]
    progress = {
        "first_on_time": (count["on_time_start"], 1), "streak_3": (streak_info["best"], 3), "streak_7": (streak_info["best"], 7),
        "beat_prediction": (count["beat_prediction"], 1), "early_bird": (early, 1), "deep_focus": (deep, 1),
        "honest_reviewer": (count["honest_label"] + count["alert_review"], 10), "planner_pro": (plans, 5),
        "know_yourself": (1 if user["chronotype"] else 0, 1), "buddy_up": (buddies, 1),
    }
    return [{"id": key, "name": name, "how": how, "earned": progress[key][0] >= progress[key][1],
             "progress": min(progress[key][0], progress[key][1]), "target": progress[key][1]} for key, name, how in BADGES]


def garden(db, user_id, tz, today):
    """One plant per on-time start this week (Monday-Sunday)."""
    monday = today - timedelta(days=today.weekday())
    plants = []
    for s in _first_sessions(db, user_id):
        day = parse_instant(s["actual_start_time"]).astimezone(tz).date()
        if day >= monday and s["start_deviation_minutes"] <= CLOSE:
            plants.append({"date": day.isoformat(), "subject": s["subject"],
                           "kind": "bloom" if s["start_deviation_minutes"] <= ON_TIME else "sprout"})
    return sorted(plants, key=lambda p: p["date"])


def summary(db, user, tz, today):
    total, items = xp_breakdown(db, user["user_id"])
    streak_info = streak(db, user["user_id"], tz, today)
    return {"xp": total, "level": level_for(total), "breakdown": items, "streak": streak_info,
            "badges": badges(db, user, items, streak_info), "garden": garden(db, user["user_id"], tz, today)}
