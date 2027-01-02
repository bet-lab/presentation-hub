// 경계. 플레이어 문서의 부트 값(JSON)에서 발표자 보기 문서의 것을 읽는다. 꼴은 PresenterBootJson 이다.
// 부트 값은 허브 서버(stage-build 의 presenterBoot)가 쓴다. 둘이 같은 꼴인지는 계약 시험(tests/contract/player-boot.test.ts)이 본다.
import {
	NotPresenter,
	PresenterBootRejected,
	PresenterDeck,
	PresenterIssue,
	PresenterUnopened,
	StopNotes
} from './boot.model.ts';
import {
	BakedSource,
	StopAnchor,
	BeatIndex,
	CanvasShape,
	DeckTitle,
	DisplayPage,
	FieldName,
	FrameAddress,
	InvalidValue,
	IssueText,
	NoteSource,
	NoteText,
	PictureAddress,
	RequestPictures,
	SegmentIndex
} from './boot.values.ts';

/** 정지 자리 하나. notes 는 구간 노트, beatNotes 는 그 멈춤점의 노트다(없으면 null) */
export type PresenterStopJson = { segment: number; beat: number; page?: number; notes: string | null; beatNotes: string | null; title?: string; anchor?: { id: string; progress: number } };

/**
 * 발표자 보기 문서의 부트 값. 덱을 열었으면 덱 제목, 논리 캔버스, 정지 자리마다의 노트, 지금 화면과 다음 화면을 그릴 덱 카드의 문서
 * 주소(frame, 같은 출처의 경로)다. pictures 는 전체 보기가 받을 정지 자리 그림의 주소 틀이고, 없으면 번호로 보인다. 열지 못했으면 덱 파일에서 찾은 것(하나 이상)이다. 글꼴 한도(fontTimeoutMs)는 무대의 것이라 보지 않고
 * 받기만 한다. 꼴에 없는 열쇠는 거절한다
 */
