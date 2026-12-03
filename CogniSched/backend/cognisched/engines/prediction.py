"""Procrastination PREDICTION: a delay-risk score for each planned block, made *before* it starts.

The v1 engine detected delays afterwards. This module predicts them, so CogniSched can step in early.
Risk = weighted average of six transparent factors (each scaled 0-1):

  subject     how often this subject's sessions started 30+ min late   (Laplace-smoothed: no data = 50%)
  personal    the student's last 10 starts overall                     (Laplace-smoothed)
  slot        low productivity score for the planned time slot         (5 - score) / 4
  difficulty  task aversiveness                                         (difficulty - 1) / 4      [Steel, 2007]
  reschedules times the task has already been moved                    min(count, 3) / 3
  appraisal   optional "How do you feel about starting this?" 1-5       (5 - answer) / 4
              (an experience-sampling study found that devaluing a task predicts actually delaying it)

Score >= 60 high, >= 40 medium. A prediction is stored 15 minutes before the block and its real
outcome (started > 30 min late, or never) is filled in afterwards -> accuracy, precision, recall, Brier score.
A walk-forward backtest replays past sessions using only earlier data, for offline evaluation.
"""
import json
from datetime import timedelta

from ..timeutil import iso, parse_instant, slot_label, slot_of
from . import kindness
from .cognitive_load import DECAY, RECENT_WEIGHT, load_profile, slot_score
from .scheduler import Prefs

WEIGHTS = {"subject": 0.30, "personal": 0.15, "slot": 0.15, "difficulty": 0.15, "reschedules": 0.10, "appraisal": 0.15}
HIGH, MEDIUM = 60, 40
PREDICT_THRESHOLD = 50            # a score of 50+ counts as "predicted to be delayed" in the evaluation
LEAD_MINUTES = 15                 # predictions are made this long before the planned start
DELAY_MINUTES = 30                # same definition as FR5-A
OPEN = ("PLANNED", "RESCHEDULED", "OVERDUE")


def level_of(score):
    return "high" if score >= HIGH else "medium" if score >= MEDIUM else "low"


def score_task(task, planned_start, history, profile, user, tz, reschedules, appraisal=None):
    """Pure function: same inputs -> same score. `history` = earlier first sessions [(subject, deviation)]."""
    subject = task["subject"].strip().lower()
    same = [dev for subj, dev in history if subj == subject]
    late_same = sum(1 for dev in same if dev > DELAY_MINUTES)
    recent = [dev for _, dev in history[-10:]]
    late_recent = sum(1 for dev in recent if dev > DELAY_MINUTES)
    slot = slot_of(planned_start, tz)
    slot_value, slot_count, basis = slot_score(slot, profile, user["peak_period"], user["chronotype"])
    factors = [
        ("subject", (late_same + 1) / (len(same) + 2),
         f"{task['subject']}: {late_same} of {len(same)} past sessions started late" if same
         else f"No history for {task['subject']} yet (assumed 50%)"),
        ("personal", (late_recent + 1) / (len(recent) + 2),
         f"Recent starts overall: {late_recent} of {len(recent)} late" if recent else "No recent starts yet (assumed 50%)"),
        ("slot", min(1, max(0, (5 - slot_value) / 4)),
         f"Productivity at {slot_label(slot)}: {slot_value:.1f}/5" + (" (assumed)" if basis != "history" else "")),
        ("difficulty", (task["difficulty_level"] - 1) / 4, f"Difficulty {task['difficulty_level']}/5"),
        ("reschedules", min(reschedules, 3) / 3,
         f"Already moved {reschedules}×" if reschedules else "Never rescheduled"),
    ]
    if appraisal is not None:
        factors.append(("appraisal", (5 - appraisal) / 4, f"You rated starting it {appraisal}/5"))
    total = sum(WEIGHTS[name] for name, _, _ in factors)
    score = round(100 * sum(WEIGHTS[name] * value for name, value, _ in factors) / total)
    detail = [{"factor": name, "value": round(value, 2), "weight": WEIGHTS[name],
               "impact": round(100 * WEIGHTS[name] * value / total), "text": text} for name, value, text in factors]
    detail.sort(key=lambda item: -item["impact"])
    return {"score": score, "level": level_of(score), "factors": detail,
            "summary": "Main reasons: " + "; ".join(item["text"] for item in detail[:2]) + "."}


