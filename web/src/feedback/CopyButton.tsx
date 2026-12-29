import { useState } from 'react';
import { useToast } from '../app/toast';
import { Button } from '../ui';

/** Copies text. Over plain HTTP on a LAN the browser has no clipboard, and then it says so. */
export function CopyButton({ label, text }: { label: string; text: () => string }) {
  const notify = useToast();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState('copied');
      window.setTimeout(() => setState('idle'), 1600);
    } catch {
      setState('failed');
      notify("This browser won't let StageZero use the clipboard here.", 'error');
    }
  };
  return (
    <Button variant="outline" size="sm" onClick={() => void copy()}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy: select the text" : label}
    </Button>
  );
}
