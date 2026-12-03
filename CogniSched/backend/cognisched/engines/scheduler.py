"""Free-slot finder and the Chapter 3.5.2 EDF rescheduling engine.

A slot is valid only when it:
  * lies inside the student's study window (preferred_study_start .. preferred_study_end),
  * ends before the task deadline,
  * does not overlap a fixed commitment or another planned task (plus the break gap),
  * keeps the day's planned study minutes inside the daily budget.
"""
from dataclasses import dataclass
from datetime import date, timedelta

from ..timeutil import hhmm_to_minutes, iso, local_at, minutes_between, parse_instant, zone

STEP_MINUTES = 30          # candidate starts are aligned to 30-minute slots (matches the productivity profile)
HORIZON_DAYS = 14          # never search further than two weeks ahead
OPEN_STATES = ("PLANNED", "RESCHEDULED", "OVERDUE", "IN_PROGRESS")


@dataclass
class Prefs:
    tz: object
    study_start: int
    study_end: int
    daily_budget: int
    break_minutes: int

    @classmethod
    def from_user(cls, user):
        return cls(
            tz=zone(user["timezone"]),
            study_start=hhmm_to_minutes(user["preferred_study_start"]),
            study_end=hhmm_to_minutes(user["preferred_study_end"]),
            daily_budget=user["daily_budget_minutes"],
            break_minutes=user["break_minutes"],
        )

    def window_text(self):
        return f"{self.study_start // 60:02d}:{self.study_start % 60:02d}–{self.study_end // 60:02d}:{self.study_end % 60:02d}"


@dataclass
class Busy:
    start: object
    end: object
    kind: str            # "task" or "commitment"
    label: str


def study_windows(prefs, first_day, last_day):
    """Yield (local_day, window_start, window_end) for each local day. Windows may cross midnight."""
    day = first_day
    while day <= last_day:
        start = local_at(day, prefs.study_start, prefs.tz)
        end = local_at(day, prefs.study_end, prefs.tz)
        if end <= start:
            end += timedelta(days=1)
        yield day, start, end
        day += timedelta(days=1)


def busy_intervals(db, user_id, prefs, range_start, range_end, exclude_task_id=None):
    busy = []
    placeholders = ",".join("?" for _ in OPEN_STATES)
    for row in db.execute(
        f"SELECT task_id, title, planned_start_time, planned_end_time FROM tasks WHERE user_id = ? "
        f"AND status IN ({placeholders}) AND planned_start_time IS NOT NULL AND planned_end_time > ? "
        f"AND planned_start_time < ?",
        (user_id, *OPEN_STATES, iso(range_start), iso(range_end)),
    ):
        if exclude_task_id is not None and row["task_id"] == exclude_task_id:
            continue
        busy.append(Busy(parse_instant(row["planned_start_time"]), parse_instant(row["planned_end_time"]), "task", row["title"]))

    commitments = db.execute("SELECT * FROM commitments WHERE user_id = ?", (user_id,)).fetchall()
    day = range_start.astimezone(prefs.tz).date() - timedelta(days=1)
    last = range_end.astimezone(prefs.tz).date()
    while day <= last:
        for item in commitments:
            applies = (item["on_date"] == day.isoformat()) if item["on_date"] else (item["weekday"] == day.weekday())
            if applies:
                start = local_at(day, hhmm_to_minutes(item["start_time"]), prefs.tz)
                end = local_at(day, hhmm_to_minutes(item["end_time"]), prefs.tz)
                if end <= start:
                    end += timedelta(days=1)
                busy.append(Busy(start, end, "commitment", item["title"]))
        day += timedelta(days=1)
    return busy


def planned_minutes_by_day(busy, prefs):
    load = {}
    for block in busy:
        if block.kind == "task":
            key = block.start.astimezone(prefs.tz).date()
            load[key] = load.get(key, 0) + minutes_between(block.start, block.end)
    return load


def fits(start, end, busy, break_minutes):
    gap = timedelta(minutes=break_minutes)
    for block in busy:
        pad = gap if block.kind == "task" else timedelta(0)
        if start < block.end + pad and end + pad > block.start:
            return False
    return True


def round_up(moment, prefs):
    """Next local 30-minute boundary at or after moment."""
    local = moment.astimezone(prefs.tz).replace(second=0, microsecond=0)
    if moment.astimezone(prefs.tz) > local:
        local += timedelta(minutes=1)
    remainder = (local.hour * 60 + local.minute) % STEP_MINUTES
    if remainder:
        local += timedelta(minutes=STEP_MINUTES - remainder)
    return local


