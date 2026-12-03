"""Algorithm checks for Chapter 3.5.2–3.5.4 with a fixed clock (Sprint 2–4 verification scenarios)."""
from datetime import datetime, timedelta, timezone
import unittest

from helpers import ApiCase

from cognisched.engines import procrastination
from cognisched.engines.cognitive_load import difficulty_band, recommend, update_profile
from cognisched.engines.scheduler import Prefs, candidate_starts, reschedule_overdue
from cognisched.timeutil import iso, local_at, parse_instant, zone

KL = zone("Asia/Kuala_Lumpur")
MONDAY = datetime(2030, 1, 7).date()                      # 7 January 2030 is a Monday
NOW = local_at(MONDAY, 7 * 60, KL).astimezone(timezone.utc)   # Monday 07:00 Kuala Lumpur


class EngineCase(ApiCase):
    def setUp(self):
        super().setUp()
        user, _ = self.register()
        self.uid = user["user_id"]
        self.conn = self.db()
        self.conn.execute("UPDATE users SET daily_budget_minutes = 480, break_minutes = 0 WHERE user_id = ?", (self.uid,))
        self.conn.commit()

    def tearDown(self):
        self.conn.close()
        super().tearDown()

    def user(self):
        return dict(self.conn.execute("SELECT * FROM users WHERE user_id = ?", (self.uid,)).fetchone())

    def add_task(self, title, deadline, start=None, minutes=60, status="PLANNED", subject="FYP", difficulty=3,
                 logged=0, completed_at=None):
        end = start + timedelta(minutes=minutes) if start else None
        cursor = self.conn.execute(
            "INSERT INTO tasks (user_id, title, subject, estimated_duration_minutes, difficulty_level, planned_start_time, "
            "planned_end_time, deadline, status, logged_minutes, completed_at, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (self.uid, title, subject, minutes, difficulty, iso(start), iso(end), iso(deadline), status, logged,
             completed_at, iso(NOW), iso(NOW)))
        self.conn.commit()
        return cursor.lastrowid


class SchedulerTests(EngineCase):
    def test_slots_respect_window_commitments_budget(self):
        self.conn.execute("INSERT INTO commitments (user_id, title, weekday, start_time, end_time, created_at) "
                          "VALUES (?, 'Lecture', 0, '09:00', '12:00', ?)", (self.uid, iso(NOW)))
        self.conn.commit()
        prefs = Prefs.from_user(self.user())
        slots = candidate_starts(self.conn, self.uid, prefs, NOW, NOW + timedelta(days=1), 60)
        local = [slot.astimezone(KL) for slot in slots]
        self.assertEqual(local[0].strftime("%a %H:%M"), "Mon 12:00")    # 09:00–12:00 is the lecture
        self.assertTrue(all(9 * 60 <= s.hour * 60 + s.minute and s.hour * 60 + s.minute + 60 <= 22 * 60 for s in local))
        self.add_task("Big block", NOW + timedelta(days=3), local_at(MONDAY, 13 * 60, KL), minutes=420)
        prefs = Prefs.from_user(self.user())
        monday = [s for s in candidate_starts(self.conn, self.uid, prefs, NOW, NOW + timedelta(days=2), 90)
                  if s.astimezone(KL).date() == MONDAY]
        self.assertEqual(monday, [])                                       # 420 + 90 > 480-minute budget

    def test_five_overdue_tasks_are_rescheduled_in_deadline_order(self):
        """Sprint 2 scenario: five tasks missed their windows; all move, earliest deadline first, no overlaps."""
        yesterday = MONDAY - timedelta(days=1)
        deadlines = [3, 1, 5, 2, 4]                                         # days from now
        ids = [self.add_task(f"Task due +{d}d", NOW + timedelta(days=d), local_at(yesterday, (10 + i) * 60, KL))
               for i, d in enumerate(deadlines)]
        events = reschedule_overdue(self.conn, self.user(), NOW)
        self.assertEqual([e["outcome"] for e in events], ["RESCHEDULED"] * 5)
        self.assertEqual([e["title"] for e in events], [f"Task due +{d}d" for d in sorted(deadlines)])
        rows = [dict(r) for r in self.conn.execute(
            "SELECT * FROM tasks WHERE task_id IN (%s) ORDER BY deadline" % ",".join("?" * 5), ids)]
        starts = [parse_instant(r["planned_start_time"]) for r in rows]
        self.assertEqual(starts, sorted(starts))                            # earlier deadline -> earlier slot
        self.assertTrue(all(s >= NOW for s in starts))
        for first, second in zip(rows, rows[1:]):
            self.assertLessEqual(first["planned_end_time"], second["planned_start_time"])
        self.assertTrue(all(r["status"] == "RESCHEDULED" and r["reschedule_count"] == 1 for r in rows))
        self.assertEqual(reschedule_overdue(self.conn, self.user(), NOW), [])   # idempotent

    def test_no_slot_marks_at_risk_with_alert(self):
        self.add_task("Too late", NOW + timedelta(minutes=30), local_at(MONDAY - timedelta(days=1), 600, KL))
        events = reschedule_overdue(self.conn, self.user(), NOW)
        self.assertEqual(events[0]["outcome"], "AT_RISK")
        alert = self.conn.execute("SELECT * FROM procrastination_alerts WHERE alert_category = 'AT_RISK'").fetchone()
        self.assertIsNotNone(alert)


