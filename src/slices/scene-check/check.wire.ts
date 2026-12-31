// 경계. 세대의 목록에서 그려 볼 장면을 읽고, 미리보기로 한 구간짜리 덱을 만들고, 찾은 것을 결과 JSON 으로 쓴다.
// 이 파일은 ports.ts 를 import할 수 없으므로(.wire.ts 의 역할) 덱을 펴는 함수와 주고받는 꼴을 여기 다시 적는다. 이 꼴이 포트의
// 꼴에 들어맞는지는 run.server.ts 의 타입 검사가 본다.
import {
	CanvasOverflow,
	Checked,
	Jumped,
	NotDrawable,
	ObjectsMisnamed,
	PathMismatch,
	PreviewMediaMissing,
	PreviewMediaUnreadable,
	RenderFailed,
	Returned,
	Revisited,
	RewindMismatch,
	Rewound,
	ScreensDiffer,
	Skipped,
	Walked,
	type Finding,
	type Mismatch,
	type SceneResult
} from './check.model.ts';
import { Detail, InvalidValue, MediaHash, Progress, SceneName, ThemeName, type Canvas } from './check.values.ts';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type FieldJson =
	| { kind: 'text'; label: string; description: string | null; emphasis?: true }
	| { kind: 'media'; label: string; description: string | null; pixels: boolean }
	| { kind: 'list'; description: string | null; item: FieldJson }
	| { kind: 'beat'; label: string; description: string | null }
	| { kind: 'variant'; label: string; description: string | null; tag: string; cases: Record<string, Record<string, FieldJson>> }
	| {
		kind: 'number'; label: string; description: string | null; unit: string | null;
		min: number | null; max: number | null; step: number | null;
	}
	| { kind: 'boolean'; label: string; description: string | null }
	| { kind: 'color'; label: string; description: string | null; options: string[] }
	| { kind: 'select'; label: string; description: string | null; options: string[] };

type SceneMetaJson = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	fields: Record<string, FieldJson>;
	anchors: string[];
	beats: number[] | null;
	beatDur: number;
	continuable: boolean;
	variantOf: string | null;
};

/** 세대의 목록(manifest.json). 장면의 preview 는 preview.json 의 값이고, 미리보기가 없는 장면은 null 이다 */
export type ManifestJson = {
	id: string;
	player: { html: string; js: string; css: string[] };
	scenes: Record<string, { js: string; css: string[]; preview: Json; meta: { [key: string]: Json } }>;
	themes: Record<string, { css: string; fonts: string[] }>;
	/** 그림을 정하는 것의 서명: 허브의 묶는 코드(bake), 테마, 플레이어와 장면의 코드. 빌더가 방금 묶은 세대에만 있다 */
	drawing?: { bake: string; themes: [string, string][]; player: string; scenes: [string, string][] };
};

/**
 * 그려 본 결과. failures 는 찾은 것마다 장면, 규칙 이름(render-failed, rewind-mismatch, path-mismatch, canvas-overflow, object-name,
 * preview-media-missing), 캔버스(1280x720 이나 1280x800. 캔버스와 무관하면 null), 한국어 글, 남긴 화면의 경로(없으면 null)다.
 * skipped 는 미리보기가 없어 그려 보지 않은 장면이다
 */
export type SceneCheckJson = {
	ok: boolean;
	failures: { scene: string; rule: string; canvas: string | null; message: string; image: string | null }[];
	skipped: string[];
};

/** 한 구간짜리 덱. 지금 판의 deck.json 꼴이다 */
export type DeckJson = {
	v: 1;
	id: string;
	title: string;
	canvas: { w: 1280; h: 720 | 800 };
	theme: string;
	segments: { id: string; scene: string; sceneVersion: number; seed: number; props: { [key: string]: Json }; beats: { at: number }[] }[];
};

/** 미리보기의 복사본에만 검사 자리 번호를 붙인다. 매체 경로는 선택한 갈래에서만 모은다. */
export type Drawable = {
	readonly scene: SceneName;
	readonly meta: SceneMetaJson;
	readonly props: { [key: string]: Json };
	readonly progress: number[];
	readonly media: { where: string; value: Json }[];
};

// ---------- 장면 메타의 꼴 ----------

