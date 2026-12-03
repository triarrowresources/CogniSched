// Compact progress card (Today page): level, XP, streak, shields and the last 7 planned days.
import Icon from './Icon.jsx';
import { ArrowIcon, Card, CountUp } from './ui.jsx';

export const DAY = { success: 'bg-sky-500', shielded: 'bg-[#8fb3e0]', missed: 'bg-[#e3b3a8]', pending: 'bg-sky-200', rest: 'bg-[#e9eef2]' };
export const DAY_LABEL = { success: 'on-time start', shielded: 'protected by a shield', missed: 'missed', pending: 'planned today', rest: 'rest day' };

export function StreakStrip({ days }) {
  return (
    <div className="flex gap-1" aria-label="Recent days">
      {days.map(d => <span key={d.date} title={`${d.date}: ${DAY_LABEL[d.state]}`} className={`h-6 flex-1 rounded ${DAY[d.state]}`} />)}
    </div>
  );
}

export default function RewardsCard({ data }) {
  if (!data) return null;
  const { level, streak } = data;
  return (
    <Card eyebrow="Your progress" title={`Level ${level.level} · ${level.name}`} action={<a href="#/progress" className="btn-arrow flex items-center gap-1 text-xs font-semibold text-sky-600">Details<ArrowIcon className="size-3.5" /></a>}>
      <div className="flex items-center justify-between text-xs text-muted"><span className="tabular"><CountUp value={data.xp} /> XP</span>{level.next && <span>{level.next - data.xp} XP to level {level.level + 1}</span>}</div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line"><div className="grow-x h-full rounded-full bg-linear-to-r from-sky-500 to-sky-400" style={{ width: `${Math.round(level.progress * 100)}%` }} /></div>
      <div className="mt-4 flex items-center gap-4 text-sm">
        <span className="flex items-center gap-1.5 text-lamp"><Icon name="flame" /><strong className="tabular">{streak.current}</strong><span className="text-xs text-muted">day streak</span></span>
        <span className="flex items-center gap-1.5 text-[#4f86a0]"><Icon name="shield" /><strong className="tabular">{streak.shields}</strong><span className="text-xs text-muted">shield{streak.shields === 1 ? '' : 's'}</span></span>
      </div>
      <div className="mt-3"><StreakStrip days={streak.days.slice(-7)} /></div>
      <p className="mt-2 text-[11px] leading-5 text-muted">Starting on time earns the most XP. Days with nothing planned never break your streak.</p>
    </Card>
  );
}