def load_history(db, user_id, before=None):
    rows = db.execute(
        "SELECT t.subject, s.start_deviation_minutes, s.actual_start_time FROM task_sessions s JOIN tasks t "
        "ON t.task_id = s.task_id WHERE s.user_id = ? AND s.state = 'finished' AND s.is_first_session = 1 "
        "AND s.start_deviation_minutes IS NOT NULL ORDER BY s.actual_start_time", (user_id,)).fetchall()
    return [(row["subject"].strip().lower(), row["start_deviation_minutes"]) for row in rows
            if before is None or row["actual_start_time"] < before]


def assess(db, user, task, planned_start, appraisal=None):
    prefs = Prefs.from_user(user)
    return score_task(task, planned_start, load_history(db, user["user_id"]), load_profile(db, user["user_id"]),
                      user, prefs.tz, task["reschedule_count"], appraisal)


def serialize(row):
    data = dict(row)
    data["factors"] = json.loads(data["factors"] or "[]")
    return data


def store(db, user, task, now, appraisal=None):
    """Create (or refresh) the prediction for the task's current planned start. Returns the stored row."""
    planned = parse_instant(task["planned_start_time"])
    result = assess(db, user, task, planned, appraisal)
    db.execute(
        "INSERT INTO delay_predictions (user_id, task_id, planned_start, risk_score, risk_level, factors, appraisal, "
        "created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (task_id, planned_start) DO UPDATE SET "
        "risk_score = excluded.risk_score, risk_level = excluded.risk_level, factors = excluded.factors, "
        "appraisal = COALESCE(excluded.appraisal, appraisal)",
        (user["user_id"], task["task_id"], task["planned_start_time"], result["score"], result["level"],
         json.dumps(result["factors"]), appraisal, iso(now)))
    return serialize(db.execute("SELECT * FROM delay_predictions WHERE task_id = ? AND planned_start = ?",
                                (task["task_id"], task["planned_start_time"])).fetchone())


def intervention(prediction, task, now):
    """Pick the support for this risk level (start-small, reflection prompt, if-then reminder, split)."""
    minutes = max(0, round((parse_instant(prediction["planned_start"]) - now).total_seconds() / 60))
    key, prompt = kindness.reflection_prompt(prediction["prediction_id"])
    return {
        "message": kindness.start_nudge(task["title"], minutes, prediction["risk_level"], prediction["prediction_id"]),
        "start_small": prediction["risk_level"] == "high",
        "reflection": {"key": key, "question": prompt} if prediction["risk_level"] != "low" else None,
        "if_then": {"if": task["if_cue"], "then": task["then_action"]} if task["then_action"] else None,
        "suggest_split": prediction["risk_level"] == "high" and task["estimated_duration_minutes"] >= 60,
        "minutes_until": minutes,
    }


