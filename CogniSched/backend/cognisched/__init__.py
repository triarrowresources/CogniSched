"""CogniSched Flask application factory.

Run locally:  python app.py   (API on http://127.0.0.1:5011; the React dev server proxies /api to it)
Production:   build the frontend (npm run build) and Flask also serves frontend/dist on the same origin.
"""
from contextlib import closing
from datetime import timedelta
import mimetypes
import os
from pathlib import Path
import secrets
from urllib.parse import urlsplit

import click
from flask import Flask, jsonify, request, send_from_directory, session

from . import assistant, auth, coach, demo, insights, planner, sessions, tasks, telegram
from .db import connect, init_db
from .engines import procrastination
from .engines.scheduler import reschedule_overdue
from .timeutil import iso, now_utc

VERSION = "1.0.0"
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/octet-stream", ".task")
# 'unsafe-eval' is kept for the MediaPipe WebAssembly runtime: older Safari/iOS versions only accept
# WebAssembly under 'unsafe-eval'. Inline scripts stay blocked. Remove it once your target browsers pass.
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' https://cdn.jsdelivr.net; "
       "worker-src 'self' blob:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com; "
       "img-src 'self' data: blob:; style-src 'self'; font-src 'self'; media-src 'self' blob:; "
       "manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")


def load_env_file(path):
    """Read KEY=VALUE lines from a .env file (e.g. the free AI key) without overriding real environment variables."""
    path = Path(path)
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export "):].strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


def load_secret(instance):
    env = os.environ.get("COGNISCHED_SECRET_KEY")
    if env:
        return env
    path = Path(instance) / "secret_key"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_text(secrets.token_hex(32), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


def create_app(test_config=None):
    app = Flask(__name__, instance_path=str(Path(__file__).resolve().parent.parent / "instance"))
    app.config.update(
        VERSION=VERSION,
        DATABASE=os.environ.get("COGNISCHED_DATABASE", str(Path(app.instance_path) / "cognisched.sqlite3")),
        FRONTEND_DIST=str(Path(__file__).resolve().parents[2] / "frontend" / "dist"),
        MAX_CONTENT_LENGTH=64 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("COGNISCHED_SECURE_COOKIES") == "1",
        PERMANENT_SESSION_LIFETIME=timedelta(days=14),
    )
    if test_config:
        app.config.update(test_config)
    if not app.config.get("SECRET_KEY"):
        app.config["SECRET_KEY"] = load_secret(app.instance_path)
    if os.environ.get("COGNISCHED_BEHIND_PROXY") == "1":
        from werkzeug.middleware.proxy_fix import ProxyFix
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    init_db(app)
    for module in (auth, tasks, sessions, planner, insights, demo, coach, telegram, assistant):
        app.register_blueprint(module.bp)

    @app.before_request
    def protect_changes():
        if request.path.startswith("/api/") and request.method in {"POST", "PATCH", "PUT", "DELETE"}:
            origin = request.headers.get("Origin")
            allowed = {request.host, *filter(None, os.environ.get("COGNISCHED_ALLOWED_ORIGINS", "").replace(" ", "").split(","))}
            if origin and urlsplit(origin).netloc not in allowed:
                return jsonify(error="Use the CogniSched tab to make changes."), 403
            expected, received = session.get("csrf_token", ""), request.headers.get("X-CSRF-Token", "")
            if not expected or not secrets.compare_digest(expected, received):
                return jsonify(error="Your session expired. Refresh the page, then try again.", code="csrf"), 403

    @app.after_request
    def headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
        response.headers["Content-Security-Policy"] = CSP
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.path in ("/", "/index.html", "/sw.js"):
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.errorhandler(404)
    def not_found(_error):
        if request.path.startswith("/api/"):
            return jsonify(error="Not found."), 404
        return spa("index.html")

    @app.errorhandler(413)
    def too_large(_error):
        return jsonify(error="That request is too large."), 413

    def spa(path):
        dist = Path(app.config["FRONTEND_DIST"])
        if not (dist / "index.html").exists():
            return jsonify(name="CogniSched API", message="The API is running. Open the React app at "
                           "http://127.0.0.1:5173 (npm run dev), or run npm run build to serve it from here."), 200
        target = (dist / path).resolve()
        if path and target.is_file() and dist.resolve() in target.parents:
            return send_from_directory(dist, path)
        return send_from_directory(dist, "index.html")

    @app.get("/")
    @app.get("/<path:path>")
    def frontend(path=""):
        if path.startswith("api/"):
            return jsonify(error="Not found."), 404
        return spa(path)

    @app.cli.command("run-scheduler")
    def run_scheduler():
        """Reschedule overdue tasks for every user (schedule this with cron / Task Scheduler)."""
        with closing(connect(app.config["DATABASE"])) as db:
            for user in db.execute("SELECT * FROM users").fetchall():
                events = reschedule_overdue(db, dict(user), now_utc())
                procrastination.evaluate(db, user["user_id"], iso(now_utc()))
                db.commit()
                click.echo(f"{user['email']}: {len(events)} task(s) processed")

    @app.cli.command("worker")
    def worker_command():
        """Run the background worker (predictions, rescheduling, Telegram) in the foreground."""
        from .worker import Worker
        Worker(app).run()

    return app
