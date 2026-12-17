import React, { useEffect, useState } from 'react';
import { PID } from './api';

/*
 * The site at a glance, laid out left to right by path depth: an arrow wherever one page
 * leads to another, and one dotted line per pair of pages that share value-store keys
 * (not one per key, which turned a five-page site into a hairball).
 *
 * Site chrome is a link from EVERY page to every target, so including it by default
 * turns any navbar into a full mesh that says nothing. It is off until asked for.
 */

interface Node {
  path: string; title: string; embeds: number; blocks: number;
  writes: string[]; reads: string[];
}
interface Edge { from: string; to: string; kind: 'nav' | 'var'; via: string; source?: string }
interface Graph { nodes: Node[]; edges: Edge[]; danglingLinks: Array<{ from: string; to: string; via: string }> }
interface Pt { x: number; y: number }
interface Link { from: string; to: string; kind: 'nav' | 'var'; vias: string[] }

const BOX_W = 210;
const BOX_H = 66;
const GAP_X = 120;
const GAP_Y = 28;
const PAD = 28;
const BULGE_BASE = 36;
const BULGE_PER_PX = 0.35;
const PORT_OFFSET = 9;
const LABEL_H = 18;
const LABEL_CHAR_W = 6.4;

/** One column right of the nearest page above it, so a missing /lb adds no empty column. */
function depthOf(path: string, paths: Set<string>): number {
  if (path === '/') return 0;
  const parts = path.split('/').filter(Boolean);
  for (let i = parts.length - 1; i > 0; i--) {
    const parent = '/' + parts.slice(0, i).join('/');
    if (paths.has(parent)) return depthOf(parent, paths) + 1;
  }
  return paths.has('/') ? 1 : 0;
}

function layout(nodes: Node[]) {
  const paths = new Set(nodes.map((n) => n.path));
  const cols = new Map<number, Node[]>();
  for (const n of [...nodes].sort((a, b) => a.path.localeCompare(b.path))) {
    const d = depthOf(n.path, paths);
    (cols.get(d) ?? cols.set(d, []).get(d)!).push(n);
  }
  const depths = [...cols.keys()].sort((a, b) => a - b);
  const tallest = Math.max(...[...cols.values()].map((c) => c.length), 1);
  const fullH = tallest * BOX_H + (tallest - 1) * GAP_Y;
  const at = new Map<string, Pt>();
  depths.forEach((d, ci) => {
    const col = cols.get(d)!;
    const colH = col.length * BOX_H + (col.length - 1) * GAP_Y;
    col.forEach((n, i) => {
      at.set(n.path, { x: ci * (BOX_W + GAP_X), y: (fullH - colH) / 2 + i * (BOX_H + GAP_Y) });
    });
  });
  return { at, width: depths.length * BOX_W + (depths.length - 1) * GAP_X, height: fullH };
}

/** A horizontal S-curve between box sides, and the point halfway along it for a label. */
function route(a: Pt, b: Pt) {
  const ay = a.y + BOX_H / 2, by = b.y + BOX_H / 2;
  let p0: Pt, p1: Pt, p2: Pt, p3: Pt;
  if (Math.abs(a.x - b.x) < 1) {
    // Out above the middle, in below it, so arrows into one box do not share a point.
    const bulge = BULGE_BASE + Math.abs(by - ay) * BULGE_PER_PX;
    p0 = { x: a.x + BOX_W, y: ay - PORT_OFFSET }; p3 = { x: b.x + BOX_W, y: by + PORT_OFFSET };
    p1 = { x: p0.x + bulge, y: p0.y }; p2 = { x: p3.x + bulge, y: p3.y };
  } else {
    const forward = b.x > a.x;
    p0 = { x: forward ? a.x + BOX_W : a.x, y: ay };
    p3 = { x: forward ? b.x : b.x + BOX_W, y: by };
    const dx = (p3.x - p0.x) / 2;
    p1 = { x: p0.x + dx, y: ay }; p2 = { x: p3.x - dx, y: by };
  }
  const mid = {
    x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8,
    y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8,
  };
  return { d: `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${p3.x} ${p3.y}`, mid };
}

/** Collapses parallel edges: one per direction for links, one per pair for shared keys. */
function merge(edges: Edge[]): Link[] {
  const out = new Map<string, Link>();
  for (const e of edges) {
    const key = e.kind === 'var' ? `var|${[e.from, e.to].sort().join('|')}` : `nav|${e.from}|${e.to}`;
    const link = out.get(key) ?? out.set(key, { from: e.from, to: e.to, kind: e.kind, vias: [] }).get(key)!;
    if (!link.vias.includes(e.via)) link.vias.push(e.via);
  }
  return [...out.values()];
}

function labelFor(link: Link) {
  if (link.kind === 'nav') return link.vias.length > 1 ? `${link.vias.length} links` : link.vias[0];
  return link.vias.length > 1 ? `${link.vias[0]} +${link.vias.length - 1}` : link.vias[0];
}