const isText = (raw: Json): raw is string => typeof raw === 'string';
const isNumber = (raw: Json): raw is number => typeof raw === 'number';
const isRecord = (raw: Json): raw is { [key: string]: Json } => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isTexts = (raw: Json): raw is string[] => Array.isArray(raw) && raw.every(isText);
const isNumbers = (raw: Json): raw is number[] => Array.isArray(raw) && raw.every(isNumber);
const has = <T extends Json>(raw: Json | undefined, is: (raw: Json) => raw is T): raw is T => raw !== undefined && is(raw);
const hasOrNull = <T extends Json>(raw: Json | undefined, is: (raw: Json) => raw is T): raw is T | null =>
	raw === null || has(raw, is);

/** 장면이 선언한 칸 하나의 꼴(종류마다 받는 열쇠와 그 타입). 값의 범위는 덱을 펴는 함수가 엄격하게 본다 */
function isField(raw: Json): raw is FieldJson {
	if (!isRecord(raw) || !hasOrNull(raw.description, isText)) return false;
	const label = has(raw.label, isText);
	if (raw.kind === 'text') return label && (raw.emphasis === undefined || raw.emphasis === true);
	if (raw.kind === 'media') return label && typeof raw.pixels === 'boolean';
	if (raw.kind === 'list') return has(raw.item, isField);
	if (raw.kind === 'beat' || raw.kind === 'boolean') return label && raw.label !== '' && Object.keys(raw).length === 3;
	if (raw.kind === 'variant') {
		const { tag, cases } = raw;
		return label && raw.label !== '' && Object.keys(raw).length === 5 &&
			typeof tag === 'string' && tag !== '' && tag !== '__proto__' &&
			has(cases, isRecord) && Object.keys(cases).length > 0 &&
			Object.entries(cases).every(([key, fields]) =>
				key !== '' && key !== '__proto__' && isRecord(fields) && !Object.hasOwn(fields, tag) &&
				Object.entries(fields).every(([name, field]) => name !== '__proto__' && isField(field))
			);
	}
	if (raw.kind === 'number') {
		return label && hasOrNull(raw.unit, isText) && hasOrNull(raw.min, isNumber) && hasOrNull(raw.max, isNumber) && hasOrNull(raw.step, isNumber);
	}
	if (raw.kind === 'color' || raw.kind === 'select') return label && has(raw.options, isTexts);
	return false;
}

const isSceneMeta = (raw: Json): raw is SceneMetaJson =>
	isRecord(raw) &&
	has(raw.id, isText) &&
	has(raw.version, isNumber) &&
	has(raw.name, isText) &&
	(raw.kind === 'continuous' || raw.kind === 'slide') &&
	has(raw.fields, isRecord) &&
	Object.values(raw.fields).every(isField) &&
	has(raw.anchors, isTexts) &&
	hasOrNull(raw.beats, isNumbers) &&
	has(raw.beatDur, isNumber) &&
	typeof raw.continuable === 'boolean' &&
	hasOrNull(raw.variantOf, isText);

/** 덱을 펼 때 넘길 장면 메타 목록. 꼴이 맞지 않는 메타는 뺀다(그 장면을 그리려 하면 readScene 이 까닭을 적는다) */
export function sceneMetasOf(manifest: ManifestJson): { scenes: SceneMetaJson[] } {
	return { scenes: Object.values(manifest.scenes).flatMap((scene) => (isSceneMeta(scene.meta) ? [scene.meta] : [])) };
}

// ---------- 그려 볼 장면 ----------

const notDrawable = (scene: SceneName, what: string): Checked => new Checked(scene, [new NotDrawable(Detail.of(what))]);

const wrongValue = (where: string, expected: string, value: Json): string =>
	`미리보기의 칸 ${where} 의 값이 장면의 선언(${expected})과 맞지 않다: ${JSON.stringify(value)}`;

const numberRange = (field: { min: number | null; max: number | null }): string =>
	field.min === null && field.max === null ? '수' : `수, ${field.min ?? ''}~${field.max ?? ''}`;

/**
 * 선택한 갈래를 따라 미리보기의 칸을 검사한다. 등장 번호의 범위는 검사하기 위해 끼워 넣은 자리와 무관하다.
 * 검사 덱도 보통 덱처럼 정지 자리 번호를 쓰므로, 기본 멈춤점이 가리키던 진행도에 맞춰 복사본의 번호를 다시 매긴다.
 */
