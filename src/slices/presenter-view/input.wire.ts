/** 허브의 발표자 보기가 읽는 덱 목록과 인사. 판정과 세대는 덱 하나의 변경 근거가 아니다. */
import { NoteSource } from './boot.values.ts';

/** 목록과 알림에서 읽는 JSON 객체. 배열과 null 은 필드가 있는 객체로 보지 않는다. */
const record = (raw: unknown): raw is Record<string, unknown> =>
	typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/** 기존 서버의 빌드 인사나 잘못된 알림은 목록을 읽는 계기가 아니다. */
export function isDeckNotice(text: string): boolean {
	try {
		const data: unknown = JSON.parse(text);
		return record(data) && typeof data.revision === 'string' && data.revision !== '';
	} catch {
		return false;
	}
}

/** 열린 덱에 딸린 입력 판 하나만 읽는다. 비활성 목록, 읽지 못한 덱과 누락된 판은 변경으로 알리지 않는다. */
export type DeckInput = { input: string; tag?: string; screen?: string; comparison?: string; checkingTag?: string };

/** 발표자 문서의 HEAD. 작업 공간에는 입력 판이 없고, 라이브에는 반드시 있다. */
export function readPresenterInput(headers: Headers, live: boolean) {
	const source = NoteSource.parse(headers.get('x-presenter-tag'), headers.get('x-presenter-screen'));
	const comparison = headers.get('x-presenter-comparison');
	const input = headers.get('x-presenter-input');
	if (!(source instanceof NoteSource) || !source.screen || !comparison || !/^[a-f0-9]{64}$/.test(comparison)) return null;
	if (live ? !input || !/^[a-f0-9]{64}$/.test(input) : input !== null) return null;
	return { tag: source.tag, screen: source.screen, comparison, ...(input && { input }) };
}

export function readDeckInput(raw: unknown, id: string): DeckInput | null {
	if (!record(raw) || typeof raw.revision !== 'string' || raw.revision === '' || !Array.isArray(raw.decks)) return null;
	const deck: unknown = raw.decks.find((item: unknown) => record(item) && item.id === id);
	if (!record(deck) || !record(deck.bake)) return null;
	const input = deck.bake.input;
	if (typeof input !== 'string' || input === '') return null;
	const notes = deck.notes;
	// 굽기 입력을 읽는 중에는 목록의 덱 태그만 앞설 수 있다. 그 태그를 아직 input에 대한 서명으로 쓰지 않는다.
	if (notes === undefined && deck.bake.state === 'checking') {
		const checking = NoteSource.parse(deck.tag);
		if (checking instanceof NoteSource) return { input, checkingTag: checking.tag };
	}
	if (!record(notes) || notes.tag !== deck.tag || typeof notes.comparison !== 'string' || !/^[a-f0-9]{64}$/.test(notes.comparison)) return { input };
	const source = NoteSource.parse(notes.tag, notes.screen);
	if (!(source instanceof NoteSource) || !source.screen) return { input };
	return { input, tag: source.tag, screen: source.screen, comparison: notes.comparison };
}
