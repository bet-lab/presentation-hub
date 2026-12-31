// 경계. 플레이어 문서의 부트 값(JSON)을 읽는다. 꼴은 BootJson 이고, 모드 글자(mode)는 여기서 모드마다의 클래스로 바뀐다.
// 발표·캡처 문서의 부트 값은 허브 서버(stage-build 의 playerBoot)가 쓴다. 둘이 같은 꼴인지는 계약 시험
// (tests/contract/player-boot.test.ts)이 본다.
import {
	BakedDeck,
	Boot,
	BootDeck,
	BootRejected,
	CaptureMode,
	DeckIssue,
	DeckReferences,
	DeckUnopened,
	DerivedMedia,
	DerivedOriginal,
	EmbedMode,
	PresentMode,
	PresenterMode,
	SlideReference,
	SlideRequests
} from './boot.model.ts';
import { DeckId, DeckInput, DeckScreen, GenerationName, HubPath, IssuePath, IssueRule, ReferenceLine, RequestPictures, SourceStops } from './boot.values.ts';
import { MediaHash } from './canvas.values.ts';
import { BakedScenes, SceneLibrary, ThemeFiles, ThemeLibrary } from './deck.model.ts';
import { DeckSource, Detail, FieldName, FontTimeout, ThemeName } from './deck.values.ts';
import { SceneChunks } from './load.model.ts';
import { ChunkUrl, InvalidValue, SceneName } from './scene-input.values.ts';

/** 덱 파일에서 찾은 것 하나. deck-catalog 의 DeckIssueJson 과 같은 꼴이다 */
export type BootIssueJson = { rule: string; path: string; message: string };

/**
 * 부트 값의 꼴.
 * - embed: 허브 화면의 iframe. 덱은 부모 창의 deck 메시지로 받는다.
 * - present·capture 의 덱 꼴: 서버가 연 덱(deck)과 지금 세대의 장면 메타 목록(sceneMetas), 세대 id, 장면·테마 주소(/g/<세대 id>/ 아래),
 *   덱이 가리키는 원본마다 서버가 고른 파생본(derived. play 는 영상의 재생용, poster 는 포스터 그림의 sha256 이고 없으면 null).
 *   발표 문서의 덱 꼴은 발표자 보기를 여는 주소(presenter, 같은 출처의 경로), 입력 판(input)이나 화면 서명(screen), 구간마다의 에이전트용 주소
 *   (references), 요청을 남기는 곳(requests)을 실을 수 있다.
 * - present·capture 의 오류 꼴: 서버가 덱을 열지 못한 까닭(하나 이상).
 * - presenter: 발표자 보기 문서. 무대는 그리지 않으므로 열쇠만 보고 값은 읽지 않는다(presenter-view 가 읽는다).
 * 글꼴 한도(fontTimeoutMs)는 모든 꼴이 받고, 없으면 15초다. 꼴에 없는 열쇠는 거절한다
 */
export type BootJson =
	| { mode: 'embed'; fontTimeoutMs?: number }
	| {
			mode: 'present' | 'capture';
			fontTimeoutMs?: number;
			deck: { [key: string]: unknown };
			sceneMetas: unknown;
			generation: string;
			scenes: Record<string, { js: string; css: string[] }>;
			themes: Record<string, { css: string; fonts: string[] }>;
			derived: { original: string; play: string | null; poster: string | null }[];
			presenter?: string;
			input?: string;
			screen?: string;
			references?: { deck: string; sourceStops?: number[]; fallbackStops?: [number, number][]; slides: { line: string; edit: string }[] };
			requests?: { url: string; deck: string; events: string; ask: string; pictures?: Record<string, string> };
	  }
	| { mode: 'present' | 'capture'; fontTimeoutMs?: number; errors: BootIssueJson[] }
	| {
			mode: 'presenter';
			fontTimeoutMs?: number;
			title: string;
			canvas: { w: number; h: number };
			stops: { segment: number; beat: number; notes: string | null; beatNotes: string | null; anchor?: { id: string; progress: number } }[];
			frame: string;
			pictures?: string;
			requestPictures?: Record<string, string>;
			tag?: string;
			screen?: string;
	  }
	| { mode: 'presenter'; fontTimeoutMs?: number; errors: BootIssueJson[] };