export function MapPanel(props: { onClose: () => void; onOpenPage: (path: string) => void }) {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [err, setErr] = useState('');
  const [showChrome, setShowChrome] = useState(false);
  const [showVars, setShowVars] = useState(true);
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/projects/${PID}/graph`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('could not load the map'))))
      .then(setGraph)
      .catch((e) => setErr((e as Error).message));
  }, []);

  if (err) return <section className="pane map-pane"><p className="dlg-err">{err}</p></section>;
  if (!graph) return <section className="pane map-pane"><p className="dlg-note">reading the site…</p></section>;

  const { at, width, height } = layout(graph.nodes);
  const links = merge(graph.edges.filter((e) =>
    (showChrome || e.source !== 'chrome') && (showVars || e.kind !== 'var')));
  const navCount = graph.edges.filter((e) => e.kind === 'nav' && e.source !== 'chrome').length;
  const varKeys = new Set(graph.edges.filter((e) => e.kind === 'var').map((e) => e.via)).size;
  const chromeCount = graph.edges.filter((e) => e.source === 'chrome').length;
  const touches = (l: Link) => focus === null || l.from === focus || l.to === focus;
  const ordered = [...links].sort((a, b) => Number(touches(a)) - Number(touches(b)));

  return (
    <section className="pane map-pane" id="mapPane">
      <div className="map-head">
        <h2>Map</h2>
        <span className="map-legend">
          <i className="k-nav" /> {navCount} link{navCount === 1 ? '' : 's'}
          <label className="checkline">
            <input type="checkbox" checked={showVars} onChange={(e) => setShowVars(e.target.checked)} />
            <i className="k-var" /> {varKeys} shared value{varKeys === 1 ? '' : 's'}
          </label>
          <label className="checkline" title="Site chrome links from every page to every target">
            <input type="checkbox" checked={showChrome} onChange={(e) => setShowChrome(e.target.checked)} />
            Site nav ({chromeCount})
          </label>
        </span>
        <span className="sp" />
        <button onClick={props.onClose}>Close</button>
      </div>

      {graph.danglingLinks.length > 0 && (
        <p className="dlg-err" id="mapDangling">
          {graph.danglingLinks.length} link{graph.danglingLinks.length === 1 ? '' : 's'} to a page that
          does not exist: {graph.danglingLinks.map((d) => `${d.from} → ${d.to}`).join(', ')}
        </p>
      )}

      <div className="map-scroll">
        <svg width={width + PAD * 2 + BULGE_BASE + height * BULGE_PER_PX} height={height + PAD * 2} className="map-svg">
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" />
            </marker>
          </defs>
          <g transform={`translate(${PAD},${PAD})`}>
            {ordered.map((link, i) => {
              const a = at.get(link.from), b = at.get(link.to);
              if (!a || !b) return null;
              const { d, mid } = route(a, b);
              const label = labelFor(link);
              const w = label.length * LABEL_CHAR_W + 14;
              const on = focus !== null && touches(link);
              return (
                <g key={i} className={`edge ${link.kind}${touches(link) ? '' : ' dim'}${on ? ' on' : ''}`}>
                  <path d={d} markerEnd={link.kind === 'nav' ? 'url(#arrow)' : undefined} />
                  <g className="lbl" transform={`translate(${mid.x - w / 2},${mid.y - LABEL_H / 2})`}>
                    <rect width={w} height={LABEL_H} rx={LABEL_H / 2} />
                    <text x={w / 2} y={LABEL_H / 2 + 4} textAnchor="middle">{label}</text>
                  </g>
                  <title>
                    {link.kind === 'nav'
                      ? `${link.from} → ${link.to} via ${link.vias.map((v) => `“${v}”`).join(', ')}`
                      : `both use ${link.vias.map((v) => `{{${v}}}`).join(', ')}`}
                  </title>
                </g>
              );
            })}
            {graph.nodes.map((n) => {
              const p = at.get(n.path)!;
              return (
                <g
                  key={n.path}
                  className={`node${n.embeds ? ' has-embed' : ''}${focus === n.path ? ' on' : ''}`}
                  transform={`translate(${p.x},${p.y})`}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open ${n.title}`}
                  onMouseEnter={() => setFocus(n.path)}
                  onMouseLeave={() => setFocus(null)}
                  onFocus={() => setFocus(n.path)}
                  onBlur={() => setFocus(null)}
                  onClick={() => props.onOpenPage(n.path)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') props.onOpenPage(n.path); }}
                >
                  <rect className="box" width={BOX_W} height={BOX_H} rx="10" />
                  <rect className="bar" x="0" y="10" width="3" height={BOX_H - 20} rx="1.5" />
                  <text className="t" x="16" y="27">{n.title}</text>
                  <text className="p" x="16" y="47">{n.path}</text>
                  <text className="m" x={BOX_W - 12} y="47" textAnchor="end">
                    {n.embeds ? `${n.embeds} embed${n.embeds === 1 ? '' : 's'}` : 'no embed'}
                  </text>
                  <title>
                    {`${n.blocks} block${n.blocks === 1 ? '' : 's'}`}
                    {n.writes.length ? ` · writes ${n.writes.join(', ')}` : ''}
                    {n.reads.length ? ` · reads ${n.reads.join(', ')}` : ''}
                  </title>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <p className="hint">Click a page to open it. Hover to isolate what it touches.</p>
    </section>
  );
}
