// 경계. 허브 화면과 플레이어가 주고받는 메시지, 장면 청크의 모듈, 구운 HTML 의 매체 표를 읽고 쓴다.
import type { Mount, SceneInput } from '@presentation-hub/scene-kit/core';
import * as v from 'valibot';
import { GenerationName } from './boot.values.ts';
import { EntryOnly, FromPrevious, PreviewClose, PreviewConnect, PreviewPlay, PreviewRequest, UnsavedFile } from './preview.model.ts';
import { BeatIndex, PreviewDocument, SegmentName } from './preview.values.ts';
import { InvalidCanvas, LogicalCanvas, MediaHash } from './canvas.values.ts';
import { DeckSource, FieldName, Fraction, KeyCode, StopIndex, ThemeName } from './deck.values.ts';
import {
	ChunkUrl,
	InvalidValue,
	LoadSeq,
	Mode,
	Phase,
	Progress,
	SceneName,
	SceneProps,
	SceneTime,
	Seed,
	UpdateRevision
} from './scene-input.values.ts';
import {
	DeckMessage,
	DeckRejected,
	DeckReplyTarget,
	FontsUnavailable,
	KeyPress,
	NoTheme,
	OtherMessage,
	SceneLibrary,
	ThemeChange,
	ThemeFiles,
	ThemeLibrary,
	ThemeUnavailable,
	type ThemeNotice
} from './deck.model.ts';
import { ChangeProgress, Load, LoadRejected, NoReplyTarget, ReplyTarget, SceneChunks, StageInput } from './load.model.ts';

// ---------- 꼴 ----------

/** 세대의 장면 청크와 구운 셸의 boot 가 받는 장면의 꼴 */
export type SceneModule = {
	mount: Mount;
	scene: unknown;
	configureMedia(resolver: (ref: string) => string): void;
};
/** 구운 셸의 boot(scenes) 인자. 열쇠는 장면 id 다 */
export type BootScenes = Record<string, SceneModule>;
/** 구운 HTML 의 ph-data.media. 열쇠는 매체의 sha256 이다 */
export type BakedMediaJson = Record<string, { url: string } | { type: string; base64: string }>;

/**
 * 허브 화면이 플레이어에 보내는 load(1단계). 장면 하나를 주어진 입력으로 올린다. theme 은 없어도 되는 칸이다. 있으면 그 테마를 걸고
 * 장면을 올리고(deck 의 테마와 같은 꼴: 테마 id, 테마 CSS 와 그 CSS 가 싣는 글꼴의 주소. 주소는 플레이어 문서와 출처가 같은
 * /g/<세대 id>/ 아래다), 없으면 테마 없이 올린다
 */
export type LoadMessageJson = {
	type: 'load';
	seq: number;
	scene: { id: string; js: string; css: string[] };
	input: SceneInput;
	beats?: number[];
	theme?: { id: string; css: string; fonts: string[] };
};

/**
 * 허브 화면이 플레이어에 보내는 deck. 덱(deck)과 세대의 장면 메타 목록(sceneMetas)은 timeline 의 꼴이고, 무대는 뜯어보지 않고
 * 덱을 펴는 함수에 넘긴다. scenes·themes 는 세대 목록의 것과 같은 꼴이고 주소는 플레이어 문서와 출처가 같은 /g/<세대 id>/ 아래다.
 * at 은 그릴 정지 자리 번호(0부터)다. seq 는 load 와 같은 번호 공간이다
 */
export type DeckMessageJson = {
	type: 'deck';
	seq: number;
	deck: unknown;
	sceneMetas: unknown;
	scenes: Record<string, { js: string; css: string[] }>;
	themes: Record<string, { css: string; fonts: string[] }>;
	at: number;
};

/** 허브 화면이 덮개에서 받은 키. 지금 덱의 정지 자리를 건너뛴다 */
export type KeyMessageJson = { type: 'key'; code: string; shiftKey: boolean };

/** 지금 그린 자리의 테마를 바꿔 건다(테마 범위 시험용) */
export type ThemeMessageJson = { type: 'theme'; theme: string };

/** seq 는 올렸을 때의 번호, revision 은 그 장면 안에서만 증가하는 갱신 번호다. */
export type ProgressMessageJson = { type: 'progress'; seq: number; scene: string; revision: number; progress: number };

