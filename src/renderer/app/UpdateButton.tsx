// The header's update control, shown only when a new version is out (the same flow as Mosim): Update
// downloads it (never on its own), a small ring shows the download, then a popup offers the restart.
// After Later, the button offers it until Knock quits, which installs it too.
import type { UpdateState } from '@shared/types';
import { ArrowDown, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Tooltip } from '@/components/ui/misc';
import { knock } from '@/lib/knock';

function useUpdate(): UpdateState {
  const [state, setState] = useState<UpdateState>({ kind: 'none' });
  useEffect(() => {
    knock
      .updateState()
      .then(setState)
      .catch(() => {});
    return knock.onUpdate(setState);
  }, []);
  return state;
}

export function UpdateButton() {
  const state = useUpdate();
  const [later, setLater] = useState<string | null>(null);
  if (state.kind === 'none') return null;

  if (state.kind === 'available') {
    return (
      <Tooltip content={`Knock ${state.version} is out`} side="bottom">
        <Button variant="primary" onClick={() => void knock.downloadUpdate()}>
          <ArrowDown />
          Update
        </Button>
      </Tooltip>
    );
  }

  if (state.kind === 'downloading') {
    return (
      <Tooltip content={`Downloading Knock ${state.version} · ${state.percent}%`} side="bottom">
        <span
          className="grid size-7 place-items-center"
          role="progressbar"
          aria-label={`Downloading Knock ${state.version}`}
          aria-valuenow={state.percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <Ring percent={state.percent} />
        </span>
      </Tooltip>
    );
  }

  return (
    <>
      <Tooltip content={`Knock ${state.version} is downloaded`} side="bottom">
        <Button variant="primary" onClick={() => setLater(null)}>
          <RotateCw />
          Restart to update
        </Button>
      </Tooltip>
      <Dialog open={later !== state.version} onOpenChange={(open) => setLater(open ? null : state.version)}>
        <DialogContent title={`Knock ${state.version} is ready`} className="max-w-[400px]">
          <DialogBody>
            <p className="text-[12.5px] text-muted">Restart now to update, or it installs the next time you quit Knock.</p>
          </DialogBody>
          <DialogFooter className="justify-end">
            <Button variant="ghost" onClick={() => setLater(state.version)}>
              Later
            </Button>
            <Button variant="primary" onClick={() => void knock.installUpdate()}>
              <RotateCw />
              Restart now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A small download ring, filled to `percent`. */
function Ring({ percent }: { percent: number }) {
  const r = 7;
  const length = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 18 18" className="size-[18px] -rotate-90" aria-hidden>
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2" className="stroke-line-2" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={length}
        strokeDashoffset={length * (1 - Math.max(0.03, percent / 100))}
        className="stroke-accent transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  );
}
