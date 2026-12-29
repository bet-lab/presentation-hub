import { createContext, getContext, setContext } from 'svelte';
import Scope from './ExperimentScope.svelte';
import type { ExperimentScope } from './experiment-scope.wire.ts';

type Place = { id: string; title: string; slide?: { id: string; number: number; beat: number } };
type Review = {
	name: string;
	scope(): ExperimentScope | null;
	canApprove(tag: string): boolean;
	approve(): void;
	back(tag: string): void;
};

/** 주소에 아직 선택이 없을 때도 실제로 보고 있는 실험의 덱을 연다. */
const [currentReviewPath, provide] = createContext<{
	place(place: Place | null): () => void;
	Scope: typeof Scope;
	manager: { attach(review: Review): () => void; open(trigger: HTMLElement): void };
}>();
export { currentReviewPath };

const key = Symbol('review');
export const reviewInShell = () => getContext<{ readonly active: Review | null; refocus(): boolean } | undefined>(key);

export function shareReviewPath(manage: () => void) {
	let current = $state.raw<Place | null>(null);
	let active = $state.raw<Review | null>(null);
	let opener: HTMLElement | null = null;
	provide({
		Scope,
		place(place) {
			current = place;
			return () => { if (current === place) current = null; };
		},
		manager: {
			attach(review) {
				active = review;
				return () => { if (active === review) { active = null; opener = null; } };
			},
			open(trigger) {
				opener = trigger;
				manage();
			}
		}
	});
	setContext(key, {
		get active() { return active; },
		refocus() {
			const target = opener;
			opener = null;
			if (!target?.isConnected) return false;
			target.focus();
			return document.activeElement === target;
		}
	});
	return { get place() { return current; } };
}
