"""Chapter 3.5.4 cognitive load prediction: per-slot productivity profile + slot recommendation.

Model update stage: after a session with a productivity rating, the 30-minute slot of its actual
start is updated with  new = 0.8 * existing + 0.2 * rating  (first rating initialises the slot).

Recommendation stage: free slots are ranked by that slot's weighted average score.
  * hard tasks  -> highest score   (strongest windows)
  * easy tasks  -> lowest score    (keeps strong windows free for harder work)
  * medium      -> first slot above the student's median score
'Hard' and 'easy' bands shift with the student's difficulty tolerance (FR1).
Slots with no history fall back to the student's stated peak period and are labelled as such.
"""
from datetime import timedelta
from statistics import median

from ..timeutil import parse_instant, slot_label, slot_of
from .scheduler import candidate_starts

DECAY = 0.8
RECENT_WEIGHT = 0.2
TIE_MARGIN = 0.25
PEAK_WINDOWS = {"morning": (360, 720), "afternoon": (720, 1020), "evening": (1020, 1260), "night": (1260, 1560)}
# Chronotype from the reduced Morningness-Eveningness Questionnaire (Adan & Almirall, 1991):
# (window where this type usually feels best, window where it usually feels worst)
CHRONOTYPE_WINDOWS = {"morning": ((360, 720), (1260, 1560)), "neither": ((540, 1020), (60, 360)),
                      "evening": ((1020, 1440), (300, 600))}


def update_profile(db, user_id, slot, rating):
    row = db.execute("SELECT weighted_avg_score, session_count FROM productivity_profiles "
                     "WHERE user_id = ? AND time_slot_start = ?", (user_id, slot)).fetchone()
    if row is None:
        db.execute("INSERT INTO productivity_profiles (user_id, time_slot_start, session_count, weighted_avg_score) "
                   "VALUES (?, ?, 1, ?)", (user_id, slot, float(rating)))
        return float(rating)
    score = DECAY * row["weighted_avg_score"] + RECENT_WEIGHT * rating
    db.execute("UPDATE productivity_profiles SET weighted_avg_score = ?, session_count = session_count + 1 "
               "WHERE user_id = ? AND time_slot_start = ?", (score, user_id, slot))
    return score


def rebuild_profile(db, user_id, tz):
    """Replay all rated sessions in time order (used after sample data is removed)."""
    db.execute("DELETE FROM productivity_profiles WHERE user_id = ?", (user_id,))
    for row in db.execute("SELECT actual_start_time, productivity_rating FROM task_sessions WHERE user_id = ? "
                          "AND state = 'finished' AND productivity_rating IS NOT NULL ORDER BY actual_start_time",
                          (user_id,)).fetchall():
        update_profile(db, user_id, slot_of(parse_instant(row["actual_start_time"]), tz), row["productivity_rating"])


def load_profile(db, user_id):
    return {row["time_slot_start"]: (row["weighted_avg_score"], row["session_count"]) for row in db.execute(
        "SELECT time_slot_start, weighted_avg_score, session_count FROM productivity_profiles WHERE user_id = ?",
        (user_id,))}


def in_peak(slot, peak_period):
    low, high = PEAK_WINDOWS[peak_period]
    return low <= slot < high or low <= slot + 1440 < high


def _within(slot, window):
    low, high = window
    return low <= slot < high or low <= slot + 1440 < high


def prior_score(slot, peak_period, chronotype=None):
    """Starting guess before any rated session: stated peak period, nudged by the chronotype quiz.
    Kept between 2.8 and 3.7 so real ratings quickly take over."""
    score = 3.5 if in_peak(slot, peak_period) else 3.0
    if chronotype in CHRONOTYPE_WINDOWS:
        best, worst = CHRONOTYPE_WINDOWS[chronotype]
        score += 0.2 if _within(slot, best) else -0.2 if _within(slot, worst) else 0
    return round(score, 2)


def slot_score(slot, profile, peak_period, chronotype=None):
    if slot in profile:
        score, count = profile[slot]
        return score, count, "history"
    return prior_score(slot, peak_period, chronotype), 0, "preference"


def difficulty_band(difficulty, tolerance):
    if tolerance <= 2:
        high, low = 3, 1
    elif tolerance >= 4:
        high, low = 5, 3
    else:
        high, low = 4, 2
    if difficulty >= high:
        return "high"
    if difficulty <= low:
        return "low"
    return "medium"


def curve(profile, peak_period, chronotype=None):
    return [{"slot": slot, "label": slot_label(slot), "score": round(slot_score(slot, profile, peak_period, chronotype)[0], 2),
             "sessions": profile.get(slot, (None, 0))[1], "basis": slot_score(slot, profile, peak_period, chronotype)[2]}
            for slot in range(0, 1440, 30)]


def duration_hint(db, user_id, difficulty, estimate):
    """Average actual/estimated ratio for completed tasks at this difficulty (needs 3+ tasks)."""
    ratios = [row["logged_minutes"] / row["estimated_duration_minutes"] for row in db.execute(
        "SELECT logged_minutes, estimated_duration_minutes FROM tasks WHERE user_id = ? AND difficulty_level = ? "
        "AND status IN ('COMPLETED', 'REVIEWED') AND logged_minutes > 0", (user_id, difficulty))]
    if len(ratios) < 3:
        return None
    ratio = sum(ratios) / len(ratios)
    suggested = int(min(600, max(5, round(estimate * ratio / 5) * 5)))
    return {"ratio": round(ratio, 2), "samples": len(ratios), "suggested_minutes": suggested,
            "text": f"Your difficulty-{difficulty} tasks took {ratio:.1f}× your estimate on average "
                    f"({len(ratios)} completed tasks). A realistic estimate is about {suggested} minutes."}


def recommend(db, user, prefs, difficulty, duration, deadline, now, exclude_task_id=None):
    candidates = candidate_starts(db, user["user_id"], prefs, now, deadline, duration, exclude_task_id)
    if not candidates:
        return None
    profile = load_profile(db, user["user_id"])
    peak = user["peak_period"]
    scored = [(start, *slot_score(slot_of(start, prefs.tz), profile, peak, user["chronotype"])) for start in candidates]
    band = difficulty_band(difficulty, user["difficulty_tolerance"])
    if band == "high":
        best = max(item[1] for item in scored)
        pick = next(item for item in scored if item[1] >= best - TIE_MARGIN)
        rule = "Hard tasks go to your strongest productivity window"
    elif band == "low":
        lowest = min(item[1] for item in scored)
        pick = next(item for item in scored if item[1] <= lowest + TIE_MARGIN)
        rule = "Light tasks use a lower-energy window so your strongest hours stay free"
    else:
        scores = [value[0] for value in profile.values()]
        middle = median(scores) if scores else None
        pick = next((item for item in scored if middle is None or item[1] > middle), scored[0])
        rule = "Medium tasks take the first slot above your usual productivity" if middle is not None \
            else "Medium tasks take the first free slot"
    start, score, count, basis = pick
    when = start.astimezone(prefs.tz).strftime("%a %d %b, %H:%M")
    evidence = (f"your average productivity at {slot_label(slot_of(start, prefs.tz))} is {score:.1f}/5 "
                f"across {count} rated session{'s' if count != 1 else ''}") if basis == "history" else \
        (f"there is no rated history for this time yet, so CogniSched used your {peak} peak period"
         + (" and chronotype quiz" if user["chronotype"] else ""))
    return {
        "start": start, "end": start + timedelta(minutes=duration), "score": round(score, 2), "basis": basis,
        "band": band, "explanation": f"{when}: {rule.lower()}; {evidence}.", "candidates": len(candidates),
    }
