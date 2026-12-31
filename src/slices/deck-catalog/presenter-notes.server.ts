// 발표자 보기가 그릴 덱의 노트. 연 덱의 글만 읽으므로 세대 없이 돈다.
import type { DeckJson, OpenDeckJson } from './ports.ts';

/**
 * 정지 자리 하나의 노트. segment 는 구간 번호(0부터), beat 는 그 구간 안의 자리(0 은 도착 화면, k 는 k 번째 멈춤점)다.
 * notes 는 구간 노트이고 그 구간의 모든 자리에 같다. beatNotes 는 그 멈춤점에서만 보일 노트이고 도착 화면에는 없다(null)
 */
export type PresenterStopJson = { segment: number; beat: number; page?: number; notes: string | null; beatNotes: string | null; anchor?: { id: string; progress: number } };

/** 발표자 보기의 덱. stops 는 덱 차례이고 정지 자리 번호(0부터)로 가린다 */
export type PresenterDeckJson = { title: string; canvas: { w: 1280; h: 720 | 800 }; stops: PresenterStopJson[] };

// 노트가 비었거나 공백뿐이면 없는 것이다
const noteOf = (text: string | undefined): string | null => (text === undefined || text.trim() === '' ? null : text);

/** 구간의 정지 자리는 도착 화면 하나와 멈춤점마다 하나다(덱 파일의 규칙) */
const stopsOf = (deck: DeckJson): PresenterStopJson[] =>
	deck.segments.flatMap((segment, index) => {
		const notes = noteOf(segment.notes);
		// 순번과 별도로 원문에 적힌 구간 id와 각 자리의 진행도를 보존한다.
		const row = (beat: number, progress: number, beatNotes: string | null): PresenterStopJson =>
			({ segment: index, beat, ...(deck.firstPage && { page: deck.firstPage + index }), notes, beatNotes, anchor: { id: segment.id, progress } });
		return [row(0, segment.range?.[0] ?? 0, null), ...segment.beats.map((beat, at) => row(at + 1, beat.at, noteOf(beat.notes)))];
	});

/** 연 덱의 제목, 캔버스, 정지 자리마다의 노트. 열지 못한 덱은 null 이다 */
export function presenterDeck(opened: OpenDeckJson): PresenterDeckJson | null {
	if (!opened.ok) return null;
	return { title: opened.deck.title, canvas: opened.deck.canvas, stops: stopsOf(opened.deck) };
}
