"""API checks: accounts, ownership, tasks, focus sessions, cues, evaluation and export."""
from datetime import datetime, timedelta, timezone
from unittest import mock
import unittest

from helpers import ApiCase

from cognisched.timeutil import iso


def future(hours=48):
    return iso(datetime.now(timezone.utc) + timedelta(hours=hours))


class AccountTests(ApiCase):
    def test_register_login_logout_and_profile(self):
        user, _ = self.register()
        self.assertEqual(user["timezone"], "Asia/Kuala_Lumpur")
        self.assertEqual(self.client.get("/api/me").status_code, 200)
        self.token = self.call("post", "/api/auth/logout").get_json()["csrfToken"]
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        wrong = self.call("post", "/api/auth/login", {"email": "ana@example.com", "password": "nope-nope"})
        self.assertEqual(wrong.status_code, 401)
        self.assertNotIn("exist", wrong.get_json()["error"])           # generic message
        ok = self.call("post", "/api/auth/login", {"email": "ANA@example.com", "password": "correct horse"})
        self.assertEqual(ok.status_code, 200)
        self.token = ok.get_json()["csrfToken"]
        updated = self.set_profile(preferred_study_start="08:00", daily_budget_minutes=300, peak_period="evening",
                                   monitor_settings={"sound_style": "alarm", "grace_seconds": {"looking_away": 4}})
        self.assertEqual(updated["daily_budget_minutes"], 300)
        self.assertEqual(updated["monitor_settings"]["sound_style"], "alarm")
        self.assertEqual(updated["monitor_settings"]["grace_seconds"]["looking_away"], 4)
        self.assertEqual(updated["monitor_settings"]["grace_seconds"]["no_face"], 8)    # defaults kept
        self.assertTrue(updated["monitor_settings"]["auto_camera"])                       # camera on by default
        self.assertEqual(updated["monitor_settings"]["grace_seconds"]["phone_detected"], 2)
        self.assertTrue(updated["monitor_settings"]["nudges"]["eye_break"])
        self.assertEqual(updated["monitor_settings"]["grace_seconds"]["zoning_out"], 20)
        nudged = self.set_profile(monitor_settings={"nudges": {"blink": False}})
        self.assertFalse(nudged["monitor_settings"]["nudges"]["blink"])
        self.assertTrue(nudged["monitor_settings"]["nudges"]["stuck"])                    # others kept
        self.assertEqual(self.call("patch", "/api/me", {"monitor_settings": {"nudges": {"snooze": True}}}).status_code, 400)
        strict = self.set_profile(monitor_settings={"auto_camera": False, "detect": {"phone_detected": False}})
        self.assertFalse(strict["monitor_settings"]["auto_camera"])
        self.assertFalse(strict["monitor_settings"]["detect"]["phone_detected"])
        bad = self.call("patch", "/api/me", {"monitor_settings": {"grace_seconds": {"looking_away": 1}}})
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(self.call("patch", "/api/me", {"timezone": "Mars/Base"}).status_code, 400)

    def test_duplicate_email_and_password_rules(self):
        self.register()
        token = self.client.get("/api/bootstrap").get_json()["csrfToken"]
        dup = self.client.post("/api/auth/register", json={"email": "ana@example.com", "password": "another one",
                                                            "display_name": "A"}, headers={"X-CSRF-Token": token})
        self.assertEqual(dup.status_code, 409)
        short = self.client.post("/api/auth/register", json={"email": "b@example.com", "password": "short",
                                                              "display_name": "B"}, headers={"X-CSRF-Token": token})
        self.assertEqual(short.status_code, 400)

    def test_login_throttling(self):
        self.register(email="slow@example.com")
        for _ in range(5):
            self.call("post", "/api/auth/login", {"email": "slow@example.com", "password": "wrong-wrong"})
        blocked = self.call("post", "/api/auth/login", {"email": "slow@example.com", "password": "correct horse"})
        self.assertEqual(blocked.status_code, 429)

    def test_csrf_and_origin_checks(self):
        self.register()
        self.assertEqual(self.client.post("/api/tasks", json={}).status_code, 403)
        foreign = self.client.post("/api/tasks", json={}, headers={"X-CSRF-Token": self.token,
                                                                    "Origin": "https://evil.example"})
        self.assertEqual(foreign.status_code, 403)
        with mock.patch.dict("os.environ", {"COGNISCHED_ALLOWED_ORIGINS": "my-tunnel.example"}):
            tunnel = self.client.post("/api/tasks", json={}, headers={"X-CSRF-Token": self.token,
                                                                       "Origin": "https://my-tunnel.example"})
        self.assertEqual(tunnel.status_code, 400)                      # passes the origin check, fails validation


