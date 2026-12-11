// Single-series time chart: last WINDOW_MS, newest at the right.
// Gaps (null values) break the line. Hover shows a crosshair and the value.
import { useEffect, useMemo, useRef, useState } from "react";

export interface Point { t: number; v: number | null }

interface Props {
  title: string;
  unit: string;
  points: Point[];
  windowMs: number;
  now: number;
  minMax?: number;        // the y axis always shows at least 0..minMax
  digits?: number;
  emptyText: string;
}

const H = 150;
const PAD = { top: 10, right: 12, bottom: 22, left: 40 };

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export function LineChart({ title, unit, points, windowMs, now, minMax = 0.1, digits = 2, emptyText }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0); // measured from the container
  const [hover, setHover] = useState<Point | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(160, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = points.filter((p) => p.v != null) as { t: number; v: number }[];
  const yMax = niceMax(Math.max(minMax, ...values.map((p) => p.v)));
  const plotW = Math.max(0, width - PAD.left - PAD.right); // 0 until the container is measured
  const plotH = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - (now - windowMs)) / windowMs) * plotW;
  const y = (v: number) => PAD.top + plotH - (v / yMax) * plotH;

  const path = useMemo(() => {
    let d = "";
    let pen = false;
    for (const p of points) {
      if (p.v == null) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
      pen = true;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, now, width, yMax]);

  const yTicks = [0, yMax / 2, yMax];
  const xTicks = [
    { t: now - windowMs, label: `−${windowMs / 60000} min` },
    { t: now - windowMs / 2, label: `−${windowMs / 120000} min` },
    { t: now, label: "now" },
  ];

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = now - windowMs + ((e.clientX - rect.left) / rect.width) * windowMs;
    let best: Point | null = null;
    for (const p of values) if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
    setHover(best && Math.abs(best.t - t) < windowMs / 20 ? best : null);
  }

  const latest = values[values.length - 1];

  return (
    <figure className="chart">
      <figcaption className="chart__head">
        <span className="chart__title">{title}</span>
        <span className="chart__now">{latest ? `${latest.v.toFixed(digits)} ${unit}` : "–"}</span>
      </figcaption>
      <div ref={wrapRef} className="chart__plot">
        {width > 0 && <svg width={width} height={H} role="img" aria-label={`${title}, last ${windowMs / 60000} minutes`}>
          {yTicks.map((v) => (
            <g key={v}>
              <line className="chart__grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
              <text className="chart__tick" x={PAD.left - 6} y={y(v)} dy="0.32em" textAnchor="end">
                {v.toFixed(v < 1 ? 2 : 1)}
              </text>
            </g>
          ))}
          {xTicks.map((tk, i) => (
            <text
              key={tk.label}
              className="chart__tick"
              x={x(tk.t)}
              y={H - 6}
              textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}
            >
              {tk.label}
            </text>
          ))}
          <path className="chart__line" d={path} />
          {hover?.v != null && (
            <g>
              <line className="chart__cross" x1={x(hover.t)} x2={x(hover.t)} y1={PAD.top} y2={PAD.top + plotH} />
              <circle className="chart__dot" cx={x(hover.t)} cy={y(hover.v)} r={4.5} />
            </g>
          )}
          <rect
            x={PAD.left}
            y={PAD.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>}
        {hover?.v != null && width > 0 && (
          <div
            className="chart__tip"
            style={{ left: Math.min(x(hover.t) + 10, width - 130), top: Math.max(0, y(hover.v) - 44) }}
          >
            <strong>{hover.v.toFixed(digits)} {unit}</strong>
            <span>{Math.round((now - hover.t) / 1000)} s ago</span>
          </div>
        )}
        {!values.length && <p className="chart__empty">{emptyText}</p>}
      </div>
    </figure>
  );
}
