// The house map: this computer in the middle, saved computers around it (awake close in, asleep
// further out) and computers found on the network on the edge. Click one to see it in the inspector.
import { isComputer } from '@shared/net';
import type { DeviceState, DeviceView, Discovered } from '@shared/types';
import { ArrowUpFromLine, Laptop, Loader2, Monitor, Plus, Server } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DropVeil, useFileDrop } from '@/features/transfer/drop';
import { isMac, openDialog, select, useKnock } from '@/lib/knock';
import { layout, type MapItem, type Ring, rings } from '@/lib/layout';
import { kindOf, planFor, type Tone } from '@/lib/plan';
import { useNow } from '@/lib/useNow';
import { ago, cn } from '@/lib/utils';

/** At most this many unsaved computers get a place on the map; the rest are counted. */
const MAX_FOUND = 8;
/** Half the node tile plus its padding: the node is placed so its tile centres on the point. */
const TILE_HALF = 34;

/** A found computer's map key: its MAC, or its address when the MAC couldn't be read. */
export const foundKey = (f: Discovered) => `found:${f.mac || f.ip}`;

export function draftFrom(f: Discovered) {
  return { name: f.hostname?.split('.')[0] ?? '', mac: f.mac, host: f.ip };
}

export function KindIcon({ name, className }: { name: string; className?: string }) {
  const kind = kindOf(name);
  const Icon = kind === 'server' ? Server : kind === 'laptop' ? Laptop : Monitor;
  return <Icon className={className} aria-hidden />;
}

const ringOf = (s: DeviceState | undefined): Ring => (s?.presence === 'online' || s?.session ? 0 : 1);

