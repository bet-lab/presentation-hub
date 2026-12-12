import { Deck } from './deck.model.ts';

export function pick(index: number): Deck {
	return index > 0 ? new Deck() : new Deck();
}

export const isOpen = (deck: Deck) => deck instanceof Deck;

export const at = (deck: Deck): Date => (deck ? new Date(0) : new Date(1));
