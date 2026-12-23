import { useId, useState } from 'react';
import { eur, signedEur } from '../lib/format';

export function Sparkline({ values }: { values: number[] }) {
  const id = useId().replace(/:/g, '');
  if (!values || values.length < 2) return null;
  const W = 200;
  const H = 56;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = 3 + (i / (values.length - 1)) * (W - 6);
    const y = H - 5 - ((v - min) / span) * (H - 12);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H} Z`;
  return (
    <svg
      className="sparkline"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`sp-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--spark-fill-top)" />
          <stop offset="1" stopColor="var(--spark-fill-bottom)" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sp-${id})`} />
      <path d={line} fill="none" stroke="var(--spark-line)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function MonthlyChart({
  labels,
  income,
  expense,
}: {
  labels: string[];
  income: number[];
  expense: number[];
}) {
  const [active, setActive] = useState<number | null>(null);
  const count = Math.max(labels.length, income.length, expense.length);
  if (count === 0) return null;
  const rows = Array.from({ length: count }, (_, i) => ({
    label: labels[i] ?? String(i + 1),
    income: income[i] ?? 0,
    expense: expense[i] ?? 0,
  }));
  const max = Math.max(1, ...rows.map((r) => Math.max(r.income, r.expense)));
  const sumIn = rows.reduce((a, r) => a + r.income, 0);
  const sumOut = rows.reduce((a, r) => a + r.expense, 0);
  const current = active !== null ? rows[active] : null;

  return (
    <div className="mchart">
      <div className="mchart-head">
        <div className="mchart-legend" aria-hidden="true">
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--in" />
            Einnahmen
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-swatch--out" />
            Ausgaben
          </span>
        </div>
        <div className="mchart-readout" aria-live="polite">
          {current ? (
            <>
              <strong className="mchart-readout-month">{current.label}</strong>
              <span>
                Einnahmen <strong>{eur(current.income)}</strong>
              </span>
              <span>
                Ausgaben <strong>{eur(current.expense)}</strong>
              </span>
              <span>
                Saldo <strong>{signedEur(current.income - current.expense)}</strong>
              </span>
            </>
          ) : (
            <>
              <span>
                Einnahmen <strong>{eur(sumIn)}</strong>
              </span>
              <span>
                Ausgaben <strong>{eur(sumOut)}</strong>
              </span>
              <span className="hide-sm">Monat fokussieren für Details</span>
            </>
          )}
        </div>
      </div>
      <div className="mchart-plot" role="group" aria-label="Monatlicher Verlauf von Einnahmen und Ausgaben">
        {rows.map((row, i) => {
          const inPct = row.income > 0 ? Math.max(2, (row.income / max) * 100) : 0;
          const outPct = row.expense > 0 ? Math.max(2, (row.expense / max) * 100) : 0;
          return (
            <button
              key={`${row.label}-${i}`}
              type="button"
              className={`mchart-col${active === i ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive((prev) => (prev === i ? null : prev))}
              onFocus={() => setActive(i)}
              onBlur={() => setActive((prev) => (prev === i ? null : prev))}
              onClick={() => setActive((prev) => (prev === i ? null : i))}
              aria-label={`${row.label}: Einnahmen ${eur(row.income)}, Ausgaben ${eur(row.expense)}, Saldo ${signedEur(row.income - row.expense)}`}
            >
              <span className="mchart-bars" aria-hidden="true">
                <span className="mchart-bar mchart-bar--in" style={{ height: `${inPct}%` }} />
                <span className="mchart-bar mchart-bar--out" style={{ height: `${outPct}%` }} />
              </span>
              <span className="mchart-month" aria-hidden="true">
                {row.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CategoryBars({ items }: { items: Array<{ name: string; amount: number }> }) {
  if (!items || items.length === 0) return null;
  const max = Math.max(...items.map((i) => Math.abs(i.amount)), 1);
  return (
    <ul className="catbars">
      {items.map((item) => (
        <li key={item.name} className="catbar-row">
          <div className="catbar-top">
            <span className="catbar-name">{item.name}</span>
            <span className="catbar-amount">{eur(item.amount)}</span>
          </div>
          <div className="catbar-track" aria-hidden="true">
            <span className="catbar-fill" style={{ width: `${Math.max(2, (Math.abs(item.amount) / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