type DeckModeName = 'present' | 'capture';

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJson = (text: string): { value: unknown } | null => {
	try {
		return { value: JSON.parse(text) };
	} catch {
		return null;
	}
};

/** 읽은 칸은 값으로, 못 읽은 칸은 이름을 wrong 에 더하고 null 로 돌려준다 */
const field =
	(wrong: FieldName[]) =>
	<T>(name: string, parsed: T | InvalidValue): T | null => {
		if (parsed instanceof InvalidValue) {
			wrong.push(FieldName.of(name));
			return null;
		}
		return parsed;
	};

// ---------- 덱 꼴 ----------

/** 세대 파일 주소 하나. 문서와 출처가 같고 그 세대 폴더 아래다(세대를 읽지 못했으면 출처와 /g/ 아래만 본다) */
const generationUrl = (raw: unknown, base: string, generation: GenerationName | null): ChunkUrl | InvalidValue => {
	const url = ChunkUrl.parse(raw, base);
	if (url instanceof InvalidValue || generation === null) return url;
	return new URL(url.href).pathname.startsWith(generation.folder()) ? url : new InvalidValue();
};

const generationUrls = (raw: unknown, base: string, generation: GenerationName | null): ChunkUrl[] | InvalidValue => {
	if (!Array.isArray(raw)) return new InvalidValue();
	const urls: ChunkUrl[] = [];
	for (const item of raw) {
		const url = generationUrl(item, base, generation);
		if (url instanceof InvalidValue) return url;
		urls.push(url);
	}
	return urls;
};

const readScenes = (wrong: FieldName[], raw: unknown, base: string, generation: GenerationName | null): SceneLibrary => {
	const read = field(wrong);
	const scenes: SceneChunks[] = [];
	if (!isRecord(raw)) {
		wrong.push(FieldName.of('scenes'));
		return new SceneLibrary(scenes);
	}
	for (const [key, value] of Object.entries(raw)) {
		const name = SceneName.parse(key);
		if (name instanceof InvalidValue || !isRecord(value)) {
			wrong.push(FieldName.of(`scenes.${key}`));
			continue;
		}
		const js = read(`scenes.${key}.js`, generationUrl(value.js, base, generation));
		const css = read(`scenes.${key}.css`, generationUrls(value.css, base, generation));
		if (js !== null && css !== null) scenes.push(new SceneChunks(name, js, css));
	}
	return new SceneLibrary(scenes);
};

const readThemes = (wrong: FieldName[], raw: unknown, base: string, generation: GenerationName | null): ThemeLibrary => {
	const read = field(wrong);
	const themes: ThemeFiles[] = [];
	if (!isRecord(raw)) {
		wrong.push(FieldName.of('themes'));
		return new ThemeLibrary(themes);
	}
	for (const [key, value] of Object.entries(raw)) {
		const name = ThemeName.parse(key);
		if (name instanceof InvalidValue || !isRecord(value)) {
			wrong.push(FieldName.of(`themes.${key}`));
			continue;
		}
		const css = read(`themes.${key}.css`, generationUrl(value.css, base, generation));
		const fonts = read(`themes.${key}.fonts`, generationUrls(value.fonts, base, generation));
		if (css !== null && fonts !== null) themes.push(new ThemeFiles(name, css, fonts));
	}
	return new ThemeLibrary(themes);
};

const DERIVED_KEYS = new Set(['original', 'play', 'poster']);

/** 파생본 표의 한 줄. 원본은 해시이고, 재생용과 포스터는 해시이거나 null 이다. 모르는 열쇠가 있으면 틀린 줄이다 */
const readDerivedRow = (raw: unknown): DerivedOriginal | InvalidValue => {
	if (!isRecord(raw) || Object.keys(raw).some((key) => !DERIVED_KEYS.has(key))) return new InvalidValue();
	const original = MediaHash.parse(raw.original);
	const play = raw.play === null ? null : MediaHash.parse(raw.play);
	const poster = raw.poster === null ? null : MediaHash.parse(raw.poster);
	if (original instanceof InvalidValue || play instanceof InvalidValue || poster instanceof InvalidValue) return new InvalidValue();
	return new DerivedOriginal(original, play, poster);
};