function readPreview(scene: SceneName, meta: SceneMetaJson, preview: Record<string, Json>): Drawable | Checked {
	const problems: string[] = [];
	const media: Drawable['media'] = [];
	const defaults = [0, ...(meta.beats ?? [])];
	const steps = Progress.STEPS.map((step) => step.value);
	const merged = [...new Set([...steps, ...defaults])].sort((a, b) => a - b);
	const indices = new Map(merged.map((value, i) => [value, i]));
	let progress = steps;

	/** 판별 열쇠는 이미 검사했다. 선택한 갈래가 선언한 칸을 빠짐없이 한 번씩만 받는다. */
	function group(fields: Record<string, FieldJson>, raw: Record<string, Json>, prefix: string, tag?: string): Record<string, Json> {
		const result = { ...raw };
		for (const [name, field] of Object.entries(fields)) {
			const where = prefix + name;
			const value = Object.hasOwn(raw, name) ? raw[name] : undefined;
			if (value === undefined) problems.push(`미리보기에 장면이 선언한 칸 ${where} 이 없다. 선언한 칸은 모두 적는다`);
			else result[name] = visit(field, value, where);
		}
		for (const name of Object.keys(raw)) {
			if (name !== tag && !Object.hasOwn(fields, name)) problems.push(`미리보기의 열쇠 ${prefix}${name} 은 장면이 선언한 칸이 아니다`);
		}
		return result;
	}

	/** 매체의 참조 꼴과 실제 파일은 previewMedia 와 매체 확인이 본다. */
	function visit(field: FieldJson, value: Json, where: string): Json {
		if (field.kind === 'variant') {
			if (!isRecord(value)) problems.push(wrongValue(where, '객체', value));
			else {
				const key = Object.hasOwn(value, field.tag) ? value[field.tag] : undefined;
				const selected = typeof key === 'string' && Object.hasOwn(field.cases, key) ? field.cases[key] : undefined;
				if (selected) return group(selected, value, where + '.', field.tag);
				problems.push(wrongValue(where + '.' + field.tag, Object.keys(field.cases).join(', '), key ?? null));
			}
		} else if (field.kind === 'list') {
			if (Array.isArray(value)) return value.map((item, i) => visit(field.item, item, `${where}[${i}]`));
			problems.push(wrongValue(where, '목록', value));
		} else if (field.kind === 'beat') {
			const at = typeof value === 'number' && Number.isInteger(value) ? defaults[value] : undefined;
			if (at === undefined) problems.push(wrongValue(where, `정지 자리 번호 0~${defaults.length - 1}`, value));
			else {
				progress = merged;
				return indices.get(at) ?? value;
			}
		} else if (field.kind === 'media') {
			media.push({ where, value });
		} else if (field.kind === 'text') {
			if (typeof value !== 'string') problems.push(wrongValue(where, '글', value));
		} else if (field.kind === 'boolean') {
			if (typeof value !== 'boolean') problems.push(wrongValue(where, 'true 나 false', value));
		} else if (field.kind === 'number') {
			if (typeof value !== 'number' || !Number.isFinite(value) || (field.min !== null && value < field.min) || (field.max !== null && value > field.max)) {
				problems.push(wrongValue(where, numberRange(field), value));
			}
		} else if (typeof value !== 'string' || !field.options.includes(value)) {
			problems.push(wrongValue(where, `${field.options.join(', ')} 가운데 하나`, value));
		}
		return value;
	}

	const props = group(meta.fields, preview, '');
	if (problems.length) return new Checked(scene, problems.map((what) => new NotDrawable(Detail.of(what))));
	return { scene, meta, props, progress, media };
}

/**
 * 세대의 목록에서 장면 하나를 읽는다. 미리보기가 없으면 Skipped, 그릴 덱을 만들 수 없으면(세대에 없는 장면, 객체가 아닌
 * 미리보기, 꼴이 맞지 않는 메타, 칸 선언과 맞지 않는 미리보기) 그 까닭을 찾은 것으로 가진 Checked, 그 밖에는 그려 볼 장면이다
 */
export function readScene(manifest: ManifestJson, id: string): Drawable | Skipped | Checked {
	const scene = SceneName.of(id);
	const entry = Object.hasOwn(manifest.scenes, id) ? manifest.scenes[id] : undefined;
	if (entry === undefined) return notDrawable(scene, '세대에 이 장면이 없다');
	if (entry.preview === null) return new Skipped(scene);
	if (!isRecord(entry.preview)) return notDrawable(scene, '미리보기(preview.json)는 칸 이름을 열쇠로 둔 JSON 객체다');
	if (!isSceneMeta(entry.meta)) return notDrawable(scene, '세대의 목록에 적힌 장면 메타의 꼴이 맞지 않다');
	return readPreview(scene, entry.meta, entry.preview);
}

