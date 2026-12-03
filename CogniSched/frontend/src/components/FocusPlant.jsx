// The focus plant grows while the camera sees you working and droops while you're distracted.
// Stage = on-screen minutes / 5 (max 6 = flowering). The garden shows one plant per on-time start this week.
const STEM = '#4f7a3a', LEAF = '#7fa35a', BLOOM = '#e7a84f', WILT = '#a0aab3';

export function Plant({ stage = 0, wilting = false, size = 120, bloomColor = BLOOM }) {
  const s = Math.max(0, Math.min(6, stage));
  const height = 18 + s * 11;
  const color = wilting ? WILT : STEM;
  const leaf = wilting ? WILT : LEAF;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`Focus plant, stage ${s} of 6${wilting ? ', drooping' : ''}`}>
      <ellipse cx="60" cy="112" rx="34" ry="5" fill="#d6e0e8" />
      <path d="M38 96h44l-5 18H43Z" fill="#b5835a" />
      <rect x="35" y="92" width="50" height="7" rx="3" fill="#c79566" />
      <g style={{ transformOrigin: '60px 92px', transform: wilting ? 'rotate(14deg)' : 'none', transition: 'transform .6s' }}>
        <path d={`M60 92 C ${wilting ? 66 : 58} ${92 - height / 2}, 62 ${92 - height * 0.75}, 60 ${92 - height}`} stroke={color} strokeWidth="4" fill="none" strokeLinecap="round" />
        {Array.from({ length: Math.min(s, 5) }, (_, i) => {
          const y = 86 - i * 10;
          const side = i % 2 ? 1 : -1;
          return <path key={i} d={`M60 ${y} q ${side * 16} -8 ${side * 22} ${wilting ? 6 : -4} q ${-side * 12} 8 ${-side * 22} ${wilting ? -6 : 4}`} fill={leaf} />;
        })}
        {s >= 6 && !wilting && (
          <g transform={`translate(60 ${92 - height})`}>
            {[0, 72, 144, 216, 288].map(a => <ellipse key={a} cx="0" cy="-7" rx="5" ry="8" fill={bloomColor} transform={`rotate(${a})`} />)}
            <circle r="4.5" fill="#f6dd8e" />
          </g>
        )}
        {s === 0 && <circle cx="60" cy="88" r="4" fill={leaf} />}
      </g>
    </svg>
  );
}

export function Garden({ plants }) {
  if (!plants.length) return <p className="text-xs leading-6 text-muted">Your garden is empty this week. Every on-time start plants something here.</p>;
  return (
    <div className="flex flex-wrap items-end gap-1" aria-label={`${plants.length} plants this week`}>
      {plants.map((p, i) => (
        <div key={`${p.date}-${i}`} title={`${p.subject} · ${p.date}`} className="text-center">
          <Plant stage={p.kind === 'bloom' ? 6 : 3} size={54} bloomColor={['#e7a84f', '#d97b8f', '#8fb3e0', '#c49be0'][i % 4]} />
        </div>
      ))}
    </div>
  );
}
