/** 편집 화면의 재생이 시작할 자리와 그친 뒤에 설 자리. 지나는 동안의 이동과 머무는 시간은 무대가 정한다. */
import type { DeckJson } from './format.wire.ts';
import type { PlayRequestJson, PreviewTargetJson } from './preview.client.ts';
import { timelinePosition } from './timeline-controls.client.ts';

/** 재생할 것이 없는 까닭. 앞 슬라이드도 멈춤 지점도 없을 때다 */
export const NOTHING_TO_PLAY = '첫 슬라이드에 멈춤 지점이 없어 재생할 움직임이 없습니다.';

/**
 * 도착이나 직접 넘기는 끝에 서 있으면 앞 슬라이드에서 넘어오는 것부터, 가운데면 그 자리부터 마지막 멈춤 지점까지 보인다. 전환을 보고 있으면 전환만
 * 보인다. rested는 재생을 멈춰 선 자리라는 뜻이고, 이때는 도착이어도 처음으로 돌아가지 않고 이어 간다. 재생할 것이 없으면 null이다
 */
export function playRequest({ segments }: DeckJson, target: PreviewTargetJson, rested = false): PlayRequestJson | null {
	const index = segments.findIndex(({ id }) => id === target.segment);
	const row = segments[index];
	if (!row) return null;
	const segment = row.id;
	if ('t' in target) return { segment, from: null, until: 'arrival' };
	const start = row.range?.[0] ?? 0;
	const at = timelinePosition(row, target);
	const last = row.beats.at(-1);
	if (last && at === last.at && last.auto !== undefined && segments[index + 1]) return { segment, from: at, until: 'end' };
	if (at < (last?.at ?? start) && (at > start || rested)) return { segment, from: at, until: 'end' };
	return index > 0 || row.beats.length ? { segment, from: null, until: 'end' } : null;
}

/** 재생이 place에서 그치면 설 자리. 들어오는 동안 멈추면 도착이다. 막대의 눈금(0.1%)에 맞춰 이어서 멈춤 지점을 넣을 수 있게 한다 */
export function restPlace(target: PreviewTargetJson, place: PreviewTargetJson): PreviewTargetJson {
	const { segment } = place;
	if ('t' in target) return { segment, t: 't' in place ? place.t : 1 };
	if ('t' in place) return { segment, beat: 0 };
	return 'progress' in place ? { segment, progress: Math.round(place.progress * 1000) / 1000 } : place;
}
