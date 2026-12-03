"""Start CogniSched:  python app.py   ->  API on http://127.0.0.1:5011

Also starts the background worker (predictions 15 min before each block, rescheduling every 5 minutes,
Telegram reminders when TELEGRAM_BOT_TOKEN is set). Set COGNISCHED_WORKER=0 to turn it off.
Set COGNISCHED_HOST=0.0.0.0 to reach the server from other devices on your network.
For deployment use a production server, e.g.  gunicorn "app:app"  plus  flask --app app worker  as a second process.
"""
import logging
import os
from pathlib import Path

from cognisched import create_app, load_env_file

load_env_file(Path(__file__).resolve().parent / ".env")       # optional: GROQ_API_KEY=... for the study assistant
app = create_app()

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s: %(message)s")
    if os.environ.get("COGNISCHED_WORKER", "1") != "0":
        from cognisched.worker import Worker
        Worker(app).start()
    app.run(host=os.environ.get("COGNISCHED_HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 5011)), debug=False)