/** 같은 매체는 한 번만 센다. 참조가 아닌 값은 잘못된 칸마다 그 경로를 알린다. */
export function previewMedia(drawable: Drawable): (MediaHash | PreviewMediaUnreadable)[] {
	const seen = new Set<string>();
	const found: (MediaHash | PreviewMediaUnreadable)[] = [];
	for (const { where, value } of drawable.media) {
		const hash = typeof value === 'string' ? MediaHash.parseRef(value) : InvalidValue.of('글이 아니다');
		if (hash instanceof MediaHash) {
			if (!seen.has(hash.hex)) found.push(hash);
			seen.add(hash.hex);
		} else {
			found.push(new PreviewMediaUnreadable(
				Detail.of(`미리보기의 매체 칸 ${where} 의 값이 매체 참조(media:<sha256 64자>) 꼴이 아니다: ${JSON.stringify(value)}`)
			));
		}
	}
	return found;
}

// ---------- 한 구간짜리 덱 ----------

const DECK_ID = 'check-scenes';
const SEGMENT_ID = 'preview';
// 어느 테마에서나 같은 장면을 그리도록 seed를 고정한다.
const SEED = 1;

/** 검사할 진행도와 등장 칸이 쓰는 기본 멈춤점을 모두 담은 한 구간짜리 덱이다. */
export function deckOf(drawable: Drawable, canvas: Canvas, theme = ThemeName.DEFAULT.text): DeckJson {
	return {
		v: 1,
		id: DECK_ID,
		title: drawable.scene.text,
		canvas: { w: canvas.width, h: canvas.height },
		theme,
		segments: [
			{
				id: SEGMENT_ID,
				scene: drawable.scene.text,
				sceneVersion: drawable.meta.version,
				seed: SEED,
				props: drawable.props,
				beats: drawable.progress.slice(1).map((at) => ({ at }))
			}
		]
	};
}

/** 덱을 펴는 함수가 낸 것에서 검사가 읽는 칸: 편 덱의 정지 자리, 또는 거절 */
type ExpandedJson = { stops: { progress: number }[] } | { errors: { rule: string; path: string; message: string }[] };

/**
 * 편 덱이 찍을 수 없는 까닭. 펴지 못했으면 거절마다 한 줄이고, 정지 자리의 진행도가 찍을 진행도와 다르면 그것을 적는다.
 * 찍을 수 있으면 비어 있다
 */
export function expandProblems(expanded: ExpandedJson, steps = Progress.STEPS.map((step) => step.value)): Detail[] {
	if ('errors' in expanded) {
		return expanded.errors.map((e) => Detail.of(`덱을 펴지 못했다: [${e.rule}] ${e.path}: ${e.message}`));
	}
	const stops = expanded.stops.map((stop) => stop.progress);
	const same = stops.length === steps.length && stops.every((progress, at) => progress === steps[at]);
	return same ? [] : [Detail.of(`편 덱의 정지 자리가 찍을 진행도(${steps.join(', ')})와 다르다: ${stops.join(', ')}`)];
}

// ---------- 결과 ----------

type FailureJson = SceneCheckJson['failures'][number];

const mismatchRule = (mismatch: Mismatch): string => {
	if (mismatch instanceof RewindMismatch) return 'rewind-mismatch';
	if (mismatch instanceof PathMismatch) return 'path-mismatch';
	const unreachable: never = mismatch;
	return unreachable;
};

const REWIND_RULE = '장면은 같은 진행도에서 늘 같은 화면을 그린다';
const PATH_RULE = '화면은 지나온 길이 아니라 지금 진행도로만 정해진다';

