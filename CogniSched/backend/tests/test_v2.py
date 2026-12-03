"""Version 2 features: prediction, camera-aware planning, focus span, splitting, rewards, Study Wrapped,
chronotype quiz, study buddies, Telegram worker, if-then plans, supportive wording and the database upgrade."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3
import tempfile
from unittest import mock
import unittest

from helpers import ApiCase

from cognisched import create_app
from cognisched.engines import prediction, rewards
from cognisched.engines.focus import blend, camera_score
from cognisched.timeutil import iso, local_at, zone

KL = zone("Asia/Kuala_Lumpur")


def at(module, moment):
    return mock.patch(f"cognisched.{module}.now_utc", return_value=moment)


class V2Case(ApiCase):
    def setUp(self):
        super().setUp()
        user, _ = self.register()
        self.uid = user["user_id"]
        self.set_profile(preferred_study_start="00:00", preferred_study_end="23:30", daily_budget_minutes=960, break_minutes=0)
        self.now = datetime.now(timezone.utc).replace(microsecond=0)

    def task(self, **extra):
        data = {"title": "Write chapter", "subject": "FYP", "estimated_duration_minutes": 60, "difficulty_level": 4,
                "deadline": iso(self.now + timedelta(days=3)), **extra}
        response = self.call("post", "/api/tasks", data)
        self.assertEqual(response.status_code, 201, response.get_json())
        return response.get_json()["task"]

    def sql(self, query, args=()):
        connection = self.db()
        try:
            result = connection.execute(query, args).fetchall()
            connection.commit()
            return result
        finally:
            connection.close()


class PredictionTests(V2Case):
    def test_score_is_transparent_and_responds_to_history_and_appraisal(self):
        user = {"peak_period": "morning", "chronotype": None}
        task = {"subject": "FYP", "difficulty_level": 5}
        start = local_at(datetime(2030, 1, 7).date(), 21 * 60, KL)
        fresh = prediction.score_task(task, start, [], {}, user, KL, 0)
        late_history = [("fyp", 60)] * 6 + [("fyp", 5)]
        risky = prediction.score_task(task, start, late_history, {}, user, KL, 2)
        self.assertGreater(risky["score"], fresh["score"])
        self.assertEqual(risky["level"], "high")
        self.assertIn("FYP: 6 of 7 past sessions started late", risky["summary"])
        keen = prediction.score_task(task, start, late_history, {}, user, KL, 2, appraisal=5)
        dread = prediction.score_task(task, start, late_history, {}, user, KL, 2, appraisal=1)
        self.assertLess(keen["score"], risky["score"])
        self.assertGreater(dread["score"], keen["score"])
        self.assertEqual(sum(f["weight"] for f in dread["factors"]), 1.0)

    def test_metrics(self):
        result = prediction.metrics([(80, 1), (70, 0), (30, 0), (20, 1)])
        self.assertEqual((result["accuracy"], result["precision"], result["recall"]), (0.5, 0.5, 0.5))
        self.assertEqual(prediction.metrics([])["n"], 0)

    def test_nudge_once_then_outcome_resolved_on_start(self):
        task = self.task(planned_start_time=iso(self.now + timedelta(minutes=10)), if_cue="it's 9pm", then_action="open the file")
        with at("planner", self.now):
            first = self.call("post", "/api/planner/run").get_json()
            second = self.call("post", "/api/planner/run").get_json()
        self.assertEqual(len(first["nudges"]), 1)
        self.assertEqual(second["nudges"], [])                                   # shown once
        nudge = first["nudges"][0]
        self.assertEqual(nudge["support"]["if_then"], {"if": "it's 9pm", "then": "open the file"})
        pid = nudge["prediction"]["prediction_id"]
        answered = self.call("post", f"/api/predictions/{pid}/respond", {"appraisal": 1, "intervention": "start_small"})
        self.assertEqual(answered.get_json()["prediction"]["appraisal"], 1)
        with at("sessions", self.now + timedelta(minutes=12)):
            started = self.call("post", "/api/sessions", {"task_id": task["task_id"]}).get_json()
        self.assertFalse(started["prediction_outcome"]["delayed"])
        row = self.sql("SELECT outcome_delayed, intervention FROM delay_predictions WHERE prediction_id = ?", (pid,))[0]
        self.assertEqual(tuple(row), (0, "start_small"))

    def test_missed_block_resolves_as_delayed_but_student_replan_does_not_count(self):
        missed = self.task(title="Missed", planned_start_time=iso(self.now + timedelta(minutes=5)))
        moved = self.task(title="Moved by student", planned_start_time=iso(self.now + timedelta(minutes=10)))
        with at("planner", self.now):
            self.call("post", "/api/planner/run")
        self.call("patch", f"/api/tasks/{moved['task_id']}", {"planned_start_time": iso(self.now + timedelta(hours=5))})
        later = self.now + timedelta(hours=2)
        with at("planner", later):
            self.call("post", "/api/planner/run")
        outcomes = dict(self.sql("SELECT t.title, p.outcome_delayed FROM delay_predictions p JOIN tasks t USING (task_id) "
                                 "WHERE p.resolved_at IS NOT NULL"))         # the original blocks, not the new slots
        self.assertEqual(outcomes["Missed"], 1)
        self.assertIsNone(outcomes["Moved by student"])

    def test_backtest_and_risk_preview_with_sample_data(self):
        self.call("post", "/api/demo/seed")
        metrics = self.client.get("/api/evaluation").get_json()
        backtest = metrics["prediction"]["backtest"]
        self.assertGreater(backtest["n"], 20)
        self.assertIsNotNone(backtest["accuracy"])
        self.assertIn("with_plan", metrics["if_then"])
        task = next(t for t in self.client.get("/api/tasks").get_json()["tasks"] if t["status"] == "PLANNED")
        risk = self.client.get(f"/api/tasks/{task['task_id']}/risk").get_json()["risk"]
        self.assertIn(risk["level"], ("low", "medium", "high"))


class FocusTests(V2Case):
    def test_camera_score_and_blend(self):
        self.assertIsNone(camera_score(100, 0))
        self.assertEqual(camera_score(600, 0), 5.0)
        self.assertEqual(camera_score(600, 300), 3.0)
        self.assertEqual(camera_score(600, 0, yawns=3, eyes_closed=1), 4.0)
        self.assertEqual(blend(4, 2.0), 3.2)
        self.assertEqual(blend(None, 3.5), 3.5)
        self.assertEqual(blend(4, None), 4.0)

    def test_finish_blends_camera_removes_away_time_and_marks_auto_pause(self):
        task = self.task(estimated_duration_minutes=30)
        start = self.now
        with at("sessions", start):
            sid = self.call("post", "/api/sessions", {"task_id": task["task_id"]}).get_json()["session"]["session_id"]
        with at("sessions", start + timedelta(minutes=40)):
            paused = self.call("post", f"/api/sessions/{sid}/pause", {"auto": True})
            self.assertEqual(paused.get_json()["session"]["auto_paused"], 1)
            self.assertEqual(self.call("post", f"/api/sessions/{sid}/finish", {"removed_minutes": 99}).status_code, 400)
            done = self.call("post", f"/api/sessions/{sid}/finish", {
                "productivity_rating": 4, "removed_minutes": 10, "task_completed": True,
                "monitoring": {"monitored_seconds": 1800, "distracted_seconds": 900}}).get_json()
        self.assertEqual(done["session"]["actual_duration_minutes"], 30.0)            # 40 - 10 removed
        self.assertEqual(done["camera_score"], 3.0)
        self.assertEqual(done["blended_rating"], 3.6)                                # 0.6*4 + 0.4*3
        profile = self.sql("SELECT weighted_avg_score FROM productivity_profiles")
        self.assertAlmostEqual(profile[0][0], 3.6)
        self.assertGreater(done["xp_gained"], 0)

    def test_focus_span_needs_three_sessions_then_uses_median_first_drift(self):
        self.assertFalse(self.client.get("/api/focus/span").get_json()["span"]["learned"])
        task = self.task()
        for index, drift in enumerate((20, 25, 40)):
            start = self.now - timedelta(days=index + 1)
            sid = self.sql("INSERT INTO task_sessions (task_id, user_id, state, planned_duration_snapshot, actual_start_time, "
                           "monitored_seconds, created_at) VALUES (?, ?, 'finished', 60, ?, 3000, ?) RETURNING session_id",
                           (task["task_id"], self.uid, iso(start), iso(start)))[0][0]
            self.sql("INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, created_at) "
                     "VALUES (?, ?, 'c', 'looking_down', ?, ?)", (sid, self.uid, iso(start + timedelta(minutes=drift)), iso(start)))
        span = self.client.get("/api/focus/span").get_json()["span"]
        self.assertEqual((span["learned"], span["minutes"], span["samples"]), (True, 25, 3))

    def test_split_into_scheduled_parts(self):
        task = self.task(estimated_duration_minutes=100, title="Literature review")
        result = self.call("post", f"/api/tasks/{task['task_id']}/split", {"block_minutes": 30}).get_json()
        parts = result["tasks"]
        self.assertEqual([p["estimated_duration_minutes"] for p in parts], [30, 30, 30, 10])
        self.assertEqual(parts[0]["task_id"], task["task_id"])
        self.assertTrue(all(p["title"].startswith("Literature review (part ") for p in parts))
        spans = sorted((p["planned_start_time"], p["planned_end_time"]) for p in parts)
        self.assertTrue(all(a[1] <= b[0] for a, b in zip(spans, spans[1:])))
        self.assertEqual(self.call("post", f"/api/tasks/{parts[3]['task_id']}/split", {"block_minutes": 30}).status_code, 400)

    def test_default_split_never_makes_tiny_blocks_or_too_many_parts(self):
        self.sql("UPDATE users SET focus_minutes = 10 WHERE user_id = ?", (self.uid,))       # a very short focus setting
        short = self.task(estimated_duration_minutes=100, title="Short")
        result = self.call("post", f"/api/tasks/{short['task_id']}/split", {}).get_json()
        self.assertEqual((result["block_minutes"], len(result["tasks"])), (20, 5))          # floored at 20 minutes
        long = self.task(estimated_duration_minutes=600, title="Long", deadline=iso(self.now + timedelta(days=6)))
        result = self.call("post", f"/api/tasks/{long['task_id']}/split", {}).get_json()
        self.assertEqual((result["block_minutes"], len(result["tasks"])), (50, 12))         # at most 12 parts

    def test_fatigue_relief_moves_hard_task_after_rest_and_pulls_light_task_forward(self):
        hard = self.task(title="Hard proof", difficulty_level=5, planned_start_time=iso(self.now + timedelta(hours=1)))
        light = self.task(title="Flashcards", difficulty_level=1, estimated_duration_minutes=30,
                          planned_start_time=iso(self.now + timedelta(hours=8)))
        preview = self.call("post", "/api/focus/fatigue", {"apply": False}).get_json()["plan"]
        self.assertTrue(preview["changed"])
        self.assertEqual(preview["light"]["task_id"], light["task_id"])
        unchanged = {t["task_id"]: t for t in self.client.get("/api/tasks").get_json()["tasks"]}
        self.assertEqual(unchanged[hard["task_id"]]["planned_start_time"], hard["planned_start_time"])
        self.call("post", "/api/focus/fatigue", {"apply": True, "cause": "3 yawns"})
        tasks = {t["task_id"]: t for t in self.client.get("/api/tasks").get_json()["tasks"]}
        self.assertGreaterEqual(tasks[hard["task_id"]]["planned_start_time"], iso(self.now + timedelta(hours=3)))
        self.assertEqual(tasks[light["task_id"]]["planned_start_time"], hard["planned_start_time"])
        self.assertIn("Fatigue relief", tasks[hard["task_id"]]["schedule_note"])


class MotivationTests(V2Case):
    def test_on_time_start_xp_is_reported_at_start_and_in_the_finish_total(self):
        task = self.task(estimated_duration_minutes=30, planned_start_time=iso(self.now + timedelta(minutes=5)))
        with at("sessions", self.now):                                     # 5 minutes early counts as on time
            started = self.call("post", "/api/sessions", {"task_id": task["task_id"]}).get_json()
        self.assertEqual(started["start_xp"], 20)
        with at("sessions", self.now + timedelta(minutes=25)):
            done = self.call("post", f"/api/sessions/{started['session']['session_id']}/finish",
                             {"productivity_rating": 4, "task_completed": True}).get_json()
        self.assertEqual(done["xp_gained"], 20 + 15 + 2)                  # on time + finished before deadline + 25 min

    def test_streak_with_shield_and_rest_days(self):
        today = datetime(2030, 1, 20).date()
        states = {today - timedelta(days=offset): "success" for offset in range(11, 0, -1)}
        states.pop(today - timedelta(days=6))            # a rest day (nothing planned) never breaks the streak
        states[today - timedelta(days=2)] = "missed"     # 8 successes before it -> a shield absorbs the miss
        with mock.patch.object(rewards, "day_states", return_value=states):
            result = rewards.streak(None, 1, KL, today)
        self.assertEqual((result["current"], result["best"], result["shields"]), (9, 9, 0))
        strip = {d["date"]: d["state"] for d in result["days"]}
        self.assertEqual(strip[(today - timedelta(days=2)).isoformat()], "shielded")
        self.assertEqual(strip[(today - timedelta(days=6)).isoformat()], "rest")
        states[today - timedelta(days=1)] = "missed"     # a second miss with no shield left resets it
        with mock.patch.object(rewards, "day_states", return_value=states):
            self.assertEqual(rewards.streak(None, 1, KL, today)["current"], 0)

    def test_rewards_xp_badges_and_wrapped(self):
        self.call("post", "/api/demo/seed")
        data = self.client.get("/api/rewards").get_json()
        self.assertGreater(data["xp"], 0)
        self.assertTrue(data["includes_sample"])
        self.assertEqual(len(data["badges"]), len(rewards.BADGES))
        self.assertEqual(len(data["streak"]["days"]), 14)
        wrapped = self.client.get("/api/wrapped?week=last").get_json()
        self.assertGreater(wrapped["this_week"]["sessions"], 0)
        self.assertTrue(wrapped["headline"])
        self.assertIn("previous_week", wrapped)
        self.assertEqual(rewards.level_for(260)["name"], "Seedling")

    def test_chronotype_quiz(self):
        questions = self.client.get("/api/chronotype").get_json()["questions"]
        self.assertEqual(len(questions), 5)
        self.assertEqual(self.call("post", "/api/chronotype", {"answers": [0, 0]}).status_code, 400)
        evening = self.call("post", "/api/chronotype", {"answers": [4, 0, 4, 3, 3]}).get_json()
        self.assertEqual((evening["score"], evening["chronotype"], evening["peak_period"]), (5, "evening", "evening"))
        lowest = self.call("post", "/api/chronotype", {"answers": [4, 0, 4, 4, 3]}).get_json()
        self.assertEqual((lowest["score"], lowest["peak_period"]), (4, "night"))
        neither = self.call("post", "/api/chronotype", {"answers": [2, 2, 2, 2, 2]}).get_json()
        self.assertEqual((neither["score"], neither["chronotype"]), (14, "neither"))
        morning = self.call("post", "/api/chronotype", {"answers": [0, 3, 0, 0, 0]}).get_json()
        self.assertEqual((morning["score"], morning["chronotype"]), (25, "morning"))
        self.assertEqual(morning["user"]["chronotype"], "morning")

    def test_buddies_status_and_cheers(self):
        code = self.client.get("/api/buddies").get_json()["code"]
        friend = self.app.test_client()
        _, token = self.register(email="bo@example.com", client=friend)
        self.assertEqual(friend.post("/api/buddies", json={"code": "WRONG1"}, headers={"X-CSRF-Token": token}).status_code, 404)
        added = friend.post("/api/buddies", json={"code": code.lower()}, headers={"X-CSRF-Token": token})
        self.assertEqual(added.status_code, 201)
        task = self.task()
        self.call("post", "/api/sessions", {"task_id": task["task_id"]})
        listing = friend.get("/api/buddies").get_json()["buddies"]
        self.assertEqual((listing[0]["display_name"], listing[0]["status"]), ("Ana", "focusing"))
        self.assertNotIn("title", listing[0])                                          # privacy: no task titles
        cheer = friend.post(f"/api/buddies/{self.uid}/cheer", json={"message": "Keep going! 💪"}, headers={"X-CSRF-Token": token})
        self.assertEqual(cheer.status_code, 201)
        again = friend.post(f"/api/buddies/{self.uid}/cheer", json={"message": "Keep going! 💪"}, headers={"X-CSRF-Token": token})
        self.assertEqual(again.status_code, 429)
        received = self.call("post", "/api/planner/run").get_json()["cheers"]
        self.assertEqual(received[0]["from"], "Ana")
        self.assertEqual(self.call("post", "/api/planner/run").get_json()["cheers"], [])


class SupportTests(V2Case):
    def test_if_then_validation_and_supportive_toggle(self):
        self.assertEqual(self.call("post", "/api/tasks", {
            "title": "x", "subject": "y", "estimated_duration_minutes": 30, "difficulty_level": 2,
            "deadline": iso(self.now + timedelta(days=1)), "then_action": "open notes"}).status_code, 400)
        self.call("post", "/api/demo/seed")
        alerts = self.client.get("/api/alerts").get_json()["alerts"]
        self.assertTrue(all(a["support"] for a in alerts if a["alert_category"] in ("DELAYED_START", "CHRONIC_PATTERN")))
        self.set_profile(app_settings={"supportive_tone": False})
        self.assertTrue(all(a["support"] is None for a in self.client.get("/api/alerts").get_json()["alerts"]))
        self.assertEqual(self.call("patch", "/api/me", {"app_settings": {"nope": True}}).status_code, 400)


class TelegramTests(V2Case):
    def test_link_commands_and_worker_reminders(self):
        from cognisched import telegram
        from cognisched.worker import Worker
        sent = []
        with mock.patch.dict("os.environ", {"TELEGRAM_BOT_TOKEN": "123:abc", "TELEGRAM_BOT_USERNAME": "CogniBot"}), \
                mock.patch.object(telegram, "send", side_effect=lambda chat, text: sent.append((chat, text)) or True):
            link = self.call("post", "/api/telegram/link").get_json()
            self.assertEqual(link["url"], f"https://t.me/CogniBot?start={link['code']}")
            updates = [{"update_id": 7, "message": {"chat": {"id": 555}, "text": f"/start {link['code']}"}}]
            task = self.task(title="Essay", planned_start_time=iso(self.now + timedelta(minutes=10)),
                             if_cue="I finish dinner", then_action="open the essay")
            with mock.patch.object(telegram, "call", return_value=updates):
                worker = Worker(self.app)
                worker.tick(self.now)
            self.assertEqual(sent[0][0], 555)
            self.assertIn("Connected", sent[0][1])
            self.assertTrue(self.client.get("/api/me").get_json()["user"]["telegram_connected"])
            reminder = [text for _, text in sent if "Essay" in text]
            self.assertEqual(len(reminder), 1)
            self.assertIn("if I finish dinner, then open the essay", reminder[0])
            self.assertIn(f"/#/focus?task={task['task_id']}", reminder[0])
            with mock.patch.object(telegram, "call", return_value=[]):
                worker.tick(self.now + timedelta(minutes=1))
            self.assertEqual(len([text for _, text in sent if "Essay" in text]), 1)       # never repeated
            connection = self.db()
            expired = telegram.handle_update(connection, {"message": {"chat": {"id": 9}, "text": "/start bogus"}}, self.now)
            connection.close()
            self.assertTrue(expired)
            self.assertIn("expired", sent[-1][1])


class MigrationTests(unittest.TestCase):
    def test_version_one_database_is_upgraded_without_losing_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "old.sqlite3")
            with sqlite3.connect(path) as old:
                old.executescript("""
                    CREATE TABLE users (user_id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE,
                        display_name TEXT NOT NULL, password_hash TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Kuala_Lumpur',
                        preferred_study_start TEXT NOT NULL DEFAULT '09:00', preferred_study_end TEXT NOT NULL DEFAULT '22:00',
                        difficulty_tolerance INTEGER NOT NULL DEFAULT 3, daily_budget_minutes INTEGER NOT NULL DEFAULT 240,
                        focus_minutes INTEGER NOT NULL DEFAULT 50, break_minutes INTEGER NOT NULL DEFAULT 10,
                        peak_period TEXT NOT NULL DEFAULT 'morning', monitor_settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
                    INSERT INTO users (email, display_name, password_hash, created_at) VALUES ('old@example.com', 'Old', 'x', '2026-01-01');
                    CREATE TABLE tasks (task_id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL,
                        subject TEXT NOT NULL, task_type TEXT NOT NULL DEFAULT 'assignment', estimated_duration_minutes INTEGER NOT NULL,
                        difficulty_level INTEGER NOT NULL, planned_start_time TEXT, planned_end_time TEXT, original_planned_start TEXT,
                        deadline TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PLANNED', logged_minutes REAL NOT NULL DEFAULT 0,
                        reschedule_count INTEGER NOT NULL DEFAULT 0, schedule_note TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
                        is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT);
                    INSERT INTO tasks (user_id, title, subject, estimated_duration_minutes, difficulty_level, deadline, created_at, updated_at)
                        VALUES (1, 'Kept', 'FYP', 30, 2, '2030-01-01T00:00:00+00:00', 'x', 'x');
                """)
            create_app({"DATABASE": path, "SECRET_KEY": "x", "FRONTEND_DIST": folder})
            create_app({"DATABASE": path, "SECRET_KEY": "x", "FRONTEND_DIST": folder})      # safe to run twice
            with sqlite3.connect(path) as upgraded:
                columns = {row[1] for row in upgraded.execute("PRAGMA table_info(tasks)")}
                self.assertTrue({"if_cue", "then_action", "parent_task_id"} <= columns)
                self.assertEqual(upgraded.execute("SELECT title FROM tasks").fetchall(), [("Kept",)])
                self.assertEqual(upgraded.execute("SELECT app_settings FROM users").fetchone()[0], "{}")

    def test_old_cue_table_is_rebuilt_for_object_cues_without_losing_rows(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "cues.sqlite3")
            create_app({"DATABASE": path, "SECRET_KEY": "x", "FRONTEND_DIST": folder})
            with sqlite3.connect(path) as db:                                    # put back the old CHECK constraint
                db.executescript("""
                    DROP TABLE distraction_events;
                    CREATE TABLE distraction_events (event_id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL,
                        user_id INTEGER NOT NULL, client_id TEXT NOT NULL, cue_type TEXT NOT NULL CHECK (cue_type IN
                        ('no_face', 'looking_away', 'looking_down', 'eyes_closed', 'tab_hidden', 'yawn', 'self_reported')),
                        started_at TEXT NOT NULL, duration_seconds REAL NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '',
                        user_label TEXT, created_at TEXT NOT NULL, UNIQUE (session_id, client_id));
                    CREATE INDEX cues_old_index ON distraction_events(session_id);
                    INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, created_at)
                        VALUES (1, 1, 'kept', 'looking_down', 'x', 'x');
                """)
            create_app({"DATABASE": path, "SECRET_KEY": "x", "FRONTEND_DIST": folder})
            create_app({"DATABASE": path, "SECRET_KEY": "x", "FRONTEND_DIST": folder})      # safe to run twice
            with sqlite3.connect(path) as db:
                self.assertEqual(db.execute("SELECT client_id, cue_type FROM distraction_events").fetchall(),
                                 [("kept", "looking_down")])
                db.execute("INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, created_at) "
                           "VALUES (1, 1, 'new', 'phone_detected', 'x', 'x')")              # new type now allowed
                tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
                self.assertNotIn("distraction_events_previous", tables)
                db.execute("INSERT INTO distraction_events (session_id, user_id, client_id, cue_type, started_at, created_at) "
                           "VALUES (1, 1, 'stare', 'zoning_out', 'x', 'x')")


if __name__ == "__main__":
    unittest.main()
