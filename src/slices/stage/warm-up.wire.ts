import { MediaHash } from './canvas.values.ts';
import { InvalidValue } from './scene-input.values.ts';

/** 구간 하나가 쓰는 장면 이름과 칸에 적힌 매체 참조 */
export type SegmentFiles = { readonly scene: unknown; readonly media: readonly string[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 값 안의 매체 참조를 나온 차례로 모은다 */
function mediaIn(value: unknown, found: Set<string>): void {
	if (typeof value === 'string') {
		if (!(MediaHash.parseRef(value) instanceof InvalidValue)) found.add(value);
	} else if (isObject(value)) {
		for (const inner of Object.values(value)) mediaIn(inner, found);
	}
}

/**
 * 부트 값의 덱에서 구간마다 쓰는 파일을 읽는다. 판을 옮기지도 검사하지도 않은 덱이라 미리 받을 것을 고르는 데만 쓴다. 모르는 꼴이면
 * 빈 목록이다(덱이 틀렸다는 답은 덱을 펴는 쪽이 한다)
 */
export function segmentFiles(deck: unknown): readonly SegmentFiles[] {
	if (!isObject(deck) || !Array.isArray(deck.segments)) return [];
	return deck.segments.map((segment: unknown) => {
		if (!isObject(segment)) return { scene: null, media: [] };
		const media = new Set<string>();
		mediaIn(segment.props, media);
		return { scene: segment.scene, media: [...media] };
	});
}
