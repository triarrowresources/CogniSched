import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Buddies from '../components/Buddies.jsx';
import { Garden } from '../components/FocusPlant.jsx';
import Icon from '../components/Icon.jsx';
import { DAY, DAY_LABEL, StreakStrip } from '../components/Rewards.jsx';
import { ArrowIcon, Card, Loading, PageIntro, Stat } from '../components/ui.jsx';
import { useApp } from '../lib/appContext.js';

const RULES = { on_time_start: 'Started within 10 min of the plan', close_start: 'Started within 30 min', beat_prediction: 'Beat a high delay prediction',
  finished_before_deadline: 'Finished before the deadline', focus_10min: 'Every 10 focused minutes', honest_label: 'Labelled a camera cue',
  alert_review: 'Reviewed an alert', if_then_used: 'Used an if-then plan' };

export default function ProgressPage() {
  const { version, toast } = useApp();
  const [data, setData] = useState(null);
  useEffect(() => { api('/api/rewards').then(setData).catch(e => toast(e.message, 'error')); }, [version, toast]);
  if (!data) return <Loading label="Counting your progress…" />;
  const { level, streak } = data;
  return (
    <div className="stagger space-y-6">
      <PageIntro index="03 / Reflect" title="Your progress," accent="one start at a time." subtitle="Points come mostly from starting on time. Rest days never break your streak."
        actions={<a href="#/wrapped" className="btn-arrow flex items-center gap-2 rounded-md bg-white px-4 py-2.5 text-sm font-semibold text-navy-900 transition-colors hover:bg-sky-100"><Icon name="wrapped" className="size-4" />Study Wrapped<ArrowIcon className="size-4" /></a>} />
      {data.includes_sample && <p className="rounded-xl border border-[#f0dfba] bg-[#fbf1dd] p-3 text-xs text-[#8a611a]">These numbers include sample data. Remove it in Settings to see only your own progress.</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Level" value={`${level.level} · ${level.name}`} detail={level.next ? `${level.next - data.xp} XP to the next level` : 'Top level reached'} />
        <Stat label="Total XP" value={data.xp} detail="mostly from on-time starts" />
        <Stat label="Current streak" value={`🔥 ${streak.current}`} detail={`best ${streak.best} days`} />
        <Stat label="Streak shields" value={`🛡 ${streak.shields}`} detail="1 per 7-day run (max 2)" />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card eyebrow="Last 14 days" title="Streak">
          <StreakStrip days={streak.days} />
          <ul className="mt-3 flex flex-wrap gap-3 text-[11px] text-muted">{Object.entries(DAY_LABEL).map(([key, label]) => <li key={key} className="flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ring-1 ring-black/5 ${DAY[key]}`} />{label}</li>)}</ul>
          <p className="mt-3 text-xs leading-6 text-muted">A streak counts planned days with at least one start within 30 minutes. A shield protects one missed day, because one bad day shouldn't erase weeks of effort.</p>
        </Card>
        <Card eyebrow="This week" title="Focus garden">
          <Garden plants={data.garden} />
          <p className="mt-3 text-xs text-muted">🌸 started within 10 min · 🌿 within 30 min</p>
        </Card>
        <Card eyebrow="How you earned it" title="XP breakdown">
          <table className="w-full text-left text-xs"><tbody className="divide-y divide-line">
            {data.breakdown.map(item => <tr key={item.rule}><td className="py-2">{RULES[item.rule]}</td><td className="text-muted tabular">{item.count} × {item.each}</td><td className="text-right font-medium text-navy-700 tabular">{item.xp}</td></tr>)}
          </tbody></table>
        </Card>
        <Card eyebrow="Achievements" title="Badges">
          <ul className="grid grid-cols-2 gap-2">
            {data.badges.map(b => (
              <li key={b.id} className={`rounded-xl border p-3 ${b.earned ? 'border-sky-300 bg-sky-100' : 'border-line bg-white opacity-70'}`}>
                <p className="text-sm font-medium">{b.earned ? '🏅' : '○'} {b.name}</p>
                <p className="mt-0.5 text-[11px] leading-4 text-muted">{b.how}</p>
                {!b.earned && b.target > 1 && <p className="mt-1 text-[10px] text-muted tabular">{b.progress}/{b.target}</p>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Buddies />
    </div>
  );
}
