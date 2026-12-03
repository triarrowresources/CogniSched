"""Time helpers. Instants are stored in UTC; scheduling happens in the user's own timezone."""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def now_utc():
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(moment):
    """Store every instant in one comparable format: 2026-11-30T02:00:00+00:00."""
    if moment is None:
        return None
    return moment.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def parse_instant(value):
    """Parse an ISO string that includes a timezone (the browser sends Date.toISOString())."""
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Send times as ISO-8601 text.")
    text = value.strip()
    if text[-1:] in ("Z", "z"):  # Python < 3.11 fromisoformat() rejects the "Z" suffix that toISOString() emits.
        text = text[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        raise ValueError("Use a valid date and time.") from None
    if moment.tzinfo is None:
        raise ValueError("Times must include a timezone, e.g. 2026-11-30T09:00:00+08:00.")
    return moment.astimezone(timezone.utc).replace(microsecond=0)


def zone(name):
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("Choose a valid timezone such as Asia/Kuala_Lumpur.") from None


def hhmm_to_minutes(value):
    if not isinstance(value, str) or len(value) != 5 or value[2] != ":":
        raise ValueError("Use HH:MM times, e.g. 09:00.")
    hours, minutes = value.split(":")
    if not (hours.isdigit() and minutes.isdigit()):
        raise ValueError("Use HH:MM times, e.g. 09:00.")
    hours, minutes = int(hours), int(minutes)
    if not (0 <= hours <= 23 and 0 <= minutes <= 59):
        raise ValueError("Use HH:MM times between 00:00 and 23:59.")
    return hours * 60 + minutes


def local_at(day, minutes, tz):
    """A timezone-aware datetime for minutes-after-midnight on a local calendar day."""
    base = datetime(day.year, day.month, day.day, tzinfo=tz)
    return base + timedelta(minutes=minutes)


def slot_of(moment, tz):
    """Chapter 3.5.4 step 1: round down to the 30-minute slot (0, 30, ... 1410)."""
    local = moment.astimezone(tz)
    minutes = local.hour * 60 + local.minute
    return minutes - minutes % 30


def slot_label(slot):
    return f"{slot // 60:02d}:{slot % 60:02d}"


def minutes_between(start, end):
    return (end - start).total_seconds() / 60