/** 허브 화면이 플레이어에 보내는 메시지 */
export type HubMessageJson = PreviewMessageJson | LoadMessageJson | ProgressMessageJson | DeckMessageJson | KeyMessageJson | ThemeMessageJson;

/** 들어오는 구간의 실제 전환. 이동마다 한 번 보내며 정지 자리 도착이나 준비 실패의 답과 구분한다. */
export type TransitionJson = {
	type: 'transition';
	seq: number;
	move: number;
	segment: string;
	requested: 'morph' | 'continue';
	actual: 'morph' | 'continue' | 'crossfade';
	matched: string[];
	excluded: { name: string; reason: string }[];
	reason: string | null;
};

/**
 * 플레이어가 허브 화면에 보내는 답. mounted·failed 는 load 의 답이고 updated·update-failed 는 progress 의 답이다. 나머지는 deck 과, 지금 덱에 대한
 * key·theme 의 답이고 seq 는 지금 덱의 번호다. 테마를 실은 load 에도 theme-unavailable·font-unavailable 이 그 load 의 번호로
 * 오고, 그 load 의 끝 답(mounted·failed)보다 먼저 온다.
 * - stop: 정지 자리 at 을 테마와 함께 다 그렸다(테마 스타일이 읽히고, 글꼴을 한도까지 기다리고, 장면의 ready 가 끝났다).
 * - theme-unavailable: 고른 테마(theme)를 걸지 못해 default(그것도 없으면 테마 없이)로 그린다.
 * - font-unavailable: 건 테마(theme)의 글꼴 파일(fonts, 절대 주소) 가운데 한도 안에 받지 못한 것. 그 테마의 다음 글꼴 가족으로 그린다.
 *   두 알림은 그 자리의 stop 보다 먼저 오고, 그 뒤에도 그리기는 이어진다.
 * - deck-rejected: deck 을 받지 못했거나(칸이 틀림, 덱을 펴지 못함, 정지 자리가 하나도 없음, at 이 덱 밖) 받은 덱을 더 재생하지
 *   못한다(재생이 사건을 받지 못하고 던짐, 재생이 낸 값이 맞지 않음). 지금 덱은 없어진다. 그 뒤의 key·theme 은 버린다.
 * - stop-failed: 덱은 받았지만 정지 자리 at 의 준비됨이 실패했다(장면을 불러오거나 올리지 못함, 테마를 걸다 던짐, 기준 입력을
 *   만들다 던짐, 장면의 그리기 약속이 거절됨, 한도 안에 끝나지 않음). 그 자리의 화면은 그려져 있을 수 있다(숨겨 미리 띄운 앞뒤
 *   구간의 실패, 그린 뒤의 시간 넘김). 지금 덱은 그대로다.
 */
export type PlayerReplyJson =
	| PreviewReplyJson
	| { type: 'updated'; seq: number; scene: string; revision: number }
	| { type: 'update-failed'; seq: number; scene: string; revision: number; message: string }
	| TransitionJson
	| { type: 'mounted'; seq: number; scene: string }
	| { type: 'failed'; seq: number; scene: string; message: string }
	| { type: 'stop'; seq: number; at: number }
	| { type: 'theme-unavailable'; seq: number; theme: string }
	| { type: 'font-unavailable'; seq: number; theme: string; fonts: string[] }
	| { type: 'deck-rejected'; seq: number; message: string }
	| { type: 'stop-failed'; seq: number; at: number; message: string };

/**
 * 편집기는 덱이 바뀔 때만 input을 싣는다. load는 그때의 seq, 이후의 훑기는 그 덱 안의 절대 진행도다. files는 덱이 쓰지만 아직 저장하지
 * 않은 파일이고 열쇠는 매체 참조다
 */
export type PreviewTargetJson = { segment: string } & ({ beat: number } | { progress: number } | { t: number });
type PreviewAddress = { generation: string; seq: number };
type PreviewStamp = PreviewAddress & { document: string; load: number };
export type PreviewMessageJson =
	| (PreviewAddress & { type: 'preview-connect' })
	| (PreviewAddress & { type: 'preview-close'; document: string })
	| (PreviewStamp & {
			type: 'preview'; target: PreviewTargetJson;
			input?: Pick<DeckMessageJson, 'deck' | 'sceneMetas' | 'scenes' | 'themes'> & { files?: Record<string, Blob> };
		})
	/** 그 구간을 이어서 보인다. from 이 null 이면 앞 구간의 마지막 화면에서 넘어오는 것부터고, 그때만 도착(arrival)까지로 줄일 수 있다 */
	| (PreviewStamp & { type: 'preview-play'; segment: string; from: number | null; until: 'arrival' | 'end' });