/** 어긋난 화면이 닿은 길과 견준 기준을 말한다. 찍은 길(render.server.ts)이 화면마다 단 길을 그대로 읽는다 */
const mismatchMessage = (mismatch: Mismatch): string => {
	const at = `진행도 ${mismatch.shot.progress.value}`;
	const count = `다른 화소 ${mismatch.differing.value}개`;
	const route = mismatch.shot.route;
	if (route instanceof Rewound) return `${at}: 다른 진행도를 거친 뒤 다시 그린 화면이 처음 닿았을 때와 다르다(${count}). ${REWIND_RULE}`;
	if (route instanceof Revisited) {
		return `${at}: 같은 문서에서 다른 진행도를 거쳐 이 진행도를 다시 밟은 화면이 처음 밟았을 때와 다르다(${count}). ${REWIND_RULE}`;
	}
	if (route instanceof Jumped) {
		return `${at}: 사이의 진행도를 거치지 않고 바로 건너뛴 화면이 차례로 걸어서 닿은 화면과 다르다(${count}). ${PATH_RULE}`;
	}
	if (route instanceof Returned) {
		return `${at}: 이 진행도를 본 적 없이 더 뒤의 진행도에서 처음 돌아온 화면이, 이 진행도를 본 뒤 더 뒤에서 되감아 온 화면과 다르다(${count}). ${PATH_RULE}`;
	}
	if (route instanceof Walked) throw new Error('걸어서 닿은 화면은 기준이다. 어긋난 화면이 아니다');
	const unreachable: never = route;
	return unreachable;
};

/** 찾은 것의 규칙 이름. 결과 JSON 의 rule 이고, 남기는 화면의 파일 이름에도 쓴다 */
export function ruleOf(finding: Finding): string {
	if (finding instanceof RenderFailed || finding instanceof NotDrawable) return 'render-failed';
	if (finding instanceof ScreensDiffer) return mismatchRule(finding.mismatch);
	if (finding instanceof CanvasOverflow) return 'canvas-overflow';
	if (finding instanceof ObjectsMisnamed) return 'object-name';
	if (finding instanceof PreviewMediaMissing || finding instanceof PreviewMediaUnreadable) return 'preview-media-missing';
	const unreachable: never = finding;
	return unreachable;
}

/** 찾은 것이 어느 캔버스의 일인지(1280x720). 캔버스와 무관하면 null 이다 */
function canvasOf(finding: Finding): string | null {
	if (finding instanceof RenderFailed || finding instanceof ScreensDiffer || finding instanceof CanvasOverflow || finding instanceof ObjectsMisnamed) {
		return finding.canvas.label;
	}
	if (finding instanceof NotDrawable || finding instanceof PreviewMediaMissing || finding instanceof PreviewMediaUnreadable) {
		return null;
	}
	const unreachable: never = finding;
	return unreachable;
}

function messageOf(finding: Finding): string {
	if (finding instanceof RenderFailed || finding instanceof NotDrawable || finding instanceof PreviewMediaUnreadable) {
		return finding.what.text;
	}
	if (finding instanceof ScreensDiffer) return mismatchMessage(finding.mismatch);
	if (finding instanceof CanvasOverflow) {
		return `진행도 ${finding.progress.value}: ${finding.elements.map((element) => element.text).join('; ')}`;
	}
	if (finding instanceof ObjectsMisnamed) return `진행도 ${finding.progress.value}: ${finding.problems.map((problem) => problem.text).join('; ')}`;
	if (finding instanceof PreviewMediaMissing) return `미리보기가 가리키는 매체가 매체 폴더에 없다: media:${finding.hash.hex}`;
	const unreachable: never = finding;
	return unreachable;
}

const failureOf = (result: Checked, finding: Finding, image: string | null): FailureJson => ({
	scene: result.scene.text,
	rule: ruleOf(finding),
	canvas: canvasOf(finding),
	message: result.theme && result.theme !== ThemeName.DEFAULT ? `테마 ${result.theme.text}: ${messageOf(finding)}` : messageOf(finding),
	image
});

/** 장면마다의 결과를 결과 JSON 으로 쓴다. images 는 찾은 것마다 남긴 화면의 경로다(남기지 않은 것은 없다) */
export function sceneCheckJson(results: readonly SceneResult[], images: ReadonlyMap<Finding, string>): SceneCheckJson {
	const failures: FailureJson[] = [];
	const skipped: string[] = [];
	for (const result of results) {
		if (result instanceof Skipped) {
			skipped.push(result.scene.text);
			continue;
		}
		if (result instanceof Checked) {
			for (const finding of result.findings) failures.push(failureOf(result, finding, images.get(finding) ?? null));
			continue;
		}
		const unreachable: never = result;
		return unreachable;
	}
	return { ok: failures.length === 0, failures, skipped };
}