def candidate_starts(db, user_id, prefs, now, deadline, duration, exclude_task_id=None, limit=None):
    """All valid start times (earliest first) for a block of `duration` minutes before `deadline`."""
    horizon_end = min(deadline, now + timedelta(days=HORIZON_DAYS))
    if horizon_end <= now:
        return []
    busy = busy_intervals(db, user_id, prefs, now - timedelta(days=1), horizon_end + timedelta(days=1), exclude_task_id)
    load = planned_minutes_by_day(busy, prefs)
    earliest = round_up(now, prefs)
    length = timedelta(minutes=duration)
    found = []
    first_day = now.astimezone(prefs.tz).date() - timedelta(days=1)
    for day, window_start, window_end in study_windows(prefs, first_day, horizon_end.astimezone(prefs.tz).date()):
        if load.get(day, 0) + duration > prefs.daily_budget:
            continue
        cursor = max(window_start, earliest)
        offset = (cursor.hour * 60 + cursor.minute) % STEP_MINUTES
        if offset:
            cursor += timedelta(minutes=STEP_MINUTES - offset)
        while cursor + length <= window_end and cursor + length <= deadline:
            if fits(cursor, cursor + length, busy, prefs.break_minutes):
                found.append(cursor)
                if limit and len(found) >= limit:
                    return found
            cursor += timedelta(minutes=STEP_MINUTES)
    return found


def explain_no_slot(prefs, now, deadline, duration):
    if deadline <= now:
        return "The deadline has already passed. Extend the deadline or mark the task complete."
    if duration > prefs.daily_budget:
        return (f"This task needs {duration} minutes in one block, more than your daily budget of "
                f"{prefs.daily_budget} minutes. Split it into smaller tasks or raise the budget.")
    return (f"No free {duration}-minute block was found before the deadline inside your study hours "
            f"({prefs.window_text()}), daily budget and existing commitments.")


def remaining_minutes(task):
    return max(15, int(round(task["estimated_duration_minutes"] - (task["logged_minutes"] or 0))))


def reschedule_overdue(db, user, now):
    """Chapter 3.5.2: move every overdue, unfinished task to its earliest feasible slot (earliest deadline first)."""
    prefs = Prefs.from_user(user)
    active = {row["task_id"] for row in db.execute(
        "SELECT task_id FROM task_sessions WHERE user_id = ? AND state IN ('active', 'paused')", (user["user_id"],))}
    overdue = [dict(row) for row in db.execute(
        "SELECT * FROM tasks WHERE user_id = ? AND status IN ('PLANNED', 'RESCHEDULED', 'OVERDUE') "
        "AND planned_end_time IS NOT NULL AND planned_end_time < ? ORDER BY deadline, task_id",
        (user["user_id"], iso(now)),
    ) if row["task_id"] not in active]
    events = []
    stamp = iso(now)
    for task in overdue:                                   # already sorted: earliest deadline first
        db.execute("UPDATE tasks SET status = 'OVERDUE', updated_at = ? WHERE task_id = ?", (stamp, task["task_id"]))
        duration = remaining_minutes(task)
        deadline = parse_instant(task["deadline"])
        slots = candidate_starts(db, user["user_id"], prefs, now, deadline, duration, task["task_id"], limit=1)
        if slots:
            start = slots[0]
            end = start + timedelta(minutes=duration)
            reason = (f"Not finished in its planned window, so it moved to the earliest free {duration}-minute "
                      f"slot before the deadline (earliest-deadline-first).")
            db.execute(
                "UPDATE tasks SET planned_start_time = ?, planned_end_time = ?, status = 'RESCHEDULED', "
                "reschedule_count = reschedule_count + 1, schedule_note = ?, updated_at = ? WHERE task_id = ?",
                (iso(start), iso(end), reason, stamp, task["task_id"]),
            )
            outcome, new_start = "RESCHEDULED", iso(start)
        else:
            reason = explain_no_slot(prefs, now, deadline, duration)
            db.execute("UPDATE tasks SET status = 'AT_RISK', schedule_note = ?, updated_at = ? WHERE task_id = ?",
                       (reason, stamp, task["task_id"]))
            upsert_at_risk(db, user["user_id"], task, reason, stamp)
            outcome, new_start = "AT_RISK", None
        db.execute(
            "INSERT INTO reschedule_events (task_id, user_id, old_start, new_start, outcome, reason, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (task["task_id"], user["user_id"], task["planned_start_time"], new_start, outcome, reason, stamp),
        )
        events.append({"task_id": task["task_id"], "title": task["title"], "outcome": outcome,
                       "old_start": task["planned_start_time"], "new_start": new_start, "reason": reason})
    db.commit()
    return events


def upsert_at_risk(db, user_id, task, reason, stamp):
    db.execute(
        "INSERT INTO procrastination_alerts (user_id, task_id, task_type, alert_category, dedupe_key, "
        "occurrence_count, message, first_detected, last_updated) VALUES (?, ?, ?, 'AT_RISK', ?, 1, ?, ?, ?) "
        "ON CONFLICT (user_id, alert_category, dedupe_key) DO UPDATE SET message = excluded.message, "
        "occurrence_count = occurrence_count + 1, is_active = 1, acknowledged = 0, last_updated = excluded.last_updated",
        (user_id, task["task_id"], task["subject"], f"task:{task['task_id']}",
         f"“{task['title']}” is at risk: {reason}", stamp, stamp),
    )


def week_days(prefs, now, days=7):
    today = now.astimezone(prefs.tz).date()
    return [today + timedelta(days=offset) for offset in range(days)]


def day_bounds(day, prefs):
    start = local_at(day, 0, prefs.tz)
    return start, start + timedelta(days=1)


def is_valid_day(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None