export type PreviewLayoutJson = { batch: number; s: number; ox: number; oy: number; width: number; height: number; dpr: number };
export type PreviewResultJson = PreviewStamp & {
	type: 'preview-drawn'; segment: string; at: number; progress: number; time: number;
	warnings: { segment: string; message: string }[]; transition: TransitionJson | null; layout: PreviewLayoutJson;
};
/**
 * 지금 화면에서 걸지 못한 덧씌운 값. segment 는 구간의 번호이고 null 이면 덱의 type 이다. item 은 adjust 의 번호다. 테마에 없는 글꼴이면
 * font 에 그 이름을 적는다
 */
export type MissingValueJson = { link?: number; segment: number | null; item: number | null; font: string | null };
/** 편집기에 알리는 걸지 못한 값. 미리보기는 제외한 장을 빼고 번호를 매기므로 구간을 id 로 적는다 */
export type ShownMissingJson = Omit<MissingValueJson, 'segment'> & { segment: string | null };
export type PreviewReplyJson =
	| (PreviewAddress & { type: 'preview-ready'; document: string })
	| (PreviewStamp & { type: 'preview-failed'; message: string })
	| (PreviewStamp & { type: 'preview-layout'; layout: PreviewLayoutJson })
	/** 걸지 못한 덧씌운 값이 앞에 알린 것과 다르다(처음에는 빈 것으로 친다). 그대로면 다시 보내지 않으므로 받는 쪽은 마지막 것을 지금 상태로 본다 */
	| (PreviewStamp & { type: 'values-missing'; missing: ShownMissingJson[] })
	/** 이어서 보이는 동안 지금 그린 자리. 프레임마다 보낸다 */
	| (PreviewStamp & { type: 'preview-playing'; place: PreviewTargetJson })
	/** 끝까지 보이고 그 자리에 섰다 */
	| (PreviewStamp & { type: 'preview-played'; place: PreviewTargetJson })
	| PreviewResultJson;

export function previewStamp({ generation, document, seq, load }: PreviewRequest | PreviewPlay): PreviewStamp {
	return { generation: generation.text, document: document.text, seq: seq.value, load: load.value };
}

/** 편집기가 넘긴 저장 전 파일. 꼴이 틀리면 null이다. */
function readFiles(files: unknown): UnsavedFile[] | null {
	if (files === undefined) return [];
	if (!isRecord(files)) return null;
	const read: UnsavedFile[] = [];
	for (const [ref, file] of Object.entries(files)) {
		const media = MediaHash.parseRef(ref);
		if (media instanceof InvalidValue || !(file instanceof Blob)) return null;
		read.push(new UnsavedFile(media, file));
	}
	return read;
}

/** 기존 deck은 플레이어 파일이 같은 세대 사이에서 문서를 재사용한다. 편집기는 문서와 모든 파일의 세대도 고정한다. */
function readPreview(data: Record<string, unknown>, base: string): PreviewConnect | PreviewClose | PreviewRequest | PreviewPlay | OtherMessage {
	const generation = GenerationName.parse(data.generation);
	const seq = LoadSeq.parse(data.seq);
	const player = ChunkUrl.parse(base, base);
	if (generation instanceof InvalidValue || seq instanceof InvalidValue || !seq.value || player instanceof InvalidValue) return new OtherMessage();
	const here = (url: ChunkUrl) => new URL(url.href).pathname.startsWith(generation.folder());
	if (!here(player)) return new OtherMessage();
	if (data.type === 'preview-connect') return new PreviewConnect(seq, generation);
	const document = PreviewDocument.parse(data.document);
	if (document instanceof InvalidValue) return new OtherMessage();
	if (data.type === 'preview-close') return new PreviewClose(seq, document);
	const load = LoadSeq.parse(data.load);
	if (load instanceof InvalidValue || !load.value || load.value > seq.value) return new OtherMessage();
	if (data.type === 'preview-play') {
		const { from, until } = data;
		const segment = SegmentName.parse(data.segment);
		const entry = from === null && until === 'arrival';
		const part = entry ? new EntryOnly() : from === null ? new FromPrevious() : Progress.parse(from);
		if (segment instanceof InvalidValue || part instanceof InvalidValue || (!entry && until !== 'end') || !seq.isAfter(load)) return new OtherMessage();
		return new PreviewPlay(seq, generation, document, load, segment, part);
	}
	const target = data.target;
	if (!isRecord(target) || Object.keys(target).length !== 2) return new OtherMessage();
	const segment = SegmentName.parse(target.segment);
	const position = 'beat' in target ? BeatIndex.parse(target.beat)
		: 'progress' in target ? Progress.parse(target.progress) : Fraction.parse(target.t);
	if (segment instanceof InvalidValue || position instanceof InvalidValue) return new OtherMessage();
	if (data.input === undefined && seq.isAfter(load)) return new PreviewRequest(seq, generation, document, load, segment, position, null);
	if (!isRecord(data.input) || load.value !== seq.value) return new OtherMessage();
	const files = readFiles(data.input.files);
	if (!files) return new OtherMessage();
	const input = readDeckMessage({ ...data.input, seq: seq.value, at: 0 }, base);
	if (input instanceof DeckRejected || !(input.scenes instanceof SceneLibrary) || !(input.themes instanceof ThemeLibrary)) return new OtherMessage();
	if (!input.scenes.scenes.every((scene) => here(scene.js) && scene.css.every(here)) ||
		!input.themes.themes.every((theme) => here(theme.css) && theme.fonts.every(here))) return new OtherMessage();
	return new PreviewRequest(seq, generation, document, load, segment, position, input, files);
}

