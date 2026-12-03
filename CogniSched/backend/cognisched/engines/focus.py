"""Closing the loop between the webcam coach and the planner.

1. camera_score: an objective 1-5 productivity score from the session's on-screen share and fatigue cues.
   It is blended with the student's own rating (60% self, 40% camera) before the Chapter 3.5.4 update,
   so the productivity curve learns from behaviour, not only from self-report.
2. focus_span: how long the student usually stays on-screen before the first drift (median of
   camera-monitored sessions). Used to size focus blocks and to split big tasks.
3. fatigue_relief: when the camera sees fatigue (yawns / eyes closing), the next hard task is moved to the
   next strong slot after a rest, and a lighter task is pulled forward into the freed time.
4. split_task: break a big or repeatedly postponed task into blocks of the student's focus span.
"""
from datetime import timedelta
from math import ceil
from statistics import median

from ..timeutil import iso, parse_instant
from .cognitive_load import recommend
from .scheduler import Prefs, explain_no_slot

SELF_WEIGHT, CAMERA_WEIGHT = 0.6, 0.4
MIN_MONITORED_SECONDS = 300
MIN_SPLIT_BLOCK = 20          # shorter planned blocks add more switching than they save
CAMERA_CUES = ("no_face", "looking_away", "looking_down", "eyes_closed", "tab_hidden",
               "phone_detected", "gadget_detected", "extra_person", "talking", "zoning_out")
REST_HOURS = 3
HARD, LIGHT = 4, 2


def camera_score(monitored, distracted, yawns=0, eyes_closed=0):
    if monitored < MIN_MONITORED_SECONDS:
        return None
    on_screen = 1 - min(distracted, monitored) / monitored
    penalty = min(1.0, 0.25 * max(0, yawns - 1)) + (0.5 if eyes_closed else 0)
    return round(max(1.0, min(5.0, 1 + 4 * on_screen - penalty)), 2)


def blend(self_rating, camera):
    if self_rating is None and camera is None:
        return None
    if camera is None:
        return float(self_rating)
    if self_rating is None:
        return camera
    return round(SELF_WEIGHT * self_rating + CAMERA_WEIGHT * camera, 2)


def focus_span(db, user_id, fallback):
    """Median minutes until the first distraction cue (sessions with no cue count their full monitored time)."""
    spans = []
    for s in db.execute("SELECT session_id, actual_start_time, monitored_seconds FROM task_sessions WHERE user_id = ? "
                        "AND state = 'finished' AND monitored_seconds >= ? ORDER BY actual_start_time DESC LIMIT 20",
                        (user_id, MIN_MONITORED_SECONDS)).fetchall():
        marks = ",".join("?" for _ in CAMERA_CUES)
        first = db.execute(f"SELECT MIN(started_at) FROM distraction_events WHERE session_id = ? AND cue_type IN ({marks})",
                           (s["session_id"], *CAMERA_CUES)).fetchone()[0]
        seconds = s["monitored_seconds"]
        if first:
            seconds = min(seconds, max(60, (parse_instant(first) - parse_instant(s["actual_start_time"])).total_seconds()))
        spans.append(seconds / 60)
    if len(spans) < 3:
        return {"minutes": fallback, "block_minutes": max(MIN_SPLIT_BLOCK, fallback), "samples": len(spans), "learned": False,
                "text": f"Using your {fallback}-minute focus setting until 3 camera-monitored sessions are recorded."}
    minutes = int(min(90, max(10, 5 * round(median(spans) / 5))))
    return {"minutes": minutes, "block_minutes": max(MIN_SPLIT_BLOCK, minutes), "samples": len(spans), "learned": True,
            "text": f"You usually stay on-screen about {minutes} minutes before the first drift (median of {len(spans)} sessions)."}


def move_event(db, task, old_start, new_start, reason, stamp):
    db.execute("INSERT INTO reschedule_events (task_id, user_id, old_start, new_start, outcome, reason, created_at) "
               "VALUES (?, ?, ?, ?, 'RESCHEDULED', ?, ?)", (task["task_id"], task["user_id"], old_start, new_start, reason, stamp))


