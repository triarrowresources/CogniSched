"""FR6, FR9, FR10: procrastination dashboard data, evaluation metrics (Chapter 3.3.3) and CSV export."""
import csv
import io
from datetime import timedelta

from flask import Blueprint, Response, jsonify, request

from .auth import current_user, login_required, supportive
from .db import get_db, one, rows
from .engines import kindness, prediction
from .engines.cognitive_load import curve, load_profile
from .engines.focus import focus_span
from .engines.procrastination import DELAY_THRESHOLD_MINUTES
from .engines.scheduler import Prefs
from .timeutil import iso, now_utc, parse_instant, slot_of

bp = Blueprint("insights", __name__, url_prefix="/api")
FR5_CATEGORIES = ("DELAYED_START", "CHRONIC_PATTERN", "UNDERESTIMATION")


def pct(part, whole):
    return round(100 * part / whole) if whole else None


@bp.get("/insights")
@login_required
def insights():
    user, now, db = current_user(), now_utc(), get_db()
    prefs = Prefs.from_user(user)
    uid = user["user_id"]
    tasks = rows(db.execute("SELECT * FROM tasks WHERE user_id = ?", (uid,)))
    sessions = rows(db.execute(
        "SELECT s.*, t.title, t.subject, t.difficulty_level FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id "
        "WHERE s.user_id = ? AND s.state = 'finished' ORDER BY s.actual_start_time", (uid,)))
    done = [t for t in tasks if t["status"] in ("COMPLETED", "REVIEWED")]
    on_time = [t for t in done if t["completed_at"] and t["completed_at"] <= t["deadline"]]
    week_ago = iso(now - timedelta(days=7))
    recent = [s for s in sessions if s["actual_start_time"] >= week_ago]
    starts = [s for s in sessions if s["is_first_session"] and s["start_deviation_minutes"] is not None]
    delayed = [s for s in starts if s["start_deviation_minutes"] > DELAY_THRESHOLD_MINUTES]

    trend = []
    today = now.astimezone(prefs.tz).date()
    monday = today - timedelta(days=today.weekday())
    for offset in range(7, -1, -1):
        week_start = monday - timedelta(weeks=offset)
        items = [s for s in starts if week_start <= parse_instant(s["actual_start_time"]).astimezone(prefs.tz).date()
                 < week_start + timedelta(days=7)]
        late = [s for s in items if s["start_deviation_minutes"] > DELAY_THRESHOLD_MINUTES]
        trend.append({"week_start": week_start.isoformat(), "sessions": len(items), "delayed": len(late),
                      "avg_delay": round(sum(max(0, s["start_deviation_minutes"]) for s in items) / len(items), 1)
                      if items else None})

    by_subject = {}
    for s in starts:
        entry = by_subject.setdefault(s["subject"], {"subject": s["subject"], "sessions": 0, "delayed": 0})
        entry["sessions"] += 1
        entry["delayed"] += s["start_deviation_minutes"] > DELAY_THRESHOLD_MINUTES
    for entry in by_subject.values():
        entry["ratio"] = round(entry["delayed"] / entry["sessions"], 2)

    under = {}
    for t in done:
        if t["logged_minutes"] > 0:
            entry = under.setdefault(t["subject"], {"subject": t["subject"], "tasks": 0, "total": 0.0})
            entry["tasks"] += 1
            entry["total"] += t["logged_minutes"] / t["estimated_duration_minutes"]
    underestimation = [{"subject": e["subject"], "tasks": e["tasks"], "avg_ratio": round(e["total"] / e["tasks"], 2)}
                       for e in under.values()]

    lo = now.astimezone(prefs.tz).replace(hour=0, minute=0, second=0)
    today_blocks = [{"title": t["title"], "slot": slot_of(parse_instant(t["planned_start_time"]), prefs.tz),
                     "difficulty": t["difficulty_level"], "status": t["status"]}
                    for t in tasks if t["planned_start_time"]
                    and lo <= parse_instant(t["planned_start_time"]).astimezone(prefs.tz) < lo + timedelta(days=1)]

    monitored = [s for s in sessions if s["monitored_seconds"] > 0][-12:]
    cue_rows = rows(db.execute("SELECT cue_type, COUNT(*) AS n, SUM(duration_seconds) AS seconds FROM distraction_events "
                               "WHERE user_id = ? GROUP BY cue_type", (uid,)))
    alerts = with_support(user, rows(db.execute("SELECT * FROM procrastination_alerts WHERE user_id = ? AND is_active = 1 "
                                                "ORDER BY last_updated DESC, alert_id DESC LIMIT 40", (uid,))))
    summary = {
        "tasks_total": len(tasks), "completed": len(done),
        "open": sum(1 for t in tasks if t["status"] not in ("COMPLETED", "REVIEWED")),
        "at_risk": sum(1 for t in tasks if t["status"] == "AT_RISK"),
        "completion_rate": pct(len(done), len(tasks)), "on_time_rate": pct(len(on_time), len(done)),
        "focus_minutes_7d": round(sum(s["actual_duration_minutes"] or 0 for s in recent)),
        "sessions_7d": len(recent), "delayed_start_rate": pct(len(delayed), len(starts)),
        "avg_start_delay": round(sum(s["start_deviation_minutes"] for s in starts) / len(starts), 1) if starts else None,
        "rated_sessions": sum(1 for s in sessions if s["productivity_rating"]),
    }
    text = []
    if len(starts) < 3:
        text.append("Not enough data yet: finish at least three planned focus sessions to see delay patterns.")
    else:
        text.append(f"{summary['delayed_start_rate']}% of your planned sessions started more than "
                    f"{DELAY_THRESHOLD_MINUTES} minutes late (average start offset {summary['avg_start_delay']} min).")
        worst = max(by_subject.values(), key=lambda e: (e["ratio"], e["sessions"]))
        if worst["delayed"]:
            text.append(f"{worst['subject']} is delayed most often ({worst['delayed']} of {worst['sessions']} sessions).")
    profile = load_profile(db, uid)
    if profile:
        best = max(profile.items(), key=lambda item: (item[1][0], item[1][1]))
        text.append(f"Your highest-rated start time so far is {best[0] // 60:02d}:{best[0] % 60:02d} "
                    f"({best[1][0]:.1f}/5 from {best[1][1]} rated sessions).")
    if monitored:
        total = sum(s["monitored_seconds"] for s in monitored)
        away = sum(s["distracted_seconds"] for s in monitored)
        text.append(f"Across your last {len(monitored)} camera-monitored sessions you faced your work "
                    f"{100 - pct(away, total)}% of the monitored time.")
    return jsonify(
        summary=summary, delay_trend=trend, delays_by_subject=sorted(by_subject.values(), key=lambda e: -e["ratio"]),
        underestimation_by_subject=underestimation, curve=curve(profile, user["peak_period"], user["chronotype"]), today_blocks=today_blocks,
        focus_sessions=[{"session_id": s["session_id"], "title": s["title"], "date": s["actual_start_time"],
                         "minutes": s["actual_duration_minutes"], "monitored_seconds": s["monitored_seconds"],
                         "distracted_seconds": s["distracted_seconds"], "cues": s["cue_count"],
                         "on_screen_pct": 100 - pct(s["distracted_seconds"], s["monitored_seconds"]),
                         "camera_score": s["camera_score"], "rating": s["productivity_rating"]} for s in monitored],
        focus_span=focus_span(db, uid, user["focus_minutes"]),
        cue_breakdown=cue_rows,
        planned_vs_actual=[{"session_id": s["session_id"], "title": s["title"], "subject": s["subject"],
                            "planned_start": s["planned_start_snapshot"], "actual_start": s["actual_start_time"],
                            "deviation": s["start_deviation_minutes"], "minutes": s["actual_duration_minutes"],
                            "planned_minutes": s["planned_duration_snapshot"], "ratio": s["duration_deviation_ratio"],
                            "rating": s["productivity_rating"]} for s in sessions[-15:]][::-1],
        alerts=alerts, text_summary=text)