// ---------- load 읽기 ----------

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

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

const readCanvas = (raw: unknown): LogicalCanvas | InvalidValue => {
	if (!isRecord(raw)) return new InvalidValue();
	const canvas = LogicalCanvas.parse(raw.width, raw.height);
	return canvas instanceof InvalidCanvas ? new InvalidValue() : canvas;
};

/** 세대 파일 주소의 목록(장면의 CSS, 테마의 글꼴). 하나라도 틀리면 목록 전체가 틀린 칸이다 */
const readUrls = (raw: unknown, base: string): ChunkUrl[] | InvalidValue => {
	if (!Array.isArray(raw)) return new InvalidValue();
	const urls: ChunkUrl[] = [];
	for (const item of raw) {
		const url = ChunkUrl.parse(item, base);
		if (url instanceof InvalidValue) return url;
		urls.push(url);
	}
	return urls;
};

/**
 * load 의 theme 칸. 없으면 테마 없이 올린다. 있으면 deck 의 테마 하나와 같은 잣대로 읽는다(테마 id, 같은 출처의 /g/<세대 id>/ 아래인
 * CSS·글꼴 주소). 표가 아니면 칸 전체가, 읽지 못한 칸은 그 칸이 틀린 칸이다
 */
const readLoadTheme = (wrong: FieldName[], raw: unknown, base: string): ThemeFiles | NoTheme | null => {
	if (raw === undefined) return new NoTheme();
	if (!isRecord(raw)) {
		wrong.push(FieldName.of('theme'));
		return null;
	}
	const read = field(wrong);
	const name = read('theme.id', ThemeName.parse(raw.id));
	const css = read('theme.css', ChunkUrl.parse(raw.css, base));
	const fonts = read('theme.fonts', readUrls(raw.fonts, base));
	return name !== null && css !== null && fonts !== null ? new ThemeFiles(name, css, fonts) : null;
};

/** 도착은 0으로 따로 둔다. 기본 멈춤점은 비어 있거나 1까지 단조 증가한다. */
function readBeats(raw: unknown): Progress[] | InvalidValue {
	if (!Array.isArray(raw)) return new InvalidValue();
	const beats: Progress[] = [];
	let previous = 0;
	for (const value of raw) {
		const beat = Progress.parse(value);
		if (beat instanceof InvalidValue || beat.value <= previous) return new InvalidValue();
		beats.push(beat);
		previous = beat.value;
	}
	return beats.length === 0 || previous === 1 ? beats : new InvalidValue();
}

/**
 * 허브 화면이 보낸 load. base 는 플레이어 문서의 주소다. 장면·테마 주소가 그 문서와 출처가 같고 /g/<세대 id>/ 아래가 아니면
 * 거절한다. 거절은 틀린 칸을 모두 담고, 번호와 장면을 읽었으면 답할 곳을 함께 담는다.
 */
