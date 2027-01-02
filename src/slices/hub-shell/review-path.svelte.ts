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
	/** 관리 창에서 막힌 까닭이 풀렸다. 비교도 지금 판을 읽어야 승인할 수 있다 */
	recheck(): void;
};

/** 주소에 아직 선택이 없을 때도 실제로 보고 있는 실험의 덱을 연다. */
const [currentReviewPath, provide] = createContext<{
	place(place: Place | null): () => void;
	Scope: typeof Scope;
	manager: { attach(review: Review): () => void; open(trigger: HTMLElement, closed?: () => void): void };
}>();
export { currentReviewPath };

const key = Symbol('review');
export const reviewInShell = () => getContext<{ readonly active: Review | null; refocus(): boolean } | undefined>(key);

export function shareReviewPath(manage: () => void) {
	let current = $state.raw<Place | null>(null);
	let active = $state.raw<Review | null>(null);
	let opener: { trigger: HTMLElement; closed?: (() => void) | undefined } | null = null;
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
			open(trigger, closed) {
				opener = { trigger, closed };
				manage();
			}
		}
	});
	setContext(key, {
		get active() { return active; },
		refocus() {
			const target = opener;
			opener = null;
			target?.closed?.();
			if (!target?.trigger.isConnected) return false;
			target.trigger.focus();
			return document.activeElement === target.trigger;
		}
	});
	return { get place() { return current; } };
}