/** 덱이 가리키는 원본마다 서버가 고른 파생본의 표. 목록이 아니거나 한 줄이라도 틀리면 그 칸을 틀린 칸으로 적는다 */
const readDerived = (wrong: FieldName[], raw: unknown): DerivedMedia => {
	const rows: DerivedOriginal[] = [];
	if (!Array.isArray(raw)) {
		wrong.push(FieldName.of('derived'));
		return new DerivedMedia(rows);
	}
	raw.forEach((item, at) => {
		const row = readDerivedRow(item);
		if (row instanceof InvalidValue) wrong.push(FieldName.of(`derived.${at}`));
		else rows.push(row);
	});
	return new DerivedMedia(rows);
};

/** 에이전트용 주소. 한 줄이라도 틀리면 통째로 틀린 값이다. 줄이 어긋나면 다른 슬라이드의 주소를 복사하게 된다 */
const readReferences = (raw: unknown): DeckReferences | InvalidValue => {
	if (!isRecord(raw) || !Array.isArray(raw.slides) || Object.keys(raw).some((key) => key !== 'deck' && key !== 'slides' && key !== 'sourceStops' && key !== 'fallbackStops')) return new InvalidValue();
	const deck = ReferenceLine.parse(raw.deck);
	if (deck instanceof InvalidValue) return deck;
	const slides: SlideReference[] = [];
	for (const item of raw.slides) {
		if (!isRecord(item) || Object.keys(item).some((key) => key !== 'line' && key !== 'edit')) return new InvalidValue();
		const line = ReferenceLine.parse(item.line);
		const edit = HubPath.parse(item.edit);
		if (line instanceof InvalidValue || edit instanceof InvalidValue) return new InvalidValue();
		slides.push(new SlideReference(line, edit));
	}
	const stops = 'sourceStops' in raw || 'fallbackStops' in raw ? SourceStops.parse(raw.sourceStops, raw.fallbackStops) : null;
	return stops instanceof InvalidValue ? stops : new DeckReferences(deck, slides, stops);
};

const REQUEST_KEYS = new Set(['url', 'deck', 'events', 'ask', 'pictures']);

/** 요청을 남기는 곳. 다른 덱에 남기지 않게 모든 칸이 맞아야 한다 */
const readRequests = (raw: unknown): SlideRequests | InvalidValue => {
	if (!isRecord(raw) || Object.keys(raw).some((key) => !REQUEST_KEYS.has(key))) return new InvalidValue();
	const url = HubPath.parse(raw.url);
	const deck = DeckId.parse(raw.deck);
	const events = HubPath.parse(raw.events);
	const pictures = 'pictures' in raw ? RequestPictures.parse(raw.pictures) : null;
	if (url instanceof InvalidValue || deck instanceof InvalidValue || events instanceof InvalidValue || pictures instanceof InvalidValue) return new InvalidValue();
	return typeof raw.ask === 'string' && raw.ask !== '' ? new SlideRequests(url, deck, events, Detail.of(raw.ask), pictures) : new InvalidValue();
};

const DECK_KEYS = ['deck', 'sceneMetas', 'generation', 'scenes', 'themes', 'derived'];
/** 덱 꼴에 있을 수 있는 열쇠. 발표 문서만 싣는다 */
const PRESENTER_KEY = 'presenter';
const REFERENCES_KEY = 'references';
const REQUESTS_KEY = 'requests';

/** 덱 꼴. 덱과 장면 메타 목록은 객체인지만 본다(펴는 일은 timeline 이 한다). base 가 없으면 장면·테마 주소를 읽지 못한다 */
const readBootDeck = (wrong: FieldName[], raw: Record<string, unknown>, base: string | undefined): BootDeck | null => {
	const before = wrong.length;
	for (const key of DECK_KEYS) if (!(key in raw)) wrong.push(FieldName.of(key));
	if (wrong.length > before) return null;
	const read = field(wrong);
	const deck = isRecord(raw.deck) ? raw.deck : read('deck', new InvalidValue());
	const sceneMetas = isRecord(raw.sceneMetas) ? raw.sceneMetas : read('sceneMetas', new InvalidValue());
	const generation = read('generation', GenerationName.parse(raw.generation));
	const derived = readDerived(wrong, raw.derived);
	const input = 'input' in raw ? read('input', DeckInput.parse(raw.input)) : null;
	const screen = 'screen' in raw ? read('screen', DeckScreen.parse(raw.screen)) : null;
	const presenter = PRESENTER_KEY in raw ? read(PRESENTER_KEY, HubPath.parse(raw.presenter)) : null;
	const references = REFERENCES_KEY in raw ? read(REFERENCES_KEY, readReferences(raw.references)) : null;
	const requests = REQUESTS_KEY in raw ? read(REQUESTS_KEY, readRequests(raw.requests)) : null;
	if (base === undefined) {
		wrong.push(FieldName.of('base'));
		return null;
	}
	const scenes = readScenes(wrong, raw.scenes, base, generation);
	const themes = readThemes(wrong, raw.themes, base, generation);
	if (deck === null || sceneMetas === null || generation === null || wrong.length > before) return null;
	return new BootDeck(new DeckSource(deck, sceneMetas), generation, scenes, themes, derived, presenter, input, screen, references, requests);
};

