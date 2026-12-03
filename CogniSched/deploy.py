#!/usr/bin/env python3
"""Publish CogniSched to PythonAnywhere in one command.

    python3 deploy.py              build the website, upload what changed, reload the live site
    python3 deploy.py --no-build   skip "npm run build" (only backend files changed)
    python3 deploy.py --all        upload every file again, even unchanged ones

The first run asks for your PythonAnywhere username and API token and saves them in deploy.env
(ignored by Git). Get the token on PythonAnywhere: Account > API Token > Create a new API token.

Only the backend code and the built website (frontend/dist) are uploaded. backend/instance
(everyone's accounts, the database and the secret key) and backend/.env are never touched.
Uses only the Python standard library.
"""
import argparse
import hashlib
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SETTINGS = ROOT / "deploy.env"
MANIFEST = ROOT / ".deploy-manifest.json"
REMOTE_FOLDER = "CogniSched"            # the folder you unzipped on PythonAnywhere
BACKEND_FILES = ["app.py", "schema.sql", "requirements.txt"]
GAP_SECONDS = 1.6                       # PythonAnywhere allows about 40 API requests a minute


def say(text):
    print(text, flush=True)


def load_settings():
    values = {}
    if SETTINGS.exists():
        for line in SETTINGS.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip()
    for key in ("PA_USERNAME", "PA_TOKEN", "PA_HOST"):
        if os.environ.get(key):
            values[key] = os.environ[key]
    if not values.get("PA_USERNAME") or not values.get("PA_TOKEN"):
        if not sys.stdin.isatty():
            sys.exit("deploy.env is missing. Run  python3 deploy.py  once yourself in a terminal to save your "
                     "PythonAnywhere username and API token.")
        say("First run: tell me where to publish. (Saved in deploy.env, which is never uploaded to GitHub.)")
        values["PA_USERNAME"] = input("PythonAnywhere username: ").strip()
        values["PA_TOKEN"] = input("API token (Account > API Token on PythonAnywhere): ").strip()
        values.setdefault("PA_HOST", "www.pythonanywhere.com")
        SETTINGS.write_text("# PythonAnywhere publishing settings. Keep this file private.\n"
                            + "".join(f"{k}={values[k]}\n" for k in ("PA_USERNAME", "PA_TOKEN", "PA_HOST")), encoding="utf-8")
        ignore_locally(["deploy.env", ".deploy-manifest.json"])
    values.setdefault("PA_HOST", "www.pythonanywhere.com")
    return values


def ignore_locally(names):
    gitignore = ROOT / ".gitignore"
    current = gitignore.read_text(encoding="utf-8") if gitignore.exists() else ""
    missing = [n for n in names if n not in current.split()]
    if missing:
        with gitignore.open("a", encoding="utf-8") as handle:
            handle.write(("\n" if current and not current.endswith("\n") else "") + "\n# Publishing settings\n" + "\n".join(missing) + "\n")


class Api:
    def __init__(self, settings):
        self.user, self.token, self.host = settings["PA_USERNAME"], settings["PA_TOKEN"], settings["PA_HOST"]
        self.base = f"https://{self.host}/api/v0/user/{self.user}/"
        self.last = 0.0

    def request(self, method, path, body=None, content_type=None):
        for attempt in range(4):
            wait = self.last + GAP_SECONDS - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            req = urllib.request.Request(self.base + path, data=body, method=method)
            req.add_header("Authorization", f"Token {self.token}")
            if content_type:
                req.add_header("Content-Type", content_type)
            try:
                with urllib.request.urlopen(req, timeout=180) as response:
                    return response.status, response.read()
            except urllib.error.HTTPError as error:
                if error.code == 429 and attempt < 3:
                    say("  PythonAnywhere asked us to slow down; waiting a minute...")
                    time.sleep(61)
                    continue
                if error.code in (401, 403):
                    sys.exit(f"PythonAnywhere refused the API token ({error.code}). Check PA_TOKEN in deploy.env, "
                             "or create a new token under Account > API Token.")
                return error.code, error.read()
            except urllib.error.URLError as error:
                if attempt < 3:
                    say(f"  Network problem ({error.reason}); trying again...")
                    time.sleep(5)
                    continue
                sys.exit(f"Could not reach {self.host}: {error.reason}")
        return 0, b""

    def upload(self, local, remote):
        boundary = uuid.uuid4().hex
        kind = mimetypes.guess_type(local.name)[0] or "application/octet-stream"
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"content\"; filename=\"{local.name}\"\r\n"
                f"Content-Type: {kind}\r\n\r\n").encode() + local.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        status, text = self.request("POST", f"files/path{remote}", body, f"multipart/form-data; boundary={boundary}")
        if status not in (200, 201):
            sys.exit(f"Upload of {remote} failed ({status}): {text[:300]!r}")

    def delete(self, remote):
        status, _ = self.request("DELETE", f"files/path{remote}")
        return status in (200, 204, 404)

    def reload(self):
        status, text = self.request("POST", f"webapps/{self.user}.pythonanywhere.com/reload/")
        if status != 200:
            sys.exit(f"Files uploaded, but the reload failed ({status}): {text[:300]!r}\n"
                     "Open the Web tab on PythonAnywhere and click Reload yourself.")