def fatigue_relief(db, user, now, apply=False, cause="fatigue cues"):
    """Propose (or apply) moving the next hard task to after a rest and pulling a lighter task forward."""
    prefs = Prefs.from_user(user)
    window = iso(now + timedelta(hours=6))
    hard = db.execute(
        "SELECT * FROM tasks WHERE user_id = ? AND status IN ('PLANNED', 'RESCHEDULED') AND difficulty_level >= ? "
        "AND planned_start_time BETWEEN ? AND ? ORDER BY planned_start_time LIMIT 1",
        (user["user_id"], HARD, iso(now), window)).fetchone()
    if hard is None:
        return {"changed": False, "message": "No demanding task is planned in the next 6 hours. Take a short break anyway."}
    hard = dict(hard)
    deadline = parse_instant(hard["deadline"])
    remaining = max(15, hard["estimated_duration_minutes"] - int(hard["logged_minutes"] or 0))
    pick = recommend(db, user, prefs, hard["difficulty_level"], remaining, deadline, now + timedelta(hours=REST_HOURS),
                     exclude_task_id=hard["task_id"])
    if pick is None:
        return {"changed": False, "message": f"“{hard['title']}” can't move later without missing its deadline. "
                                             "A 10-minute break, water and fresh air are the best option now."}
    old_start = parse_instant(hard["planned_start_time"])
    old_length = (parse_instant(hard["planned_end_time"]) - old_start).total_seconds() / 60
    light = db.execute(
        "SELECT * FROM tasks WHERE user_id = ? AND status IN ('PLANNED', 'RESCHEDULED') AND difficulty_level <= ? "
        "AND planned_start_time > ? AND estimated_duration_minutes <= ? ORDER BY planned_start_time LIMIT 1",
        (user["user_id"], LIGHT, hard["planned_start_time"], int(old_length))).fetchone()
    plan = {"changed": True, "hard": {"task_id": hard["task_id"], "title": hard["title"], "from": hard["planned_start_time"],
                                      "to": iso(pick["start"])}, "light": None}
    if light is not None:
        plan["light"] = {"task_id": light["task_id"], "title": light["title"], "from": light["planned_start_time"],
                         "to": hard["planned_start_time"]}
    plan["message"] = (f"Fatigue detected ({cause}). Move “{hard['title']}” to after a rest"
                       + (f" and do the lighter “{light['title']}” now instead?" if light else "?"))
    if apply:
        stamp = iso(now)
        reason = f"Fatigue relief: {cause} during a focus session, so this demanding task moved to a stronger slot after rest."
        db.execute("UPDATE tasks SET planned_start_time = ?, planned_end_time = ?, status = 'RESCHEDULED', schedule_note = ?, "
                   "reschedule_count = reschedule_count + 1, updated_at = ? WHERE task_id = ?",
                   (iso(pick["start"]), iso(pick["end"]), reason, stamp, hard["task_id"]))
        move_event(db, hard, hard["planned_start_time"], iso(pick["start"]), reason, stamp)
        if light is not None:
            light = dict(light)
            end = old_start + timedelta(minutes=light["estimated_duration_minutes"])
            note = "Pulled forward into the time freed by fatigue relief (lighter task while tired)."
            db.execute("UPDATE tasks SET planned_start_time = ?, planned_end_time = ?, schedule_note = ?, updated_at = ? "
                       "WHERE task_id = ?", (hard["planned_start_time"], iso(end), note, stamp, light["task_id"]))
            move_event(db, light, light["planned_start_time"], hard["planned_start_time"], note, stamp)
        db.commit()
    return plan


def split_task(db, user, task, block, now):
    """Split the remaining work into blocks of `block` minutes; part 1 keeps the task's history."""
    remaining = max(0, task["estimated_duration_minutes"] - int(task["logged_minutes"] or 0))
    parts = ceil(remaining / block) if remaining else 0
    if parts < 2:
        raise ValueError("This task already fits in one block.")
    if parts > 12:
        raise ValueError("That would create more than 12 parts. Choose a longer block.")
    prefs, stamp = Prefs.from_user(user), iso(now)
    deadline = parse_instant(task["deadline"])
    base = task["title"].split(" (part ")[0]
    sizes = [block] * (parts - 1) + [remaining - block * (parts - 1)]
    sizes = [size for size in sizes if size > 0]
    created = []
    for index, size in enumerate(sizes, start=1):
        title = f"{base} (part {index}/{len(sizes)})"
        values = (title, task["subject"], task["task_type"], max(5, size + (int(task["logged_minutes"] or 0) if index == 1 else 0)),
                  task["difficulty_level"], task["deadline"], task["notes"], task["if_cue"], task["then_action"])
        if index == 1:
            target = task["task_id"]
            db.execute("UPDATE tasks SET title = ?, subject = ?, task_type = ?, estimated_duration_minutes = ?, "
                       "difficulty_level = ?, deadline = ?, notes = ?, if_cue = ?, then_action = ?, updated_at = ? "
                       "WHERE task_id = ?", (*values, stamp, target))
        else:
            target = db.execute(
                "INSERT INTO tasks (user_id, title, subject, task_type, estimated_duration_minutes, difficulty_level, deadline, "
                "notes, if_cue, then_action, parent_task_id, is_sample, status, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PLANNED', ?, ?)",
                (user["user_id"], *values, task["task_id"], task["is_sample"], stamp, stamp)).lastrowid
        if task["status"] == "IN_PROGRESS" and index == 1:
            created.append(target)
            continue
        pick = recommend(db, user, prefs, task["difficulty_level"], size, deadline, now, exclude_task_id=target)
        if pick:
            db.execute("UPDATE tasks SET planned_start_time = ?, planned_end_time = ?, status = CASE WHEN status = 'IN_PROGRESS' "
                       "THEN status ELSE 'PLANNED' END, schedule_note = ?, original_planned_start = COALESCE(original_planned_start, ?) "
                       "WHERE task_id = ?", (iso(pick["start"]), iso(pick["end"]), pick["explanation"], iso(pick["start"]), target))
        else:
            db.execute("UPDATE tasks SET planned_start_time = NULL, planned_end_time = NULL, status = 'AT_RISK', schedule_note = ? "
                       "WHERE task_id = ?", (explain_no_slot(prefs, now, deadline, size), target))
        db.commit()                                         # so the next part sees this part as busy time
        created.append(target)
    db.commit()
    return created