def with_support(user, alerts):
    kind = supportive(user)
    for alert in alerts:
        alert["support"] = kindness.alert_support(alert) if kind else None
    return alerts


@bp.get("/alerts")
@login_required
def list_alerts():
    user = current_user()
    return jsonify(alerts=with_support(user, rows(get_db().execute(
        "SELECT * FROM procrastination_alerts WHERE user_id = ? ORDER BY is_active DESC, last_updated DESC",
        (user["user_id"],)))))


@bp.patch("/alerts/<int:alert_id>")
@login_required
def update_alert(alert_id):
    data = request.get_json(silent=True) or {}
    db, uid = get_db(), current_user()["user_id"]
    if one(db.execute("SELECT 1 FROM procrastination_alerts WHERE alert_id = ? AND user_id = ?", (alert_id, uid))) is None:
        return jsonify(error="Not found."), 404
    if "user_verdict" in data:
        if data["user_verdict"] not in ("agree", "disagree", None):
            return jsonify(error="Verdict must be agree, disagree or null."), 400
        db.execute("UPDATE procrastination_alerts SET user_verdict = ? WHERE alert_id = ?", (data["user_verdict"], alert_id))
    if "acknowledged" in data:
        if not isinstance(data["acknowledged"], bool):
            return jsonify(error="acknowledged must be true or false."), 400
        db.execute("UPDATE procrastination_alerts SET acknowledged = ? WHERE alert_id = ?",
                   (int(data["acknowledged"]), alert_id))
    db.commit()
    return jsonify(alert=one(db.execute("SELECT * FROM procrastination_alerts WHERE alert_id = ?", (alert_id,))))


