// 주소에는 구간과 멈춤점만 남긴다. 두 자리 사이를 훑은 값과 전환은 이 탭의 선택이다.
import type { DeckJson, SegmentJson } from './format.wire.ts';
import type { EditorPosition } from './editor.client.ts';
import type { PreviewTargetJson } from './preview.client.ts';

type Target = PreviewTargetJson | null;

export function samePosition(a: EditorPosition | null, b: EditorPosition | null) {
	return a?.segment === b?.segment && a?.beat === b?.beat;
}

export function sameTarget(a: Target, b: Target) {
	if (!a || !b) return a === b;
	if (a.segment !== b.segment) return false;
	if ('beat' in a) return 'beat' in b && a.beat === b.beat;
	if ('progress' in a) return 'progress' in b && a.progress === b.progress;
	return 't' in b && a.t === b.t;
}

/** 전환은 발표 순서에서 앞 장이 있는 슬라이드만 볼 수 있다. */
export function noEntrance(deck: DeckJson, segment: SegmentJson) {
	if (segment.skip) return '발표에서 제외';
	if (deck.segments[0]?.id === segment.id) return '첫 슬라이드';
	return deck.segments.find((row) => !row.skip)?.id === segment.id ? '첫 발표 슬라이드' : '';
}

/** 지운 구간은 그 자리에 온 이웃, 맨 끝이면 바로 앞 구간을 연다. */
export function targetIn(deck: DeckJson, wanted: Target, fallback = 0): Target {
	const rows = deck.segments;
	const index = rows.findIndex((row) => row.id === wanted?.segment);
	const found = rows[index];
	if (!found || !wanted) {
		const row = rows[Math.min(Math.max(0, fallback), rows.length - 1)];
		return row ? { segment: row.id, beat: 0 } : null;
	}
	const segment = found.id;
	if ('beat' in wanted && Number.isSafeInteger(wanted.beat)) {
		return { segment, beat: Math.min(found.beats.length, Math.max(0, wanted.beat)) };
	}
	if ('progress' in wanted && Number.isFinite(wanted.progress)) {
		const [from, to] = found.range ?? [0, 1];
		return { segment, progress: Math.min(to, Math.max(from, wanted.progress)) };
	}
	if ('t' in wanted && !noEntrance(deck, found) && Number.isFinite(wanted.t)) {
		return { segment, t: Math.min(1, Math.max(0, wanted.t)) };
	}
	return { segment, beat: 0 };
}

/** 사이 값의 주소는 무대가 가리키는 오른쪽 정지 자리다. 전환은 도착에 속한다. */
export function positionOf(deck: DeckJson, target: Target): EditorPosition | null {
	if (!target) return null;
	const { segment } = target;
	if ('beat' in target) return { segment, beat: target.beat };
	const row = deck.segments.find((s) => s.id === segment);
	if (!row || !('progress' in target) || target.progress <= (row.range?.[0] ?? 0)) return { segment, beat: 0 };
	const next = row.beats.findIndex(({ at }) => at >= target.progress);
	return { segment, beat: next < 0 ? row.beats.length : next + 1 };
}
