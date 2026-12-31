/** 덱의 슬라이드 목록이 청하는 그림들. 서버가 보기 전에 찍어 둘 것을 고를 때 쓴다. */
import type { OpenDeckJson } from './deck.wire.ts';
import { forOutput } from './output.client.ts';
import { lookName } from './picture-look.client.ts';

/** query 는 그림 주소(pictureUrl)의 물음이다. name 은 세대가 바뀌어도 그림이 같으면 같다 */
type SlidePicture = { name: string; query: { segment: string; beat: string; look: string } };

/**
 * 슬라이드마다 다 펼친 마지막 단계의 그림. drawing 은 그 테마로 그리는 장면의 코드 이름을 준다. 열지 못한 덱과 세대가 없는 허브에는 청할 그림이
 * 없다.
 */
export function slidePictures(
	opened: OpenDeckJson, generation: { id: string } | undefined, drawing: (scene: string, theme: string) => string
): SlidePicture[] {
	if (!generation || !opened.ok) return [];
	const { deck } = opened;
	const shown = forOutput(opened);
	if (!shown.ok) return [];
	return shown.deck.segments.map((_, at) => {
		const index = shown.sourceIndices?.[at] ?? at;
		const segment = deck.segments[index];
		const beat = String(segment.beats.length);
		const look = (id: string) => lookName({ deck, generation: { id } }, { segment, index });
		return { name: `${look(drawing(segment.scene, deck.theme))}-${beat}`, query: { segment: segment.id, beat, look: look(generation.id) } };
	});
}