// ---------- 오류 꼴 ----------

const ISSUE_KEYS = new Set(['rule', 'path', 'message']);

const readIssue = (raw: unknown): DeckIssue | InvalidValue => {
	if (!isRecord(raw) || Object.keys(raw).some((key) => !ISSUE_KEYS.has(key))) return new InvalidValue();
	const rule = IssueRule.parse(raw.rule);
	const path = IssuePath.parse(raw.path);
	const message = typeof raw.message === 'string' ? Detail.of(raw.message) : new InvalidValue();
	if (rule instanceof InvalidValue || path instanceof InvalidValue || message instanceof InvalidValue) {
		return new InvalidValue();
	}
	return new DeckIssue(rule, path, message);
};

/** 오류 꼴의 errors. 하나 이상이고 항목은 모두 rule·path·message 글이다 */
const readUnopened = (raw: unknown): DeckUnopened | InvalidValue => {
	if (!Array.isArray(raw)) return new InvalidValue();
	const issues: DeckIssue[] = [];
	for (const item of raw) {
		const issue = readIssue(item);
		if (issue instanceof InvalidValue) return issue;
		issues.push(issue);
	}
	const [first, ...rest] = issues;
	return first === undefined ? new InvalidValue() : new DeckUnopened(first, rest);
};

// ---------- 부트 값 ----------

const MODE_NAMES = new Set(['embed', 'present', 'capture', 'presenter']);
const COMMON_KEYS = ['mode', 'fontTimeoutMs'];
/** 발표자 보기 문서의 덱 꼴의 열쇠(presenter-view 의 부트 값) */
const PRESENTER_DECK_KEYS = ['title', 'canvas', 'stops', 'frame', 'pictures', 'requestPictures', 'tag', 'screen'];

/** 모드마다 받는 열쇠. 덱을 싣는 모드는 errors 가 있으면 오류 꼴, 없으면 덱 꼴이다. 발표 문서의 덱 꼴만 presenter와 input, screen, references, requests를 더 받는다 */
const keysOf = (mode: unknown, raw: Record<string, unknown>): Set<string> => {
	if (mode === 'embed' || !MODE_NAMES.has(String(mode))) return new Set(COMMON_KEYS);
	if ('errors' in raw) return new Set([...COMMON_KEYS, 'errors']);
	if (mode === 'presenter') return new Set([...COMMON_KEYS, ...PRESENTER_DECK_KEYS]);
	return new Set(mode === 'present' ? [...COMMON_KEYS, ...DECK_KEYS, PRESENTER_KEY, 'input', 'screen', REFERENCES_KEY, REQUESTS_KEY] : [...COMMON_KEYS, ...DECK_KEYS]);
};

const deckMode = (name: DeckModeName, deck: BootDeck | DeckUnopened): PresentMode | CaptureMode =>
	name === 'present' ? new PresentMode(deck) : new CaptureMode(deck);

/**
 * 부트 값의 글. 없으면(null) embed 와 글꼴 한도 15초다. base 는 플레이어 문서의 주소이고, present·capture 의 덱 꼴에서
 * 장면·테마 주소가 이 주소와 출처가 같은지 본다(없으면 덱 꼴은 base 칸으로 거절한다).
 * 꼴이 틀리면 틀린 칸을 모두 담아 거절한다. 모르는 열쇠도 틀린 칸이다(잘못 적은 이름이 기본값 뒤로 숨지 않게).
 */