@bp.get("/evaluation")
@login_required
def evaluation():
    """Chapter 3.3.3 metrics from in-app confirmations: precision, recall, F1, rescheduling coverage, cue review."""
    db, uid = get_db(), current_user()["user_id"]
    marks = ",".join("?" for _ in FR5_CATEGORIES)
    verdicts = rows(db.execute(f"SELECT user_verdict, COUNT(*) AS n FROM procrastination_alerts WHERE user_id = ? "
                               f"AND alert_category IN ({marks}) GROUP BY user_verdict", (uid, *FR5_CATEGORIES)))
    counts = {row["user_verdict"]: row["n"] for row in verdicts}
    tp, fp, pending = counts.get("agree", 0), counts.get("disagree", 0), counts.get(None, 0)
    fn = db.execute(
        "SELECT COUNT(*) FROM task_sessions s WHERE s.user_id = ? AND s.state = 'finished' AND s.is_first_session = 1 "
        "AND s.self_reported_delay = 1 AND NOT EXISTS (SELECT 1 FROM procrastination_alerts a WHERE a.user_id = s.user_id "
        "AND a.alert_category = 'DELAYED_START' AND a.dedupe_key = 'session:' || s.session_id)", (uid,)).fetchone()[0]
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    f1 = 2 * precision * recall / (precision + recall) if precision and recall else None
    outcomes = {row["outcome"]: row["n"] for row in db.execute(
        "SELECT outcome, COUNT(*) AS n FROM reschedule_events WHERE user_id = ? GROUP BY outcome", (uid,))}
    moved, risk = outcomes.get("RESCHEDULED", 0), outcomes.get("AT_RISK", 0)
    labels = {row["user_label"]: row["n"] for row in db.execute(
        "SELECT user_label, COUNT(*) AS n FROM distraction_events WHERE user_id = ? AND cue_type != 'yawn' "
        "GROUP BY user_label", (uid,))}
    labelled = sum(n for label, n in labels.items() if label)
    return jsonify(
        procrastination={"true_positives": tp, "false_positives": fp, "false_negatives": fn, "unreviewed": pending,
                         "precision": round(precision, 3) if precision is not None else None,
                         "recall": round(recall, 3) if recall is not None else None,
                         "f1": round(f1, 3) if f1 is not None else None, "target_precision": 0.8, "target_recall": 0.75},
        rescheduling={"rescheduled": moved, "at_risk": risk,
                      "coverage": round(moved / (moved + risk), 3) if moved + risk else None, "target": 0.9},
        camera_cues={"labelled": labelled, "unlabelled": labels.get(None, 0),
                     "confirmed_distraction": labels.get("distraction", 0),
                     "study_reference": labels.get("study_reference", 0), "break": labels.get("break", 0),
                     "other": labels.get("other", 0),
                     "confirmed_share": round(labels.get("distraction", 0) / labelled, 3) if labelled else None},
        prediction={"live": prediction.live_metrics(db, uid), "backtest": prediction.backtest(db, current_user())},
        if_then=if_then_effect(db, uid),
        note="Figures come only from your own confirmations and records. Report sample sizes alongside them.")