export function readLoad(data: unknown, base: string): Load | LoadRejected {
	if (!isRecord(data) || data.type !== 'load') return new LoadRejected([FieldName.of('type')], new NoReplyTarget());
	const wrong: FieldName[] = [];
	const read = field(wrong);

	const seq = read('seq', LoadSeq.parse(data.seq));
	const scene = isRecord(data.scene) ? data.scene : null;
	if (scene === null) wrong.push(FieldName.of('scene'));
	const name = scene === null ? null : read('scene.id', SceneName.parse(scene.id));
	const js = scene === null ? null : read('scene.js', ChunkUrl.parse(scene.js, base));
	const css = scene === null ? null : read('scene.css', readUrls(scene.css, base));

	const input = isRecord(data.input) ? data.input : null;
	if (input === null) wrong.push(FieldName.of('input'));
	const progress = input === null ? null : read('input.progress', Progress.parse(input.progress));
	const time = input === null ? null : read('input.time', SceneTime.parse(input.time));
	const props = input === null ? null : read('input.props', SceneProps.parse(input.props));
	const phase = input === null ? null : read('input.phase', Phase.parse(input.phase));
	const mode = input === null ? null : read('input.mode', Mode.parse(input.mode));
	const seed = input === null ? null : read('input.seed', Seed.parse(input.seed));
	const canvas = input === null ? null : read('input.canvas', readCanvas(input.canvas));
	const theme = readLoadTheme(wrong, data.theme, base);
	const beats = data.beats === undefined ? null : read('beats', readBeats(data.beats));

	if (
		seq !== null && name !== null && js !== null && css !== null &&
		progress !== null && time !== null && props !== null && phase !== null && mode !== null && seed !== null && canvas !== null &&
		theme !== null && (beats !== null || data.beats === undefined)
	) {
		return new Load(
			seq,
			new SceneChunks(name, js, css),
			new StageInput(progress, time, props, phase, mode, seed, canvas),
			theme, beats
		);
	}
	const replyTo = seq !== null && name !== null ? new ReplyTarget(seq, name) : new NoReplyTarget();
	return new LoadRejected(wrong, replyTo);
}

// ---------- deck·key·theme 읽기 ----------

/** 열쇠가 id 인 표. 표가 아니면 칸 이름을 wrong 에 더하고 빈 목록이다 */
const entriesOf = (wrong: FieldName[], name: string, raw: unknown): [string, unknown][] => {
	if (!isRecord(raw)) {
		wrong.push(FieldName.of(name));
		return [];
	}
	return Object.entries(raw);
};

const readScenes = (wrong: FieldName[], raw: unknown, base: string): SceneLibrary => {
	const read = field(wrong);
	const scenes: SceneChunks[] = [];
	for (const [key, value] of entriesOf(wrong, 'scenes', raw)) {
		const name = SceneName.parse(key);
		if (name instanceof InvalidValue || !isRecord(value)) {
			wrong.push(FieldName.of(`scenes.${key}`));
			continue;
		}
		const js = read(`scenes.${key}.js`, ChunkUrl.parse(value.js, base));
		const css = read(`scenes.${key}.css`, readUrls(value.css, base));
		if (js !== null && css !== null) scenes.push(new SceneChunks(name, js, css));
	}
	return new SceneLibrary(scenes);
};

const readThemes = (wrong: FieldName[], raw: unknown, base: string): ThemeLibrary => {
	const read = field(wrong);
	const themes: ThemeFiles[] = [];
	for (const [key, value] of entriesOf(wrong, 'themes', raw)) {
		const name = ThemeName.parse(key);
		if (name instanceof InvalidValue || !isRecord(value)) {
			wrong.push(FieldName.of(`themes.${key}`));
			continue;
		}
		const css = read(`themes.${key}.css`, ChunkUrl.parse(value.css, base));
		const fonts = read(`themes.${key}.fonts`, readUrls(value.fonts, base));
		if (css !== null && fonts !== null) themes.push(new ThemeFiles(name, css, fonts));
	}
	return new ThemeLibrary(themes);
};

/**
 * 허브 화면이 보낸 deck. 장면·테마·글꼴 주소는 load 의 장면 주소와 같은 규칙이다(같은 출처, /g/<세대 id>/ 아래).
 * deck 과 sceneMetas 는 뜯어보지 않는다. 거절은 틀린 칸을 모두 담고, 번호를 읽었으면 답할 곳을 함께 담는다.
 */
