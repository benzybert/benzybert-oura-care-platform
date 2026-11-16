"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useWidth } from "@/components/doctor-dashboard/use-width";

/**
 * The health score over time (/member/score): one line, the score of the 28 days ending on each day. Time runs left to
 * right in both languages. Hover, touch or arrow keys show one day; the same numbers are in the table under the chart.
 * Every label arrives as plain text from the server (no functions as props).
 */

export type TrendPoint = {
  /** days since the first point, so a stretch without the ring stays a gap */
  t: number;
  /** the day, already formatted for the visitor ("2 Nov" / "2.11") */
  label: string;
  value: number;
};

const M = { left: 30, right: 38, top: 12, bottom: 24 };
const HEIGHT = 210;
const STEP = 15;
const TOP = 100;

/** Axis floor: 55 when the scores allow it (so the lines at 70 and 85 both show), lower in steps of 15 when they do not. */
function floorFor(min: number): number {
  let lo = 55;
  while (lo > 10 && min - 2 < lo) lo -= STEP;
  return lo;
}

export function ScoreTrendChart({
  points,
  ariaLabel,
  tipLabel,
  textDir,
}: {
  points: TrendPoint[];
  ariaLabel: string;
  tipLabel: string;
  /** the page's reading direction, for the words in the tooltip (the chart itself always runs left to right) */
  textDir: "ltr" | "rtl";
}) {
  const [active, setActive] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  const n = points.length;
  const last = points[n - 1] as TrendPoint;
  const span = Math.max(1, last.t);
  const plotW = Math.max(60, width - M.left - M.right);
  const plotH = HEIGHT - M.top - M.bottom;
  const lo = floorFor(Math.min(...points.map((p) => p.value)));
  const ticks: number[] = [];
  for (let v = lo; v <= TOP; v += STEP) ticks.push(v);
  // a single point sits at the right edge, where "now" is
  const xAt = (p: TrendPoint) => M.left + (n === 1 ? 1 : p.t / span) * plotW;
  const yAt = (v: number) => M.top + plotH - ((v - lo) / (TOP - lo)) * plotH;
  const baseY = M.top + plotH;

  // One path per run of consecutive days, each with its own wash under it.
  const runs: TrendPoint[][] = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (!prev || p.t - prev.t > 1) runs.push([p]);
    else (runs[runs.length - 1] as TrendPoint[]).push(p);
  });
  const lineOf = (run: TrendPoint[]) => run.map((p, i) => `${i ? "L" : "M"}${xAt(p).toFixed(1)},${yAt(p.value).toFixed(1)}`).join("");
  const areaOf = (run: TrendPoint[]) =>
    `${lineOf(run)}L${xAt(run[run.length - 1] as TrendPoint).toFixed(1)},${baseY}L${xAt(run[0] as TrendPoint).toFixed(1)},${baseY}Z`;

  // Date labels: first, last, and a middle one when there is room.
  const marks = n < 2 ? [n - 1] : plotW > 420 && n > 20 ? [0, Math.round((n - 1) / 2), n - 1] : [0, n - 1];

  const nearest = (e: PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = M.left + ((e.clientX - rect.left) / rect.width) * plotW;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(xAt(p) - x) < Math.abs(xAt(points[best] as TrendPoint) - x)) best = i;
    });
    return best;
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const step = (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 7 : 1);
      setActive((i) => Math.min(n - 1, Math.max(0, (i ?? n - 1) + step)));
    } else if (e.key === "Escape") setActive(null);
  };

  const a = active === null ? null : (points[active] ?? null);
  const tipX = a ? xAt(a) : 0;
  const flip = tipX > width / 2;

  return (
    <div className="hs-chart" ref={ref} tabIndex={0} role="group" aria-label={ariaLabel} onKeyDown={onKey} onBlur={() => setActive(null)} dir="ltr">
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
        {ticks.map((t) => (
          <g key={t}>
            <line className="hs-chart-grid" x1={M.left} x2={M.left + plotW} y1={yAt(t)} y2={yAt(t)} />
            <text className="hs-chart-tick" x={M.left - 6} y={yAt(t)} dy="0.32em" textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {marks.map((i) => {
          const p = points[i] as TrendPoint;
          return (
            <text key={i} className="hs-chart-tick" x={xAt(p)} y={baseY + 16} textAnchor={i === 0 && n > 1 ? "start" : i === n - 1 ? "end" : "middle"}>
              {p.label}
            </text>
          );
        })}
        {runs.map((run, k) => run.length > 1 && <path key={`a${k}`} className="hs-chart-area" d={areaOf(run)} />)}
        {runs.map((run, k) => run.length > 1 && <path key={`l${k}`} className="hs-chart-line" d={lineOf(run)} />)}
        {/* a run of one day has no line to carry it, so it gets a dot */}
        {runs.map((run, k) => run.length === 1 && run[0] !== last && <circle key={`d${k}`} className="hs-chart-pt" cx={xAt(run[0] as TrendPoint)} cy={yAt((run[0] as TrendPoint).value)} r={3} />)}
        <circle className="hs-chart-pt" cx={xAt(last)} cy={yAt(last.value)} r={4.5} />
        <text className="hs-chart-end" x={xAt(last) + 9} y={yAt(last.value)} dy="0.34em">
          {last.value}
        </text>
        {a && <line className="hs-chart-cross" x1={tipX} x2={tipX} y1={M.top} y2={baseY} />}
        {a && a !== last && <circle className="hs-chart-pt" cx={tipX} cy={yAt(a.value)} r={4} />}
        <rect
          className="hs-chart-hit"
          x={M.left}
          y={M.top}
          width={plotW}
          height={plotH}
          onPointerMove={(e) => setActive(nearest(e))}
          onPointerDown={(e) => setActive(nearest(e))}
          onPointerLeave={() => setActive(null)}
        />
      </svg>
      {a && (
        <div className="hs-chart-tip" dir={textDir} style={{ left: flip ? tipX - 12 : tipX + 12, transform: flip ? "translateX(-100%)" : "none" }} role="status">
          <strong>{a.value}</strong>
          <span>
            {tipLabel} {a.label}
          </span>
        </div>
      )}
    </div>
  );
}
