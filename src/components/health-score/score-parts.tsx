import type { ReactNode } from "react";
import type { Band, Driver, HealthScore, Pillar, PillarKey } from "@/lib/health-score";
import type { Messages } from "@/lib/i18n/messages";

/** Server-rendered pieces of the health score tab (src/app/member/score/page.tsx). Styles: health-score.css (hs-*). */

type T = Messages["score"];

/** Keeps a number left to right inside Hebrew text. */
export function N({ children }: { children: ReactNode }) {
  return <bdi className="hs-num">{children}</bdi>;
}

/** The score as a ring with the number in the middle. The number carries the value; the arc only draws it. */
export function ScoreDial({ value, t }: { value: number; t: T }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const fill = Math.max(0, Math.min(100, value));
  return (
    <div className="hs-dial" role="img" aria-label={t.dialAria(value)}>
      <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
        <circle className="hs-dial-track" cx="60" cy="60" r={r} />
        {fill > 0 && <circle className="hs-dial-arc" cx="60" cy="60" r={r} strokeDasharray={`${(fill / 100) * c} ${c}`} transform="rotate(-90 60 60)" />}
      </svg>
      <div className="hs-dial-text" aria-hidden="true">
        <span className="hs-dial-value">{value}</span>
        <span className="hs-dial-of">{t.of100}</span>
      </div>
    </div>
  );
}

const BAND_ORDER: Band[] = ["strong", "steady", "low"];

/** How the window's days split: a thin bar and, beside it, the counts that carry the figures. */
export function DayBands({ bands, t }: { bands: HealthScore["dayBands"]; t: T }) {
  const total = bands.strong + bands.steady + bands.low;
  if (total === 0) return null;
  return (
    <div className="hs-bands">
      <div className="hs-bands-bar" role="img" aria-label={t.bands.aria(t.bands.strong(bands.strong), t.bands.steady(bands.steady), t.bands.low(bands.low))}>
        {BAND_ORDER.map((b) => bands[b] > 0 && <span key={b} className={`hs-band-${b}`} style={{ flexGrow: bands[b] }} />)}
      </div>
      <ul className="hs-bands-legend" aria-hidden="true">
        {BAND_ORDER.map((b) => (
          <li key={b}>
            <span className={`hs-sw hs-band-${b}`} />
            {t.bands[b](bands[b])}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A 0-100 value on a thin track, with notches where Oura's good (70) and top (85) ranges begin. */
function Meter({ value, label, low = false }: { value: number; label: string; low?: boolean }) {
  return (
    <div className={`hs-meter${low ? " is-low" : ""}`} role="img" aria-label={label}>
      <span className="hs-meter-fill" style={{ inlineSize: `${Math.max(0, Math.min(100, value))}%` }} />
      <span className="hs-meter-notch" style={{ insetInlineStart: "70%" }} />
      <span className="hs-meter-notch" style={{ insetInlineStart: "85%" }} />
    </div>
  );
}

/** The three pillars as one aligned list: name, value, bar, and how it moved against the four weeks before. */
export function PillarList({ pillars, hrefs, minDays, t }: { pillars: Pillar[]; hrefs: Record<PillarKey, string>; minDays: number; t: T }) {
  const p = t.pillars;
  return (
    <ul className="hs-pillars">
      {pillars.map((pillar) => (
        <li key={pillar.key} className={`hs-pillar${pillar.lowest ? " is-lowest" : ""}`}>
          <div className="hs-pillar-head">
            <strong>{p.names[pillar.key]}</strong>
            {pillar.lowest && <span className="hs-chip">{p.lowest}</span>}
            <span className="hs-pillar-value">{pillar.value === null ? "–" : <N>{pillar.value}</N>}</span>
          </div>
          {pillar.value === null ? (
            <p className="muted small">{p.learning(pillar.days, minDays)}</p>
          ) : (
            <>
              <Meter value={pillar.value} label={`${p.names[pillar.key]} ${pillar.value} ${t.of100}`} />
              <div className="hs-pillar-foot">
                <span className="muted small">{pillar.delta === null ? p.noBefore : p.vsBefore(pillar.delta)}</span>
                <a href={hrefs[pillar.key]}>{p.more[pillar.key]}</a>
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One pillar's Oura contributors over the window, lowest first. Those under 70 say so in words, not only in colour. */
export function DriverList({ pillar, drivers, labels, t }: { pillar: PillarKey; drivers: Driver[]; labels: Record<string, string>; t: T }) {
  const name = t.pillars.names[pillar];
  return (
    <section className="hs-drivers" aria-label={t.drivers.aria(name)}>
      <h3>{name}</h3>
      {drivers.length === 0 ? (
        <p className="muted small">{t.drivers.none}</p>
      ) : (
        <ul>
          {drivers.map((d) => (
            <li key={d.key} className={d.low ? "is-low" : undefined}>
              <span className="hs-driver-name">
                {labels[d.key] ?? d.key}
                {d.low && <span className="hs-driver-flag"> · {t.drivers.low}</span>}
              </span>
              <Meter value={d.value} label={`${labels[d.key] ?? d.key} ${d.value} ${t.of100}`} low={d.low} />
              <span className="hs-driver-value">
                <N>{d.value}</N>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
