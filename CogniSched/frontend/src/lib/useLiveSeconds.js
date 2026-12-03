// Ticking timer for a focus session: server-confirmed active seconds + local time since the last update.
import { useEffect, useState } from 'react';

export function useLiveSeconds(session) {
  const [now, setNow] = useState(Date.now());
  const [anchor, setAnchor] = useState(Date.now());
  useEffect(() => { setAnchor(Date.now()); }, [session?.session_id, session?.state, session?.live_active_seconds]);
  useEffect(() => {
    if (session?.state !== 'active') return undefined;
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, [session?.state]);
  if (!session) return 0;
  return session.live_active_seconds + (session.state === 'active' ? Math.max(0, (now - anchor) / 1000) : 0);
}