function readDeckMessage(data: Record<string, unknown>, base: string): DeckMessage | DeckRejected {
	const wrong: FieldName[] = [];
	const read = field(wrong);
	const seq = read('seq', LoadSeq.parse(data.seq));
	const scenes = readScenes(wrong, data.scenes, base);
	const themes = readThemes(wrong, data.themes, base);
	const at = read('at', StopIndex.parse(data.at));
	if (seq !== null && at !== null && wrong.length === 0) {
		return new DeckMessage(seq, new DeckSource(data.deck, data.sceneMetas), scenes, themes, at);
	}
	return new DeckRejected(wrong, seq === null ? new NoReplyTarget() : new DeckReplyTarget(seq));
}

/**
 * 플레이어가 key 메시지에서 읽는 키(물리 키 code, 설계 6.5절). 키가 무엇을 할지는 재생(keyCommand)이 정한다. 허브 화면의 덮개가
 * 넘기는 키와 같은지, 재생이 이 키를 모두 사건으로 읽는지는 계약 시험이 본다
 */
export const PLAYER_KEYS: readonly string[] = ['ArrowRight', 'ArrowDown', 'Space', 'PageDown', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End'];

/** key 의 code 를 키 누름으로 읽는다. shiftKey 는 꼴만 본다. 모르는 code 와 틀린 꼴은 버린다 */
function readKey(data: Record<string, unknown>): KeyPress | OtherMessage {
	if (typeof data.code !== 'string' || typeof data.shiftKey !== 'boolean') return new OtherMessage();
	return PLAYER_KEYS.includes(data.code) ? new KeyPress(KeyCode.of(data.code)) : new OtherMessage();
}

function readThemeChange(data: Record<string, unknown>): ThemeChange | OtherMessage {
	const theme = ThemeName.parse(data.theme);
	return theme instanceof InvalidValue ? new OtherMessage() : new ThemeChange(theme);
}

/** 맞지 않는 갱신은 현재 장면이나 새 load 를 취소하지 않고 버린다. */
function readProgress(data: Record<string, unknown>): ChangeProgress | OtherMessage {
	const seq = LoadSeq.parse(data.seq);
	const scene = SceneName.parse(data.scene);
	const revision = UpdateRevision.parse(data.revision);
	const progress = Progress.parse(data.progress);
	if (seq instanceof InvalidValue || scene instanceof InvalidValue ||
		revision instanceof InvalidValue || progress instanceof InvalidValue) return new OtherMessage();
	return new ChangeProgress(new ReplyTarget(seq, scene), revision, progress);
}

/** 허브 화면이 보낸 메시지를 type 으로 갈라 읽는다. 모르는 type 은 할 일이 없다(플레이어 자신의 답 등) */
export function readHubMessage(
	data: unknown,
	base: string
): PreviewConnect | PreviewClose | PreviewRequest | PreviewPlay | Load | LoadRejected | ChangeProgress | DeckMessage | DeckRejected | KeyPress | ThemeChange | OtherMessage {
	if (!isRecord(data)) return new OtherMessage();
	if (data.type === 'preview-connect' || data.type === 'preview-close' || data.type === 'preview' || data.type === 'preview-play') return readPreview(data, base);
	if (data.type === 'load') return readLoad(data, base);
	if (data.type === 'progress') return readProgress(data);
	if (data.type === 'deck') return readDeckMessage(data, base);
	if (data.type === 'key') return readKey(data);
	if (data.type === 'theme') return readThemeChange(data);
	return new OtherMessage();
}

// ---------- 장면에 넘기는 입력 ----------

export function sceneInputJson(input: StageInput, marks?: SceneInput['marks']): SceneInput {
	return {
		...(marks && { marks }),
		progress: input.progress.value,
		time: input.time.seconds,
		props: input.props.entries,
		phase: input.phase.name,
		mode: input.mode.name,
		seed: input.seed.value,
		canvas: { width: input.canvas.width, height: input.canvas.height }
	};
}

// ---------- 답 ----------

/** 갱신을 청한 올림 번호와 순번을 성공과 실패 모두에 붙인다. */
export function progressReply(change: ChangeProgress, failure?: string): PlayerReplyJson {
	const target = { seq: change.target.seq.value, scene: change.target.scene.text, revision: change.revision.value };
	return failure === undefined ? { type: 'updated', ...target } : { type: 'update-failed', ...target, message: failure };
}

export function mountedJson(target: ReplyTarget): PlayerReplyJson {
	return { type: 'mounted', seq: target.seq.value, scene: target.scene.text };
}

export function failedJson(target: ReplyTarget, message: string): PlayerReplyJson {
	return { type: 'failed', seq: target.seq.value, scene: target.scene.text, message };
}

export function rejectionMessage(rejected: LoadRejected): string {
	return `load 메시지의 칸이 맞지 않다: ${rejected.fields.map((f) => f.text).join(', ')}`;
}

export function stopJson(seq: LoadSeq, at: StopIndex): PlayerReplyJson {
	return { type: 'stop', seq: seq.value, at: at.value };
}

export function noticeJson(seq: LoadSeq, notice: ThemeNotice): PlayerReplyJson {
	if (notice instanceof ThemeUnavailable) return { type: 'theme-unavailable', seq: seq.value, theme: notice.requested.text };
	if (notice instanceof FontsUnavailable) {
		return { type: 'font-unavailable', seq: seq.value, theme: notice.theme.text, fonts: notice.fonts.map((f) => f.href) };
	}
	const unreachable: never = notice;
	return unreachable;
}

export function deckRejectedJson(seq: LoadSeq, message: string): PlayerReplyJson {
	return { type: 'deck-rejected', seq: seq.value, message };
}

export function stopFailedJson(seq: LoadSeq, at: StopIndex, message: string): PlayerReplyJson {
	return { type: 'stop-failed', seq: seq.value, at: at.value, message };
}

export function deckRejectionMessage(rejected: DeckRejected): string {
	return `deck 메시지의 칸이 맞지 않다: ${rejected.fields.map((f) => f.text).join(', ')}`;
}

/** 던져진 값에서 화면에 적을 까닭 */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return typeof error === 'string' ? error : '알 수 없는 오류';
}

