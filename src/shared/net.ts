// Small facts about the network shared by the engine and the UI.
import type { Discovered } from './types';

/** Is it a computer Knock can do something with? Anything answering remote desktop, SSH or file sharing counts. */
export const isComputer = (d: Pick<Discovered, 'rdp' | 'ssh' | 'smb'>) => d.rdp || d.ssh || d.smb;