export type PresenterBootJson =
	| {
			mode: 'presenter';
			fontTimeoutMs?: number;
			title: string;
			canvas: { w: 1280; h: 720 | 800 };
			stops: PresenterStopJson[];
			frame: string;
			pictures?: string;
			requestPictures?: Record<string, string>;
			tag?: string;
			screen?: string;
	  }
	| { mode: 'presenter'; fontTimeoutMs?: number; errors: { rule: string; path: string; message: string }[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const COMMON_KEYS = ['mode', 'fontTimeoutMs'];
const DECK_KEYS = ['title', 'canvas', 'stops', 'frame'];
const STOP_KEYS = new Set(['segment', 'beat', 'page', 'notes', 'beatNotes', 'title', 'anchor']);
const ISSUE_KEYS = new Set(['rule', 'path', 'message']);

/** 노트 칸. null 은 노트가 없는 것이다 */
const readNote = (raw: unknown): NoteText | null | InvalidValue => (raw === null ? null : NoteText.parse(raw));

const readStop = (raw: unknown): StopNotes | InvalidValue => {
	if (!isRecord(raw) || Object.keys(raw).some((key) => !STOP_KEYS.has(key))) {
		return new InvalidValue();
	}
	const segment = SegmentIndex.parse(raw.segment);
	const beat = BeatIndex.parse(raw.beat);
	const page = 'page' in raw ? DisplayPage.parse(raw.page) : null;
	const notes = readNote(raw.notes);
	const beatNotes = readNote(raw.beatNotes);
	if (page instanceof InvalidValue || segment instanceof InvalidValue || beat instanceof InvalidValue) return new InvalidValue();
	if (notes instanceof InvalidValue || beatNotes instanceof InvalidValue) return new InvalidValue();
	const anchor = 'anchor' in raw ? StopAnchor.parse(raw.anchor) : null;
	const title = 'title' in raw ? DeckTitle.parse(raw.title) : null;
	if (anchor instanceof InvalidValue || title instanceof InvalidValue) return new InvalidValue();
	return new StopNotes(segment, beat, notes, beatNotes, anchor, title, page);
};

const readStops = (wrong: FieldName[], raw: unknown): StopNotes[] => {
	const stops: StopNotes[] = [];
	if (!Array.isArray(raw)) {
		wrong.push(FieldName.of('stops'));
		return stops;
	}
	raw.forEach((item, at) => {
		const stop = readStop(item);
		if (stop instanceof InvalidValue) wrong.push(FieldName.of(`stops.${at}`));
		else stops.push(stop);
	});
	return stops;
};

const readIssue = (raw: unknown): PresenterIssue | InvalidValue => {
	if (!isRecord(raw) || Object.keys(raw).some((key) => !ISSUE_KEYS.has(key))) return new InvalidValue();
	const rule = IssueText.parse(raw.rule);
	const path = IssueText.parse(raw.path);
	const message = IssueText.parse(raw.message);
	if (rule instanceof InvalidValue || path instanceof InvalidValue || message instanceof InvalidValue) return new InvalidValue();
	return new PresenterIssue(rule, path, message);
};

const readUnopened = (raw: unknown): PresenterUnopened | InvalidValue => {
	if (!Array.isArray(raw)) return new InvalidValue();
	const issues: PresenterIssue[] = [];
	for (const item of raw) {
		const issue = readIssue(item);
		if (issue instanceof InvalidValue) return issue;
		issues.push(issue);
	}
	const [first, ...rest] = issues;
	return first === undefined ? new InvalidValue() : new PresenterUnopened(first, rest);
};

const parseJson = (text: string): { value: unknown } | null => {
	try {
		return { value: JSON.parse(text) };
	} catch {
		return null;
	}
};

/**
 * 부트 값의 글. 없거나(null) 모드가 presenter 가 아니면 이 문서는 발표자 보기가 아니다. base 는 문서의 주소이고, 덱 카드의 문서 주소가
 * 같은 출처인지 본다. 꼴이 틀리면 틀린 칸을 모두 담아 거절한다. 모르는 열쇠도 틀린 칸이다. 글이 JSON 이 아니면 무대가 그 결함을 알리므로
 * 발표자 보기가 아니라고 본다
 */
export function readPresenterBoot(
	text: string | null,
	base: string
): PresenterDeck | PresenterUnopened | NotPresenter | PresenterBootRejected {
	if (text === null) return new NotPresenter();
	const parsed = parseJson(text);
	if (parsed === null || !isRecord(parsed.value) || parsed.value.mode !== 'presenter') return new NotPresenter();
	const raw = parsed.value;
	const wrong: FieldName[] = [];
	const keys = new Set('errors' in raw ? [...COMMON_KEYS, 'errors'] : [...COMMON_KEYS, ...DECK_KEYS, 'pictures', 'requestPictures', 'tag', 'screen']);
	for (const key of Object.keys(raw)) if (!keys.has(key)) wrong.push(FieldName.of(key));
	if ('errors' in raw) {
		const unopened = readUnopened(raw.errors);
		if (unopened instanceof InvalidValue) wrong.push(FieldName.of('errors'));
		return wrong.length > 0 || unopened instanceof InvalidValue ? new PresenterBootRejected(wrong) : unopened;
	}
	const pictures = 'pictures' in raw ? PictureAddress.parse(raw.pictures, base) : null;
	const source = 'tag' in raw || 'screen' in raw ? NoteSource.parse(raw.tag, raw.screen) : null;
	if (source instanceof InvalidValue) wrong.push(FieldName.of('tag'));
	return readDeck(raw, FrameAddress.parse(raw.frame, base), pictures, wrong, source instanceof InvalidValue ? null : source);
}

/** 구운 덱은 따로 카드 문서의 주소를 싣지 않는다. */
export type BakedPresenterJson = Pick<Extract<PresenterBootJson, { title: string }>, 'title' | 'canvas' | 'stops'>
	& { baked?: { deck: string; revision: string } };

/** 발표자 보기의 덱 정보만 읽는다. 틀의 주소를 파일 데이터에서 받지 않는다. */
export function readBakedPresenter(data: unknown, base: string): PresenterDeck | PresenterBootRejected {
	if (!isRecord(data)) return new PresenterBootRejected([FieldName.of('presenter')]);
	const wrong = Object.keys(data).filter((key) => (!DECK_KEYS.includes(key) && key !== 'baked') || key === 'frame').map(FieldName.of);
	const baked = 'baked' in data ? BakedSource.parse(data.baked) : null;
	if (baked instanceof InvalidValue) wrong.push(FieldName.of('baked'));
	return readDeck(data, FrameAddress.baked(base), null, wrong, null, baked instanceof InvalidValue ? null : baked);
}

/** 출처를 확인한 틀과 그림의 주소와 함께, 두 형식 모두 같은 제목·캔버스·노트 계약을 적용한다. */
function readDeck(
	raw: Record<string, unknown>, frame: FrameAddress | InvalidValue, pictures: PictureAddress | null | InvalidValue, wrong: FieldName[],
	source: NoteSource | null = null, baked: BakedSource | null = null
): PresenterDeck | PresenterBootRejected {
	for (const key of DECK_KEYS) if (key !== 'frame' && !(key in raw)) wrong.push(FieldName.of(key));
	const title = DeckTitle.parse(raw.title);
	const canvas = CanvasShape.parse(raw.canvas);
	const stops = readStops(wrong, raw.stops);
	const requests = 'requestPictures' in raw ? RequestPictures.parse(raw.requestPictures) : null;
	if (requests instanceof InvalidValue || (requests && !source?.screen)) wrong.push(FieldName.of('requestPictures'));
	if (title instanceof InvalidValue) wrong.push(FieldName.of('title'));
	if (canvas instanceof InvalidValue) wrong.push(FieldName.of('canvas'));
	if (frame instanceof InvalidValue) wrong.push(FieldName.of('frame'));
	if (pictures instanceof InvalidValue) wrong.push(FieldName.of('pictures'));
	if (title instanceof InvalidValue || canvas instanceof InvalidValue || frame instanceof InvalidValue ||
		pictures instanceof InvalidValue || requests instanceof InvalidValue || wrong.length > 0) {
		return new PresenterBootRejected([...new Map(wrong.map((f) => [f.text, f])).values()]);
	}
	return new PresenterDeck(title, canvas, stops, frame, pictures, source, baked, requests);
}