// ---------- 장면 청크 ----------

const isMount = (value: unknown): value is Mount => typeof value === 'function';
const isConfigure = (value: unknown): value is SceneModule['configureMedia'] => typeof value === 'function';

/** import() 한 장면 청크. mount 와 configureMedia 가 함수가 아니면 null 이다. */
export function readSceneModule(value: unknown): SceneModule | null {
	if (typeof value !== 'object' || value === null) return null;
	if (!('mount' in value) || !isMount(value.mount)) return null;
	if (!('configureMedia' in value) || !isConfigure(value.configureMedia)) return null;
	return { mount: value.mount, scene: 'scene' in value ? value.scene : null, configureMedia: value.configureMedia };
}

/**
 * 장면 청크가 내보낸 scene 의 id. 없거나 글이 아니면 null 이다. 정적 검사는 defineScene 의 id 만 보므로, 플레이어는 이 값이
 * 불러온 장면과 같은지 다시 본다(선언 뒤에 scene.id 를 바꾼 청크).
 */
export function sceneIdOfModule(module: SceneModule): string | null {
	const scene = module.scene;
	if (typeof scene !== 'object' || scene === null || !('id' in scene)) return null;
	return typeof scene.id === 'string' ? scene.id : null;
}

// ---------- 구운 HTML 의 매체 표 ----------

const BakedEntry = v.union([
	v.strictObject({ url: v.pipe(v.string(), v.minLength(1)) }),
	v.strictObject({ type: v.pipe(v.string(), v.minLength(1)), base64: v.string() })
]);
const BakedTable = v.record(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)), BakedEntry);

/** 구운 HTML 의 매체 표를 해시마다 읽는다. 꼴이 맞지 않으면 null 이다. 바이트는 처음 쓸 때 푼다. */
export function readBakedMedia(table: unknown): Map<string, BakedMediaJson[string]> | null {
	const result = v.safeParse(BakedTable, table);
	if (!result.success) return null;
	const entries = new Map(Object.entries(result.output));
	for (const [hash, entry] of entries) {
		if (!('url' in entry) || entry.url.startsWith('data:')) continue;
		const side = /^media\/([0-9a-f]{64})\.[a-z0-9]+$/.exec(entry.url);
		if (side?.[1] !== hash) return null;
	}
	return entries;
}

/** 장면이 넘긴 media:<sha256> 의 해시. 꼴이 맞지 않으면 던진다(장면의 mount 가 그 까닭으로 실패한다). */
export function mediaHashOf(ref: string): string {
	const hash = MediaHash.parseRef(ref);
	if (hash instanceof InvalidValue) throw new Error(`매체 참조 꼴이 맞지 않는다: ${ref}`);
	return hash.hex;
}