class TaskTests(ApiCase):
    def setUp(self):
        super().setUp()
        self.register()
        self.set_profile(preferred_study_start="00:00", preferred_study_end="23:30", daily_budget_minutes=960,
                         break_minutes=0)

    def task(self, **extra):
        data = {"title": "Write literature review", "subject": "FYP", "estimated_duration_minutes": 60,
                "difficulty_level": 4, "deadline": future(), "task_type": "project", **extra}
        return self.call("post", "/api/tasks", data)

    def test_create_is_auto_scheduled_before_deadline(self):
        response = self.task()
        self.assertEqual(response.status_code, 201, response.get_json())
        task = response.get_json()["task"]
        self.assertEqual(task["status"], "PLANNED")
        self.assertTrue(task["planned_start_time"] < task["deadline"])
        self.assertEqual(task["original_planned_start"], task["planned_start_time"])
        self.assertIn("productivity", task["schedule_note"])
        second = self.task(title="Second").get_json()["task"]
        self.assertTrue(second["planned_start_time"] >= task["planned_end_time"]
                        or second["planned_end_time"] <= task["planned_start_time"])   # no overlap

    def test_manual_start_validation_and_bad_input(self):
        manual = self.task(planned_start_time=future(3)).get_json()["task"]
        self.assertEqual(manual["schedule_note"], "Planned start chosen by you.")
        for bad in ({"difficulty_level": 6}, {"estimated_duration_minutes": 4}, {"deadline": future(-1)},
                    {"title": ""}, {"task_type": "party"}, {"planned_start_time": future(47.5)}):
            self.assertEqual(self.task(**bad).status_code, 400, bad)

    def test_impossible_task_is_at_risk_with_reason(self):
        task = self.task(deadline=future(0.4)).get_json()["task"]
        self.assertEqual(task["status"], "AT_RISK")
        self.assertIn("No free", task["schedule_note"])

    def test_status_changes_and_delete(self):
        task = self.task().get_json()["task"]
        path = f"/api/tasks/{task['task_id']}"
        self.assertEqual(self.call("patch", path, {"status": "AT_RISK"}).status_code, 400)
        self.assertEqual(self.call("patch", path, {"status": "COMPLETED"}).get_json()["task"]["status"], "COMPLETED")
        self.assertEqual(self.call("patch", path, {"status": "REVIEWED"}).get_json()["task"]["status"], "REVIEWED")
        self.assertEqual(self.call("patch", path, {"status": "PLANNED"}).get_json()["task"]["status"], "PLANNED")
        self.assertEqual(self.call("delete", path).status_code, 204)
        self.assertEqual(self.client.get("/api/tasks").get_json()["tasks"], [])

    def test_ownership_is_enforced_everywhere(self):
        task = self.task().get_json()["task"]
        session = self.call("post", "/api/sessions", {"task_id": task["task_id"]}).get_json()["session"]
        other = self.app.test_client()
        _, token = self.register(email="bo@example.com", client=other)
        self.assertEqual(other.get("/api/tasks").get_json()["tasks"], [])
        for method, path, body in (("patch", f"/api/tasks/{task['task_id']}", {"title": "mine"}),
                                   ("delete", f"/api/tasks/{task['task_id']}", None),
                                   ("post", "/api/sessions", {"task_id": task["task_id"]}),
                                   ("post", f"/api/sessions/{session['session_id']}/pause", None),
                                   ("post", f"/api/sessions/{session['session_id']}/cues",
                                    {"client_id": "x", "cue_type": "no_face"})):
            response = getattr(other, method)(path, json=body, headers={"X-CSRF-Token": token})
            self.assertEqual(response.status_code, 404, path)

    def test_commitments_block_slots(self):
        response = self.call("post", "/api/commitments", {"title": "Lecture", "weekday": 0, "start_time": "10:00",
                                                          "end_time": "12:00"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.call("post", "/api/commitments", {"title": "x", "start_time": "10:00",
                                                                "end_time": "12:00"}).status_code, 400)
        week = self.client.get("/api/planner/week").get_json()["days"]
        self.assertEqual(len(week), 7)
        self.assertTrue(any(block["kind"] == "commitment" for day in week for block in day["blocks"]))


class SessionTests(ApiCase):
    def setUp(self):
        super().setUp()
        self.register()
        self.set_profile(preferred_study_start="00:00", preferred_study_end="23:30", daily_budget_minutes=960)
        self.task = self.call("post", "/api/tasks", {
            "title": "Debug recursion", "subject": "Data Structures", "estimated_duration_minutes": 30,
            "difficulty_level": 5, "deadline": future(72)}).get_json()["task"]
        self.clock = datetime.now(timezone.utc).replace(microsecond=0)

    def at(self, minutes):
        return mock.patch("cognisched.sessions.now_utc", return_value=self.clock + timedelta(minutes=minutes))

    def test_pause_is_excluded_and_finish_runs_pipeline(self):
        with self.at(0):
            started = self.call("post", "/api/sessions", {"task_id": self.task["task_id"]})
        self.assertEqual(started.status_code, 201)
        sid = started.get_json()["session"]["session_id"]
        self.assertEqual(self.call("post", "/api/sessions", {"task_id": self.task["task_id"]}).status_code, 409)
        with self.at(20):
            self.call("post", f"/api/sessions/{sid}/pause")
        with self.at(50):
            self.call("post", f"/api/sessions/{sid}/resume")
        with self.at(60):
            cue = {"client_id": "c-1", "cue_type": "looking_down", "duration_seconds": 12.5,
                   "started_at": iso(self.clock + timedelta(minutes=55)), "detail": "Head down 22°"}
            self.assertEqual(self.call("post", f"/api/sessions/{sid}/cues", cue).status_code, 201)
            self.assertEqual(self.call("post", f"/api/sessions/{sid}/cues", {**cue, "duration_seconds": 15})
                             .status_code, 200)                              # same client_id: no duplicate
            done = self.call("post", f"/api/sessions/{sid}/finish", {
                "productivity_rating": 4, "mental_effort": 5, "task_completed": True, "self_reported_delay": False,
                "monitoring": {"monitored_seconds": 1800, "distracted_seconds": 60}})
        self.assertEqual(done.status_code, 200, done.get_json())
        result = done.get_json()["session"]
        self.assertEqual(result["actual_duration_minutes"], 30.0)           # 20 + 10, the 30-minute pause excluded
        self.assertEqual(result["cue_count"], 1)
        self.assertEqual(result["duration_deviation_ratio"], 1.0)
        self.assertIsNotNone(done.get_json()["profile_slot"])
        tasks = self.client.get("/api/tasks").get_json()["tasks"]
        self.assertEqual(tasks[0]["status"], "COMPLETED")
        cues = self.client.get(f"/api/sessions/{sid}/cues").get_json()["cues"]
        self.assertEqual(cues[0]["duration_seconds"], 15)
        label = self.call("patch", f"/api/cues/{cues[0]['event_id']}", {"user_label": "study_reference"})
        self.assertEqual(label.get_json()["cue"]["user_label"], "study_reference")
        with self.at(61):
            self.assertEqual(self.call("post", f"/api/sessions/{sid}/finish", {}).status_code, 409)
        curve = self.client.get("/api/planner/curve").get_json()["curve"]
        self.assertEqual(sum(1 for slot in curve if slot["basis"] == "history"), 1)

    def test_object_detection_cues_and_camera_off_are_stored(self):
        sid = self.call("post", "/api/sessions", {"task_id": self.task["task_id"]}).get_json()["session"]["session_id"]
        for i, kind in enumerate(("phone_detected", "gadget_detected", "extra_person", "camera_off", "talking", "zoning_out")):
            cue = {"client_id": f"o-{i}", "cue_type": kind, "duration_seconds": 5, "detail": "test"}
            self.assertEqual(self.call("post", f"/api/sessions/{sid}/cues", cue).status_code, 201, kind)
        kinds = {c["cue_type"] for c in self.client.get(f"/api/sessions/{sid}/cues").get_json()["cues"]}
        self.assertEqual(kinds, {"phone_detected", "gadget_detected", "extra_person", "camera_off", "talking", "zoning_out"})

    def test_discard_restores_task_and_validation(self):
        sid = self.call("post", "/api/sessions", {"task_id": self.task["task_id"]}).get_json()["session"]["session_id"]
        self.assertEqual(self.call("post", f"/api/sessions/{sid}/finish", {"productivity_rating": 9}).status_code, 400)
        self.assertEqual(self.call("post", f"/api/sessions/{sid}/cues", {"client_id": "a", "cue_type": "bored"})
                         .status_code, 400)
        self.assertEqual(self.call("post", f"/api/sessions/{sid}/discard").status_code, 200)
        self.assertEqual(self.client.get("/api/tasks").get_json()["tasks"][0]["status"], "PLANNED")
        self.assertIsNone(self.client.get("/api/sessions/active").get_json()["session"])


class InsightTests(ApiCase):
    def setUp(self):
        super().setUp()
        self.register()

    def test_sample_data_insights_evaluation_and_export(self):
        seeded = self.call("post", "/api/demo/seed")
        self.assertEqual(seeded.status_code, 201, seeded.get_json())
        self.assertEqual(self.call("post", "/api/demo/seed").status_code, 409)
        data = self.client.get("/api/insights").get_json()
        self.assertGreater(data["summary"]["tasks_total"], 20)
        self.assertTrue(any(a["alert_category"] == "CHRONIC_PATTERN" for a in data["alerts"]))
        self.assertTrue(any(slot["basis"] == "history" for slot in data["curve"]))
        alerts = self.client.get("/api/alerts").get_json()["alerts"]
        delayed = [a for a in alerts if a["alert_category"] == "DELAYED_START"]
        self.call("patch", f"/api/alerts/{delayed[0]['alert_id']}", {"user_verdict": "agree"})
        self.call("patch", f"/api/alerts/{delayed[1]['alert_id']}", {"user_verdict": "disagree"})
        metrics = self.client.get("/api/evaluation").get_json()
        self.assertEqual(metrics["procrastination"]["precision"], 0.5)
        self.assertGreaterEqual(metrics["rescheduling"]["rescheduled"] + metrics["rescheduling"]["at_risk"], 1)
        csv = self.client.get("/api/export/sessions.csv")
        self.assertEqual(csv.mimetype, "text/csv")
        self.assertIn("start_deviation_minutes", csv.get_data(as_text=True).splitlines()[0])
        self.assertEqual(self.call("delete", "/api/demo").status_code, 204)
        after = self.client.get("/api/insights").get_json()
        self.assertEqual(after["summary"]["tasks_total"], 0)
        self.assertFalse(after["alerts"])

    def test_csv_neutralises_formulas(self):
        self.set_profile(preferred_study_start="00:00", preferred_study_end="23:30", daily_budget_minutes=960)
        self.call("post", "/api/tasks", {"title": "=HYPERLINK(\"x\")", "subject": "FYP",
                                         "estimated_duration_minutes": 30, "difficulty_level": 2,
                                         "deadline": future()})
        self.assertIn("'=HYPERLINK", self.client.get("/api/export/tasks.csv").get_data(as_text=True))


class PageTests(ApiCase):
    def test_health_bootstrap_and_security_headers(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.get_json()["status"], "ok")
        self.assertIn("camera=(self)", health.headers["Permissions-Policy"])
        self.assertIn("wasm-unsafe-eval", health.headers["Content-Security-Policy"])
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/api/nothing").status_code, 404)
        self.assertEqual(self.client.get("/api/tasks").status_code, 401)


if __name__ == "__main__":
    unittest.main()
