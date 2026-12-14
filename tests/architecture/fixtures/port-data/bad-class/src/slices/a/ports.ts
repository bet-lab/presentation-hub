import type { Deck } from './deck.model.ts';

export interface DeckPorts {
	save(deck: Deck): Promise<void>;
	openedAt(): Date;
	read: (path: string) => Map<string, string>;
	watch(onChange: (path: string) => void): void;
	raw(path: string): any;
}