def upcoming_nudges(db, user, now, channel="app"):
    """Tasks starting within LEAD_MINUTES (prediction + support), and tasks 15-30 min late (gentle nudge).
    Each nudge is returned once per channel, tracked in notification_log."""
    nudges = []
    active = {row[0] for row in db.execute(
        "SELECT task_id FROM task_sessions WHERE user_id = ? AND state IN ('active', 'paused')", (user["user_id"],))}
    marks = ",".join("?" for _ in OPEN)
    tasks = [dict(row) for row in db.execute(
        f"SELECT * FROM tasks WHERE user_id = ? AND status IN ({marks}) AND planned_start_time BETWEEN ? AND ?",
        (user["user_id"], *OPEN, iso(now - timedelta(minutes=DELAY_MINUTES)), iso(now + timedelta(minutes=LEAD_MINUTES))))]
    for task in tasks:
        if task["task_id"] in active:
            continue
        start = parse_instant(task["planned_start_time"])
        if start >= now:
            kind, ref = "start", f"task:{task['task_id']}:{task['planned_start_time']}"
        elif now - start >= timedelta(minutes=15):
            kind, ref = "late", f"task:{task['task_id']}:{task['planned_start_time']}"
        else:
            continue
        if db.execute("SELECT 1 FROM notification_log WHERE user_id = ? AND channel = ? AND kind = ? AND ref = ?",
                      (user["user_id"], channel, kind, ref)).fetchone():
            continue
        prediction = store(db, user, task, now) if kind == "start" else serialize(db.execute(
            "SELECT * FROM delay_predictions WHERE task_id = ? AND planned_start = ?",
            (task["task_id"], task["planned_start_time"])).fetchone() or store(db, user, task, now))
        db.execute("INSERT OR IGNORE INTO notification_log (user_id, channel, kind, ref, sent_at) VALUES (?, ?, ?, ?, ?)",
                   (user["user_id"], channel, kind, ref, iso(now)))
        support = intervention(prediction, task, now)
        if kind == "late":
            support["message"] = kindness.late_nudge(task["title"], prediction["prediction_id"])
        nudges.append({"kind": kind, "task": {key: task[key] for key in (
            "task_id", "title", "subject", "difficulty_level", "estimated_duration_minutes", "planned_start_time",
            "if_cue", "then_action")}, "prediction": prediction, "support": support})
    return nudges


def resolve(db, user_id, now):
    """Fill in real outcomes once the 30-minute allowance after a predicted start has passed."""
    pending = db.execute("SELECT p.*, t.planned_start_time AS current_start, t.status, t.completed_at FROM "
                         "delay_predictions p JOIN tasks t ON t.task_id = p.task_id WHERE p.user_id = ? "
                         "AND p.resolved_at IS NULL AND p.planned_start < ?",
                         (user_id, iso(now - timedelta(minutes=DELAY_MINUTES)))).fetchall()
    for row in pending:
        planned = parse_instant(row["planned_start"])
        session = db.execute(
            "SELECT actual_start_time FROM task_sessions WHERE task_id = ? AND state != 'discarded' AND actual_start_time >= ? "
            "ORDER BY actual_start_time LIMIT 1", (row["task_id"], iso(planned - timedelta(hours=2)))).fetchone()
        outcome, offset, response = None, None, row["response"]
        if session:
            offset = round((parse_instant(session["actual_start_time"]) - planned).total_seconds() / 60, 1)
            outcome = int(offset > DELAY_MINUTES)
        elif row["status"] in ("COMPLETED", "REVIEWED") and row["completed_at"] and row["completed_at"] <= iso(planned + timedelta(minutes=DELAY_MINUTES)):
            outcome = 0
        elif row["current_start"] != row["planned_start"] and not db.execute(
                "SELECT 1 FROM reschedule_events WHERE task_id = ? AND old_start = ?",
                (row["task_id"], row["planned_start"])).fetchone():
            response = response or "replanned_by_student"           # moved by the student before it began: no outcome
        else:
            outcome = 1                                               # the block passed without a start
        db.execute("UPDATE delay_predictions SET outcome_delayed = ?, start_offset_minutes = ?, response = ?, "
                   "resolved_at = ? WHERE prediction_id = ?", (outcome, offset, response, iso(now), row["prediction_id"]))


