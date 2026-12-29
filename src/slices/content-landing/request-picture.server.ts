/** 발표를 연 덱과 요청을 저장할 덱에서 같은 구간의 그림을 확인한다. */
import { createHash } from 'node:crypto';
import { elapsedBefore, reviewPicture } from './experiment-changes.wire.ts';
import type { ReviewDeck } from './ports.ts';

/** 발표를 그린 세대에서 각 장면의 코드와 멈춤점의 기본 시간을 읽는다. */
type Drawing = { of(scene: string, theme: string): string; beatDur(scene: string): number | null };

/** 앞 장면에서는 이 구간까지 이어진 멈춤점의 기본 시간만 쓴다. 무관한 코드나 다른 테마는 빼고 견준다. */
function selected(deck: ReviewDeck, index: number) {
	const { scene } = deck.segments[index];
	const defaults = Object.keys(elapsedBefore(deck, index)?.defaults ?? {}).sort();
	return {
		source: { scenes: [scene, ...defaults], theme: deck.theme },
		picture: (drawing: Drawing) => createHash('sha256').update(JSON.stringify([
			reviewPicture(deck, index), drawing.of(scene, deck.theme), defaults.map((id) => drawing.beatDur(id))
		])).digest('hex')
	};
}

/** 발표 문서에 실제로 넣은 덱과 세대에서 읽는다. 저장 전 사본도 파일을 다시 열지 않는다. */
export function requestPictures(deck: ReviewDeck, drawing: Drawing): Record<string, string> {
	return Object.fromEntries(deck.segments.map(({ id }, index) => [id, selected(deck, index).picture(drawing)]));
}

/** 저장 큐에서 고정한 덱에서 대상을 찾는다. 그 구간에 쓰는 장면과 테마의 빌드만 확인하면 된다. */
export function savedPicture(deck: ReviewDeck | null, segment: string) {
	const index = deck?.segments.findIndex(({ id }) => id === segment) ?? -1;
	return deck && index >= 0 ? selected(deck, index) : null;
}