/** The unsaved computers on the map, and how many other devices answered. */
export function useFound() {
  const devices = useKnock((s) => s.devices);
  const found = useKnock((s) => s.scan.found);
  return useMemo(() => {
    const macs = new Set(devices.map((d) => d.mac));
    const hosts = new Set(devices.map((d) => d.host).filter(Boolean));
    const fresh = found.filter((f) => !(f.mac && macs.has(f.mac)) && !hosts.has(f.ip));
    const computers = fresh.filter(isComputer);
    return { computers: computers.slice(0, MAX_FOUND), others: fresh.length - Math.min(computers.length, MAX_FOUND) };
  }, [devices, found]);
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const TILE: Record<Tone | 'found', string> = {
  online: 'border-ok/80 text-fg',
  connected: 'border-brand-b text-[#d7f4ff] bg-[#1b2633] shadow-[0_0_28px_rgba(79,209,255,0.3)]',
  busy: 'border-warn text-fg animate-[knock-pulse_1.4s_ease-in-out_infinite]',
  error: 'border-bad/80 text-fg',
  offline: 'border-dashed border-line-2 text-muted bg-bg-2',
  unknown: 'border-line-2 text-muted',
  found: 'border-dashed border-violet/70 text-violet bg-violet/5 size-12 rounded-[14px] border-[1.5px]',
};

const LINE: Record<Tone | 'found', { stroke: string; dash?: string; opacity: number }> = {
  online: { stroke: 'var(--color-ok)', opacity: 0.55 },
  connected: { stroke: 'var(--color-brand-b)', opacity: 0.8 },
  busy: { stroke: 'var(--color-warn)', dash: '5 5', opacity: 0.7 },
  error: { stroke: 'var(--color-bad)', dash: '5 5', opacity: 0.6 },
  offline: { stroke: 'var(--color-line-2)', dash: '5 6', opacity: 1 },
  unknown: { stroke: 'var(--color-line-2)', dash: '2 5', opacity: 1 },
  found: { stroke: 'var(--color-violet)', dash: '2 5', opacity: 0.5 },
};

const SUB: Record<Tone, string> = {
  online: 'text-ok',
  connected: 'text-brand-b',
  busy: 'text-warn',
  error: 'text-bad',
  offline: 'text-muted',
  unknown: 'text-muted',
};

type Node = { key: string; ring: Ring; seed: string; tone: Tone | 'found'; name: string; sub: string; device?: DeviceView; found?: Discovered };

export function HouseMap() {
  const devices = useKnock((s) => s.devices);
  const states = useKnock((s) => s.states);
  const env = useKnock((s) => s.env);
  const scan = useKnock((s) => s.scan);
  const selected = useKnock((s) => s.selected);
  const { computers, others } = useFound();
  const now = useNow();
  const [ref, { w, h }] = useSize<HTMLDivElement>();

  const local = env ? { remoteDesktop: env.platform === 'win32' || !!env.freerdp, sshKey: env.sshKey.exists } : null;
  const nodes: Node[] = [
    ...devices.map((d): Node => {
      const plan = planFor(d, states[d.id], local, now);
      return {
        key: d.id,
        ring: ringOf(states[d.id]),
        seed: d.mac,
        tone: plan.tone,
        name: d.name,
        sub: plan.error ? 'Needs attention' : plan.status,
        device: d,
      };
    }),
    ...computers.map(
      (f): Node => ({
        key: foundKey(f),
        ring: 2,
        seed: f.mac || f.ip,
        tone: 'found',
        name: f.hostname?.split('.')[0] ?? f.ip,
        sub: [f.rdp && 'Remote desktop', f.ssh && 'SSH', f.smb && 'File sharing'].filter(Boolean).join(' · '),
        found: f,
      }),
    ),
  ];

  // Keep a selection: the first computer, unless the selected one is still here.
  const keys = nodes.map((n) => n.key).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keys` stands for the node list
  useEffect(() => {
    if (!nodes.some((n) => n.key === selected)) select((nodes.find((n) => n.device) ?? nodes[0])?.key ?? null);
  }, [keys, selected]);

  const points = layout(
    nodes.map((n): MapItem => ({ key: n.key, ring: n.ring, seed: n.seed })),
    w,
    h,
  );
  const ellipses = rings(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const hasRing = (r: Ring) => nodes.some((n) => n.ring === r);
  const ringLabels: [Ring, string][] = [
    [0, 'Awake'],
    [1, 'Asleep'],
    [2, 'On your network'],
  ];
  const savedCount = devices.length;

  return (
    <section ref={ref} aria-label="Network map" className="relative min-w-0 flex-1 overflow-hidden select-none">
      {w > 0 ? (
        <>
          <svg className="pointer-events-none absolute inset-0" width={w} height={h} aria-hidden>
            {ellipses.map((e, i) => (
              <ellipse
                // biome-ignore lint/suspicious/noArrayIndexKey: the three rings never reorder
                key={i}
                cx={cx}
                cy={cy}
                rx={e.rx}
                ry={e.ry}
                fill="none"
                stroke="var(--color-line)"
                strokeOpacity={hasRing(i as Ring) ? 0.9 : 0.4}
                strokeDasharray="3 6"
              />
            ))}
            {nodes.map((n) => {
              const p = points[n.key];
              if (!p) return null;
              const line = LINE[n.tone];
              const on = n.key === selected;
              return (
                <line
                  key={n.key}
                  x1={cx}
                  y1={cy}
                  x2={p.x}
                  y2={p.y}
                  stroke={on ? 'var(--color-brand-b)' : line.stroke}
                  strokeOpacity={on ? 0.9 : line.opacity}
                  strokeWidth={on ? 2 : 1.5}
                  strokeDasharray={on && n.tone !== 'found' ? undefined : line.dash}
                />
              );
            })}
          </svg>

          {ringLabels.map(([r, label]) =>
            hasRing(r) ? (
              <span
                key={r}
                aria-hidden
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-bg px-1.5 font-mono text-[10.5px] uppercase tracking-wider text-faint"
                style={{ left: cx, top: cy - ellipses[r].ry }}
              >
                {label}
              </span>
            ) : null,
          )}

          <div className="absolute flex -translate-x-1/2 flex-col items-center gap-1.5" style={{ left: cx, top: cy - 34 }}>
            <span className="grid size-[68px] place-items-center rounded-full border border-line-2 bg-surface text-muted shadow-[0_0_0_10px_rgba(167,139,250,0.05),0_0_0_22px_rgba(167,139,250,0.025)]">
              <Laptop className="size-6" aria-hidden />
            </span>
            <span className="text-[12px] font-semibold text-muted">{isMac ? 'This Mac' : 'This PC'}</span>
          </div>

          {nodes.map((n) => {
            const p = points[n.key];
            if (!p) return null;
            return <MapNode key={n.key} x={p.x} y={p.y} node={n} selected={n.key === selected} onSelect={() => select(n.key)} />;
          })}
        </>
      ) : null}

      <div className="pointer-events-none absolute left-5 top-4 flex flex-col">
        <span className="text-[13.5px] font-semibold">Home network</span>
        <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
          {scan.scanning ? (
            <>
              <Loader2 className="size-3 animate-spin" />
              Looking around your network…
            </>
          ) : scan.at ? (
            `Scanned ${ago(scan.at, now)} · ${savedCount} saved${computers.length ? ` · ${computers.length} new` : ''}`
          ) : (
            `${savedCount} saved`
          )}
        </span>
      </div>

      <div className="absolute bottom-3.5 left-5 flex flex-wrap items-center gap-4 text-[11.5px] text-muted">
        <Legend className="border-2 border-ok/80">Awake</Legend>
        <Legend className="border-2 border-dashed border-line-2">Asleep</Legend>
        <Legend className="border-[1.5px] border-dashed border-violet/70">Found, not saved</Legend>
      </div>

      {others > 0 ? (
        <button
          type="button"
          onClick={() => openDialog({ kind: 'discover' })}
          className="absolute bottom-3 right-4 flex h-7 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[11.5px] text-muted hover:border-line-2 hover:text-fg"
        >
          <Plus className="size-3" />
          {others} other device{others === 1 ? '' : 's'} on the network
        </button>
      ) : null}
    </section>
  );
}

function Legend({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('size-2.5 rounded-[3px]', className)} />
      {children}
    </span>
  );
}

function MapNode({ x, y, node: n, selected, onSelect }: { x: number; y: number; node: Node; selected: boolean; onSelect(): void }) {
  const found = n.tone === 'found';
  const top = y - (found ? TILE_HALF - 6 : TILE_HALF);
  // Drop files on a saved computer to send them to it.
  const drop = useFileDrop(n.device);
  const sending = useKnock((s) => !!n.device && s.transfers.some((t) => t.deviceId === n.device!.id && t.status === 'sending'));
  return (
    <div {...drop.props} className="absolute flex w-[180px] -translate-x-1/2 flex-col items-center" style={{ left: x, top }}>
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`${n.name}, ${n.sub}`}
        onClick={onSelect}
        className="group flex max-w-full flex-col items-center gap-1 rounded-xl p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span
          className={cn(
            'grid size-14 place-items-center rounded-2xl border-2 bg-surface transition-[box-shadow,transform] group-hover:-translate-y-0.5',
            TILE[n.tone],
            selected && 'ring-4 ring-brand-b/25 ring-offset-0',
            'relative',
          )}
        >
          {found ? <Plus className="size-5" aria-hidden /> : <KindIcon name={n.name} className="size-6" />}
          <DropVeil show={drop.over} name={n.name} compact />
          {sending && !drop.over ? (
            <span className="absolute -right-1.5 -bottom-1.5 grid size-5 place-items-center rounded-full border border-brand-b bg-bg text-brand-b" aria-hidden>
              <ArrowUpFromLine className="size-3" />
            </span>
          ) : null}
        </span>
        <span className={cn('max-w-full truncate text-[13px] font-semibold', found && 'font-mono text-[12px] font-medium text-muted')}>{n.name}</span>
        <span className={cn('max-w-full truncate text-[11.5px]', found ? 'text-faint' : SUB[n.tone as Tone])}>{n.sub}</span>
      </button>
    </div>
  );
}