def resolve_on_start(db, task_id, planned_start, deviation, now):
    """Immediate outcome when the session starts, so the student sees 'you beat the prediction' at once."""
    if planned_start is None or deviation is None:
        return None
    row = db.execute("SELECT * FROM delay_predictions WHERE task_id = ? AND planned_start = ? AND resolved_at IS NULL",
                     (task_id, planned_start)).fetchone()
    if row is None:
        return None
    outcome = int(deviation > DELAY_MINUTES)
    db.execute("UPDATE delay_predictions SET outcome_delayed = ?, start_offset_minutes = ?, resolved_at = ? "
               "WHERE prediction_id = ?", (outcome, deviation, iso(now), row["prediction_id"]))
    return {"risk_level": row["risk_level"], "risk_score": row["risk_score"], "delayed": bool(outcome),
            "beat_prediction": row["risk_level"] == "high" and not outcome}


def metrics(pairs):
    """pairs = [(score, delayed 0/1)] -> accuracy, precision, recall, Brier score, mean scores."""
    n = len(pairs)
    if not n:
        return {"n": 0}
    tp = sum(1 for s, y in pairs if s >= PREDICT_THRESHOLD and y)
    fp = sum(1 for s, y in pairs if s >= PREDICT_THRESHOLD and not y)
    fn = sum(1 for s, y in pairs if s < PREDICT_THRESHOLD and y)
    tn = n - tp - fp - fn
    late = [s for s, y in pairs if y]
    ontime = [s for s, y in pairs if not y]
    return {
        "n": n, "delayed": len(late), "base_rate": round(len(late) / n, 3),
        "accuracy": round((tp + tn) / n, 3), "precision": round(tp / (tp + fp), 3) if tp + fp else None,
        "recall": round(tp / (tp + fn), 3) if tp + fn else None,
        "brier": round(sum((s / 100 - y) ** 2 for s, y in pairs) / n, 3),
        "mean_score_delayed": round(sum(late) / len(late), 1) if late else None,
        "mean_score_on_time": round(sum(ontime) / len(ontime), 1) if ontime else None,
        "threshold": PREDICT_THRESHOLD,
    }


def live_metrics(db, user_id):
    rows = db.execute("SELECT risk_score, outcome_delayed FROM delay_predictions WHERE user_id = ? "
                      "AND outcome_delayed IS NOT NULL", (user_id,)).fetchall()
    return metrics([(row[0], row[1]) for row in rows])


def backtest(db, user):
    """Walk-forward validation: replay past first sessions in time order, predicting each from earlier data only
    (history, a productivity profile rebuilt step by step, and reschedules made before that start)."""
    prefs = Prefs.from_user(user)
    sessions = [dict(row) for row in db.execute(
        "SELECT s.*, t.subject, t.difficulty_level, t.title FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id "
        "WHERE s.user_id = ? AND s.state = 'finished' ORDER BY s.actual_start_time", (user["user_id"],))]
    history, profile, pairs = [], {}, []
    for s in sessions:
        if s["is_first_session"] and s["start_deviation_minutes"] is not None and s["planned_start_snapshot"]:
            planned = parse_instant(s["planned_start_snapshot"])
            moved = db.execute("SELECT COUNT(*) FROM reschedule_events WHERE task_id = ? AND created_at < ?",
                               (s["task_id"], s["planned_start_snapshot"])).fetchone()[0]
            result = score_task(s, planned, history, profile, user, prefs.tz, moved)
            pairs.append((result["score"], int(s["start_deviation_minutes"] > DELAY_MINUTES)))
            history.append((s["subject"].strip().lower(), s["start_deviation_minutes"]))
        rating = s["blended_rating"] if s["blended_rating"] is not None else s["productivity_rating"]
        if rating is not None:
            slot = slot_of(parse_instant(s["actual_start_time"]), prefs.tz)
            old = profile.get(slot)
            profile[slot] = (rating, 1) if old is None else (DECAY * old[0] + RECENT_WEIGHT * rating, old[1] + 1)
    result = metrics(pairs)
    result["method"] = "walk-forward: each start predicted using only sessions before it"
    return result
