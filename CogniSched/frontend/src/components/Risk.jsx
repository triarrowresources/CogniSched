// Delay-risk display for the procrastination prediction.
const TONE = { low: ['bg-sky-100 text-sky-600 border-sky-200', '#2f7fae'], medium: ['bg-[#fbf1dd] text-[#9a6a1c] border-[#f0dfba]', '#c2902c'],
  high: ['bg-[#fbe9e4] text-[#a3382a] border-[#f3cfc6]', '#c2412d'] };

export function RiskBadge({ risk, className = '' }) {
  if (!risk) return null;
  const level = risk.level || risk.risk_level;
  const score = risk.score ?? risk.risk_score;
  return <span title={risk.summary} className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${TONE[level][0]} ${className}`}>Delay risk: {level} · {score}%</span>;
}

export function RiskMeter({ prediction }) {
  const level = prediction.risk_level, score = prediction.risk_score;
  return (
    <div>
      <div className="flex items-baseline justify-between"><span className="text-xs text-muted">Chance you'll start more than 30 minutes late</span><strong className="text-lg tabular" style={{ color: TONE[level][1] }}>{score}%</strong></div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full transition-all" style={{ width: `${score}%`, background: TONE[level][1] }} /></div>
      <ul className="mt-2 space-y-0.5 text-[11px] leading-5 text-[#5a7183]">
        {prediction.factors.slice(0, 3).map(f => <li key={f.factor}>• {f.text}</li>)}
      </ul>
    </div>
  );
}
