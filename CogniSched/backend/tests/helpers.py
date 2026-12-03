import tempfile
from pathlib import Path
import unittest

from cognisched import create_app


class ApiCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.app = create_app({"TESTING": True, "SECRET_KEY": "tests-only",
                               "DATABASE": str(Path(self.temp.name) / "test.sqlite3"),
                               "FRONTEND_DIST": str(Path(self.temp.name) / "no-dist")})
        self.client = self.app.test_client()
        self.token = self.client.get("/api/bootstrap").get_json()["csrfToken"]

    def tearDown(self):
        self.temp.cleanup()

    def call(self, method, path, json=None, client=None, token=None):
        client = client or self.client
        headers = {"X-CSRF-Token": token or self.token}
        return getattr(client, method)(path, json=json, headers=headers)

    def register(self, email="ana@example.com", client=None, **extra):
        client = client or self.client
        token = client.get("/api/bootstrap").get_json()["csrfToken"]
        response = client.post("/api/auth/register", json={"email": email, "password": "correct horse",
                                                            "display_name": "Ana", **extra},
                               headers={"X-CSRF-Token": token})
        self.assertEqual(response.status_code, 201, response.get_json())
        new_token = response.get_json()["csrfToken"]
        if client is self.client:
            self.token = new_token
        return response.get_json()["user"], new_token

    def set_profile(self, **values):
        response = self.call("patch", "/api/me", values)
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()["user"]

    def db(self):
        from cognisched.db import connect
        return connect(self.app.config["DATABASE"])