def if_then_effect(db, uid):
    """On-time start rate of planned first sessions, for tasks with vs without an if-then plan."""
    result = {}
    for label, condition in (("with_plan", "t.then_action != ''"), ("without_plan", "t.then_action = ''")):
        row = db.execute(f"SELECT COUNT(*), SUM(s.start_deviation_minutes <= 30) FROM task_sessions s JOIN tasks t ON "
                         f"t.task_id = s.task_id WHERE s.user_id = ? AND s.state = 'finished' AND s.is_first_session = 1 "
                         f"AND s.start_deviation_minutes IS NOT NULL AND {condition}", (uid,)).fetchone()
        result[label] = {"starts": row[0], "on_time": row[1] or 0,
                         "on_time_rate": round((row[1] or 0) / row[0], 3) if row[0] else None}
    return result


EXPORTS = {
    "tasks": ("SELECT task_id, title, subject, task_type, difficulty_level, estimated_duration_minutes, logged_minutes, "
              "original_planned_start, planned_start_time, planned_end_time, deadline, status, reschedule_count, "
              "completed_at FROM tasks WHERE user_id = ? ORDER BY task_id"),
    "sessions": ("SELECT s.session_id, t.title, t.subject, s.planned_start_snapshot, s.actual_start_time, "
                 "s.actual_end_time, s.start_deviation_minutes, s.actual_duration_minutes, s.duration_deviation_ratio, "
                 "s.productivity_rating, s.mental_effort, s.task_completed, s.self_reported_delay, s.monitored_seconds, "
                 "s.distracted_seconds, s.cue_count FROM task_sessions s JOIN tasks t ON t.task_id = s.task_id "
                 "WHERE s.user_id = ? AND s.state = 'finished' ORDER BY s.actual_start_time"),
    "alerts": ("SELECT alert_id, alert_category, task_type, occurrence_count, message, user_verdict, first_detected, "
               "last_updated FROM procrastination_alerts WHERE user_id = ? ORDER BY alert_id"),
    "cues": ("SELECT event_id, session_id, cue_type, started_at, duration_seconds, detail, user_label "
             "FROM distraction_events WHERE user_id = ? ORDER BY started_at"),
}


@bp.get("/export/<kind>.csv")
@login_required
def export(kind):
    if kind not in EXPORTS:
        return jsonify(error="Unknown export."), 404
    cursor = get_db().execute(EXPORTS[kind], (current_user()["user_id"],))
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([column[0] for column in cursor.description])
    for row in cursor.fetchall():                          # neutralise spreadsheet formulas in user text
        writer.writerow([f"'{value}" if isinstance(value, str) and value[:1] in "=+-@" else value for value in row])
    return Response(buffer.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=cognisched-{kind}.csv"})
