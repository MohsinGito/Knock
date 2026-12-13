import { useState } from 'react';
import { create } from 'zustand';
import { Button } from './button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from './dialog';

type Ask = { title: string; body?: string; ok?: string; danger?: boolean; resolve: (v: boolean) => void };
const useConfirmStore = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** `if (await confirm({ title: 'Delete?', danger: true })) …` */
export const confirm = (o: Omit<Ask, 'resolve'>) => new Promise<boolean>((resolve) => useConfirmStore.setState({ ask: { ...o, resolve } }));

export function ConfirmHost() {
  const ask = useConfirmStore((s) => s.ask);
  const [, force] = useState(0);
  const done = (v: boolean) => {
    ask?.resolve(v);
    useConfirmStore.setState({ ask: null });
    force((n) => n + 1);
  };
  return (
    <Dialog open={!!ask} onOpenChange={(o) => !o && done(false)}>
      {ask ? (
        <DialogContent title={ask.title}>
          {ask.body ? <DialogBody className="text-muted text-[13px]">{ask.body}</DialogBody> : null}
          <DialogFooter className="justify-end">
            <Button variant="ghost" onClick={() => done(false)}>
              Cancel
            </Button>
            <Button variant={ask.danger ? 'danger' : 'primary'} onClick={() => done(true)} autoFocus>
              {ask.ok ?? 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