export function readBoot(text: string | null, base?: string): Boot | BootRejected {
	if (text === null) return new Boot(new EmbedMode(), FontTimeout.standard());
	const parsed = parseJson(text);
	if (parsed === null) return new BootRejected([FieldName.of('json')]);
	const raw = parsed.value;
	if (!isRecord(raw)) return new BootRejected([FieldName.of('boot')]);

	const wrong: FieldName[] = [];
	const modeName = raw.mode;
	const keys = keysOf(modeName, raw);
	for (const key of Object.keys(raw)) if (!keys.has(key)) wrong.push(FieldName.of(key));
	const timeout = 'fontTimeoutMs' in raw ? FontTimeout.parse(raw.fontTimeoutMs) : FontTimeout.standard();
	if (timeout instanceof InvalidValue) wrong.push(FieldName.of('fontTimeoutMs'));

	let mode: EmbedMode | PresentMode | CaptureMode | PresenterMode | null = null;
	if (modeName === 'embed') mode = new EmbedMode();
	else if (modeName === 'presenter') mode = new PresenterMode();
	else if (modeName === 'present' || modeName === 'capture') {
		const deck = 'errors' in raw ? field(wrong)('errors', readUnopened(raw.errors)) : readBootDeck(wrong, raw, base);
		mode = deck === null ? null : deckMode(modeName, deck);
	} else wrong.push(FieldName.of('mode'));

	if (mode === null || timeout instanceof InvalidValue || wrong.length > 0) return new BootRejected(wrong);
	return new Boot(mode, timeout);
}

/** 구운 HTML 에서 장면이 사용할 값과 발표자 보기가 따로 읽을 값. 매체 표의 각 항목은 해석기에서 읽는다. */
type BakedInput = {
	deck: BakedDeck;
	aliases: DerivedMedia;
	media: Record<string, unknown>;
	presenter: Record<string, unknown>;
	title: string;
};

/** 구운 덱의 부트 값에는 세대 주소가 없다. 모듈 표의 열쇠만 장면 이름으로 쓰며 별칭은 이 파일에 든 해시만 가리킨다. */
export function readBakedBoot(text: string, sceneIds: readonly string[]): BakedInput | BootRejected {
	const raw = parseJson(text)?.value;
	if (!isRecord(raw) || !isRecord(raw.data) || !isRecord(raw.media)) return new BootRejected([FieldName.of('ph-data')]);
	const { deck, sceneMetas, presenter, aliases } = raw.data;
	const wrong: FieldName[] = [];
	for (const key of Object.keys(raw)) if (key !== 'data' && key !== 'media') wrong.push(FieldName.of(key));
	for (const key of Object.keys(raw.data)) {
		if (!['deck', 'sceneMetas', 'presenter', 'aliases'].includes(key)) wrong.push(FieldName.of(key));
	}
	const theme = field(wrong)('deck.theme', ThemeName.parse(isRecord(deck) ? deck.theme : undefined));
	if (!isRecord(sceneMetas) || !Array.isArray(sceneMetas.scenes)) wrong.push(FieldName.of('sceneMetas'));
	if (!isRecord(presenter) || typeof presenter.title !== 'string' || presenter.title.trim() === '') wrong.push(FieldName.of('presenter.title'));
	const names: SceneName[] = [];
	for (const id of sceneIds) {
		const name = field(wrong)(`scenes.${id}`, SceneName.parse(id));
		if (name !== null) names.push(name);
	}
	const rows: DerivedOriginal[] = [];
	if (!isRecord(aliases)) wrong.push(FieldName.of('aliases'));
	else {
		for (const [from, to] of Object.entries(aliases)) {
			const original = MediaHash.parse(from);
			const selected = MediaHash.parse(to);
			if (original instanceof InvalidValue || selected instanceof InvalidValue || !Object.hasOwn(raw.media, selected.hex)) {
				wrong.push(FieldName.of(`aliases.${from}`));
			} else rows.push(new DerivedOriginal(original, selected, null));
		}
	}
	if (theme === null || !isRecord(presenter) || typeof presenter.title !== 'string' || wrong.length > 0) return new BootRejected(wrong);
	return {
		deck: new BakedDeck(new DeckSource(deck, sceneMetas), new BakedScenes(names), theme),
		aliases: new DerivedMedia(rows),
		media: raw.media,
		presenter,
		title: presenter.title
	};
}