def collect(user):
    """Map each local file to its path on PythonAnywhere."""
    home = f"/home/{user}/{REMOTE_FOLDER}"
    files = {}
    backend = ROOT / "backend"
    for name in BACKEND_FILES:
        if (backend / name).is_file():
            files[backend / name] = f"{home}/backend/{name}"
    for path in sorted((backend / "cognisched").rglob("*.py")):
        if "__pycache__" not in path.parts:
            files[path] = f"{home}/backend/{path.relative_to(backend).as_posix()}"
    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").exists():
        sys.exit("frontend/dist is missing. Run without --no-build so the website is built first.")
    for path in sorted(dist.rglob("*")):
        if path.is_file() and path.name != ".DS_Store":
            files[path] = f"{home}/frontend/dist/{path.relative_to(dist).as_posix()}"
    return files


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description="Publish CogniSched to PythonAnywhere.")
    parser.add_argument("--no-build", action="store_true", help="skip npm run build")
    parser.add_argument("--all", action="store_true", help="upload every file, not just changed ones")
    args = parser.parse_args()

    settings = load_settings()
    api = Api(settings)
    site = f"https://{api.user}.pythonanywhere.com"

    if not args.no_build:
        say("1/4  Building the website (npm run build)...")
        npm = "npm.cmd" if os.name == "nt" else "npm"
        if subprocess.run([npm, "run", "build"], cwd=ROOT / "frontend").returncode != 0:
            sys.exit("The build failed, so nothing was uploaded. Fix the error above and try again.")
    else:
        say("1/4  Skipping the build.")

    files = collect(api.user)
    previous = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() and not args.all else {}
    if previous.get("site") not in (None, site):
        previous = {}
    old = previous.get("files", {})
    hashes = {remote: digest(local) for local, remote in files.items()}
    changed = [(local, remote) for local, remote in files.items() if old.get(remote) != hashes[remote]]
    stale = [remote for remote in old if remote not in hashes and "/instance/" not in remote
             and (remote.startswith(f"/home/{api.user}/{REMOTE_FOLDER}/frontend/dist/")
                  or remote.startswith(f"/home/{api.user}/{REMOTE_FOLDER}/backend/cognisched/"))]

    size = sum(local.stat().st_size for local, _ in changed) / 1e6
    say(f"2/4  Uploading {len(changed)} changed file(s), {size:.1f} MB (of {len(files)} in total)...")
    manifest = {"site": site, "files": {r: h for r, h in old.items() if r in hashes}}
    for number, (local, remote) in enumerate(changed, 1):
        say(f"  [{number}/{len(changed)}] {remote.split(REMOTE_FOLDER + '/', 1)[-1]}")
        api.upload(local, remote)
        manifest["files"][remote] = hashes[remote]
        MANIFEST.write_text(json.dumps(manifest, indent=1), encoding="utf-8")   # progress survives a stop
    for remote in stale:
        say(f"  removing old {remote.split(REMOTE_FOLDER + '/', 1)[-1]}")
        api.delete(remote)
    MANIFEST.write_text(json.dumps(manifest, indent=1), encoding="utf-8")

    if any(remote.endswith("/backend/requirements.txt") for _, remote in changed) and old:
        say("\n  NOTE: requirements.txt changed. On PythonAnywhere open a Bash console and run:\n"
            "    pip3.13 install --user -r CogniSched/backend/requirements.txt\n"
            "  (use the same pip version you used the first time), then run this script again.\n")

    say("3/4  Reloading the live site...")
    api.reload()

    say("4/4  Checking it answers...")
    time.sleep(3)
    try:
        with urllib.request.urlopen(f"{site}/api/health", timeout=60) as response:
            ok = response.status == 200
    except Exception:
        ok = False
    if ok:
        say(f"\nDone. {site} is running the new version.")
        say("If a phone still shows the old screens, close and reopen the app once.")
    else:
        say(f"\nUploaded and reloaded, but {site}/api/health did not answer yet. Open the site in a minute; "
            "if it shows an error, check the Error log on PythonAnywhere's Web tab.")


if __name__ == "__main__":
    main()
