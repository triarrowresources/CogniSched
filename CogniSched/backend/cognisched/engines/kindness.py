"""Supportive (self-forgiving) wording for every setback message: alerts, reschedules, nudges, Telegram.

Based on Wohl, Pychyl & Bennett (2010): students who forgave themselves for procrastinating on a first exam
procrastinated less before the next one. Every message (1) names what happened without blame,
(2) normalises it, and (3) offers one tiny next step. Students can switch to "just the facts" in Settings.
"""
import hashlib


def _pick(options, ref):
    """Vary the wording without randomness, so the same event always shows the same sentence."""
    index = int(hashlib.sha256(str(ref).encode()).hexdigest(), 16) % len(options)
    return options[index]


def alert_support(alert):
    category, ref = alert["alert_category"], alert.get("alert_id", alert.get("dedupe_key", ""))
    subject = alert.get("task_type") or "this subject"
    texts = {
        "DELAYED_START": [
            "Starting late is still starting. Tiny next step: open the file five minutes before the next block.",
            "It happens to almost every student. What matters is that you began — next time, set out your notes before the block starts.",
        ],
        "CHRONIC_PATTERN": [
            f"{subject} seems to be hard to begin at its usual time. That's useful information, not a flaw. Try one {subject} block at your best hour.",
            f"A pattern, not a personal failing. Try making the first {subject} step smaller, like reading one page.",
        ],
        "UNDERESTIMATION": [
            "Hard work often takes longer than planned. CogniSched will suggest a more realistic estimate next time.",
            "Taking longer means you stayed with it. Future estimates for tasks like this will be adjusted.",
        ],
        "REPEATED_RESCHEDULE": [
            "When a task keeps moving, it's usually too big or unclear, not you. Try “Split into blocks”.",
            "Be gentle with yourself. Splitting it into 20–30 minute parts often breaks the cycle.",
        ],
        "AT_RISK": [
            "This one needs a decision, not guilt: extend the deadline, split it, or ask for help early.",
            "Running out of time happens. Pick the smallest useful part and do just that today.",
        ],
        "FOCUS_DRIFT": [
            "Drifting is normal, especially when tired. Try a shorter block, or put your phone in another room.",
            "Attention comes and goes. A 5-minute break and a glass of water often help more than pushing harder.",
        ],
    }
    options = texts.get(category)
    return _pick(options, ref) if options else None


def missed_block(title, when_text, ref):
    return _pick([
        f"Missed “{title}”? That's okay — plans slip. It's now at {when_text}. Tiny next step: open your notes and write one line.",
        f"No problem — “{title}” has a new slot: {when_text}. You don't have to catch up all at once.",
    ], ref)


def at_risk(title, reason, ref):
    return _pick([
        f"“{title}” no longer fits before its deadline. {reason} Choose one small part to do today.",
        f"Heads-up: “{title}” is at risk. {reason} An early message to your lecturer is a sign of good planning.",
    ], ref)


def late_start_reflection(minutes, ref):
    if minutes is None or minutes <= 30:
        return None
    return _pick([
        f"You started {round(minutes)} minutes late — and you still started. Let it go; the next block is a fresh chance.",
        f"{round(minutes)} minutes late, but you showed up. That counts. Forgive the delay and keep the momentum.",
    ], ref)


REFLECTION_PROMPTS = [
    # Wessel, Bradley & Hood (2021): brief reflection prompts reduced students' behavioural delay.
    ("consequence", "How will you feel tonight if this doesn't get started?"),
    ("next_action", "What is the very next tiny action? (e.g. open the document)"),
    ("finish_line", "What is the one thing you need to do to finish this on time?"),
    ("role_model", "What would a successful student do in the next 5 minutes?"),
]


def reflection_prompt(ref):
    return _pick(REFLECTION_PROMPTS, ref)


def start_nudge(title, minutes, level, ref):
    if level == "high":
        return _pick([
            f"“{title}” starts in {minutes} min and looks hard to begin. Promise just 2 minutes — you can stop after that.",
            f"Big task ahead: “{title}” in {minutes} min. Start with the smallest step; motivation usually follows action.",
        ], ref)
    if level == "medium":
        return f"“{title}” starts in {minutes} min. Get your notes ready now so starting is easy."
    return f"“{title}” starts in {minutes} min. You've got this."


def late_nudge(title, ref):
    return _pick([
        f"“{title}” was planned 15 minutes ago. Still a good time to start — begin with one small step.",
        f"Not started “{title}” yet? No judgement. Open it now and work for just 2 minutes.",
    ], ref)
