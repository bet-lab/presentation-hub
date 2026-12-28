import { createContext } from 'svelte';

type Place = { id: string; title: string; slide?: { id: string; number: number; beat: number } };

/** 주소에 아직 선택이 없을 때도 실제로 보고 있는 실험의 덱을 연다. */
const [currentReviewPath, provide] = createContext<(place: Place | null) => () => void>();
export { currentReviewPath };

export function shareReviewPath() {
	let current = $state.raw<Place | null>(null);
	provide((place) => {
		current = place;
		return () => { if (current === place) current = null; };
	});
	return { get place() { return current; } };
}