class CognitiveLoadTests(EngineCase):
    def test_weighted_update_formula(self):
        self.assertEqual(update_profile(self.conn, self.uid, 600, 4), 4.0)
        self.assertAlmostEqual(update_profile(self.conn, self.uid, 600, 2), 3.6)      # 0.8*4 + 0.2*2
        self.assertAlmostEqual(update_profile(self.conn, self.uid, 600, 5), 3.88)     # 0.8*3.6 + 0.2*5

    def test_hard_tasks_take_strong_slots_and_easy_tasks_weak_slots(self):
        for slot, score in ((600, 4.8), (900, 2.1), (1200, 3.2)):         # 10:00 strong, 15:00 weak
            self.conn.execute("INSERT INTO productivity_profiles (user_id, time_slot_start, session_count, "
                              "weighted_avg_score) VALUES (?, ?, 5, ?)", (self.uid, slot, score))
        self.conn.commit()
        user, deadline = self.user(), NOW + timedelta(days=1)
        prefs = Prefs.from_user(user)
        hard = recommend(self.conn, user, prefs, 5, 60, deadline, NOW)
        easy = recommend(self.conn, user, prefs, 1, 60, deadline, NOW)
        self.assertEqual(hard["start"].astimezone(KL).strftime("%H:%M"), "10:00")
        self.assertEqual(easy["start"].astimezone(KL).strftime("%H:%M"), "15:00")
        self.assertIn("4.8/5", hard["explanation"])
        self.assertEqual(hard["basis"], "history")

    def test_tolerance_shifts_bands(self):
        self.assertEqual(difficulty_band(4, 3), "high")
        self.assertEqual(difficulty_band(4, 5), "medium")
        self.assertEqual(difficulty_band(3, 1), "high")
        self.assertEqual(difficulty_band(2, 3), "low")


class ProcrastinationTests(EngineCase):
    def add_session(self, task_id, deviation, minutes=60, first=1, monitored=0, distracted=0):
        start = NOW - timedelta(days=2) + timedelta(minutes=deviation)
        self.conn.execute(
            "INSERT INTO task_sessions (task_id, user_id, state, is_first_session, planned_start_snapshot, "
            "planned_duration_snapshot, actual_start_time, actual_end_time, actual_duration_minutes, "
            "start_deviation_minutes, monitored_seconds, distracted_seconds, created_at) "
            "VALUES (?, ?, 'finished', ?, ?, 60, ?, ?, ?, ?, ?, ?, ?)",
            (task_id, self.uid, first, iso(NOW - timedelta(days=2)), iso(start), iso(start + timedelta(minutes=minutes)),
             minutes, deviation, monitored, distracted, iso(NOW)))

    def test_rules_on_constructed_twenty_session_dataset(self):
        """Sprint 3 scenario: known patterns must be detected with zero false negatives."""
        past = NOW - timedelta(days=1)
        # FYP: 4 of 5 delayed (80%) -> chronic. Stats: exactly 2 of 4 delayed (50%) -> not chronic (> 0.5 needed).
        # Maths: 3 of 3 delayed but only 3 sessions -> not chronic (minimum 4). Others on time.
        plan = [("FYP", d) for d in (45, 60, 31, 90, 10)] + [("Stats", d) for d in (40, 50, 5, 0)] + \
               [("Maths", d) for d in (35, 35, 35)] + [("Reading", d) for d in (0, 5, 10, 15, 20, 25, 30, -5)]
        for i, (subject, deviation) in enumerate(plan):
            task = self.add_task(f"{subject} {i}", past, subject=subject, status="COMPLETED", logged=60)
            self.add_session(task, deviation)
        self.assertEqual(len(plan), 20)
        overrun = self.add_task("Underestimated", past, minutes=40, status="COMPLETED", logged=64, subject="Other")
        borderline = self.add_task("Exactly 1.5x", past, minutes=40, status="COMPLETED", logged=60, subject="Other")
        drift = self.add_task("Drifting", past, status="COMPLETED", logged=60, subject="Other")
        self.add_session(drift, 0, monitored=600, distracted=200)
        self.conn.commit()
        procrastination.evaluate(self.conn, self.uid, iso(NOW))
        self.conn.commit()
        alerts = [dict(r) for r in self.conn.execute("SELECT * FROM procrastination_alerts WHERE is_active = 1")]
        delayed = [a for a in alerts if a["alert_category"] == "DELAYED_START"]
        self.assertEqual(len(delayed), sum(1 for _, d in plan if d > 30))     # 4 + 2 + 3 = 9; 30 exactly is not late
        chronic = {a["task_type"] for a in alerts if a["alert_category"] == "CHRONIC_PATTERN"}
        self.assertEqual(chronic, {"FYP"})
        under = {a["task_id"] for a in alerts if a["alert_category"] == "UNDERESTIMATION"}
        self.assertEqual(under, {overrun})                                    # 1.6x flagged, 1.5x not
        self.assertNotIn(borderline, under)
        self.assertEqual(len([a for a in alerts if a["alert_category"] == "FOCUS_DRIFT"]), 1)
        procrastination.evaluate(self.conn, self.uid, iso(NOW))               # rerun: no duplicates
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM procrastination_alerts WHERE is_active = 1")
                         .fetchone()[0], len(alerts))


if __name__ == "__main__":
    unittest.main()
