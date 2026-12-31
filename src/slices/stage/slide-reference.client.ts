import type { DeckReferences } from './boot.model.ts';
import { createControlButton, type ControlButton } from './control-button.client.ts';
import type { DeckPosition } from './deck-player.client.ts';

// 청중이 보는 슬라이드의 에이전트용 주소. 편집기의 「에이전트용 주소 복사」와 같은 글이고, 편집 주소는 지금 멈춤점을 연다.
// 글의 조각은 서버가 부트 값에 싣는다(deck-editing 의 deckReferences). 허브 밖에서 볼 주소의 출처는 이 문서만 안다.

/** 골뱅이(lucide 의 at-sign). 편집기의 같은 단추와 같은 그림이다 */
const AT_SIGN = 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8';

type Seen = Pick<DeckPosition, 'seenSegment' | 'seenPage' | 'seenBeat'>;

/** 에이전트 대화에 붙여 넣을 글. 서버가 실은 구간보다 덱이 길면(펴는 쪽과 어긋났다) null 이다 */
export function slideReference(references: DeckReferences, { seenSegment, seenBeat }: Seen, origin: string): string | null {
	const slide = references.slides[seenSegment];
	if (slide === undefined) return null;
	return [references.deck.text, slide.line.text, `  ${origin}${slide.edit.path}&beat=${seenBeat}`, ''].join('\n');
}

/** 지금 보는 슬라이드의 글을 클립보드에 담고, 화면에 잠깐 보일 결과를 돌려준다. 어느 슬라이드인지 번호로 알린다 */
export async function copySlideReference(o: {
	references: DeckReferences;
	position: () => Seen | null;
	origin: string;
	copyText(text: string): Promise<void>;
}): Promise<string> {
	const seen = o.position();
	const text = seen === null ? null : slideReference(o.references, seen, o.origin);
	if (seen === null || text === null) return '이 슬라이드의 주소를 찾지 못했습니다';
	try {
		await o.copyText(text);
		return `${seen.seenPage ?? seen.seenSegment + 1}번 슬라이드의 주소를 복사했습니다`;
	} catch {
		return '주소를 클립보드에 담지 못했습니다';
	}
}

/** 복사 단추를 만든다. 누르면 copy 를 부른다 */
export function createReferenceButton(doc: Document, copy: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-slide-reference', press: copy });
	button.show('에이전트용 주소 복사', AT_SIGN);
	return button;
}
