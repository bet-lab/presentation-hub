// 경계. 덱을 펴는 함수(포트 ExpandDeck. 배선이 timeline 의 expandDeck 을 넘긴다)에 넘길 값과 그 함수가 내는 JSON 을 읽는다.
// 이 파일은 ports.ts 를 import할 수 없으므로(.wire.ts 의 역할) 넘길 값의 꼴과 무대가 읽는 칸을 여기 다시 적는다. 이 꼴이 포트의
// 꼴에 들어맞는지는 deck-player.client.ts 의 타입 검사가, 포트의 꼴이 timeline 의 것과 같은지는 계약 시험이 본다.
import { DeckIssue } from './boot.model.ts';
import { IssuePath, IssueRule } from './boot.values.ts';
import { InvalidCanvas, LogicalCanvas, MediaHash } from './canvas.values.ts';
import { AnchorName, Detail, EaseName, PageNumber, SegmentIndex, SourceText, ThemeName } from './deck.values.ts';
import { InvalidValue, Progress, SceneName, SceneProps, SceneTime, Seed } from './scene-input.values.ts';
import { DeckFileProblem, DeckPlan, PlanRejected, StopPlan } from './deck.model.ts';
import { Adjustment, ColumnSwap, DeckType, FieldPlace, FontChoice, OrderPlace } from './overlay.model.ts';
import {
	ChildOrder,
	ColumnShares,
	ElementText,
	ElementWidth,
	FieldPath,
	FontName,
	FontSize,
	FontWeight,
	Shift,
	SiblingCount,
	TagName,
	TextAlign,
	TypeScale
} from './overlay.values.ts';
import {
	ContinueEnter,
	CrossfadeEnter,
	CutEnter,
	Entrance,
	FadeEnter,
	MorphEnter,
	NoPageFrame,
	NoSource,
	NoSourceLine,
	OtherEnter,
	PushEnter,
	ZoomEnter,
	PageFrame,
	SegmentPlan,
	type Enter
} from './segment.model.ts';

// ---------- 덱을 펴는 함수에 넘길 값 ----------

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

/** 덱을 펴는 함수에 넘길 값: deck 메시지가 실어 온 덱과 장면 메타 목록을 받은 그대로 */
export type ExpanderInputJson = { readonly deck: Json; readonly scenes: { scenes: SceneMetaJson[] } };

// 창 사이 메시지는 구조화 복제라 JSON 밖의 값(undefined, Date, Map, 고리진 객체)도 닿는다. 그런 값은 덱을 펴는 함수에 넘기지 않는다.
// 겹친 깊이에도 한도를 둔다. 덱의 값이 겹칠 수 있는 깊이(64)에 덱 자체의 겹침을 더해도 넉넉한 값이다
const MAX_DEPTH = 256;

const isPlainObject = (raw: object): raw is Record<string, unknown> => {
	const proto: unknown = Object.getPrototypeOf(raw);
	return proto === Object.prototype || proto === null;
};

/** JSON 값인지 본다. 지금 걷는 길의 객체(path)를 다시 만나면 고리라 아니다 */
function isJson(raw: unknown, path: Set<object>): raw is Json {
	if (raw === null || typeof raw === 'string' || typeof raw === 'boolean') return true;
	if (typeof raw === 'number') return Number.isFinite(raw);
	if (typeof raw !== 'object' || path.has(raw) || path.size >= MAX_DEPTH) return false;
	path.add(raw);
	try {
		if (Array.isArray(raw)) {
			// 빈 칸(구멍)은 undefined 라 JSON 이 아니다
			for (let i = 0; i < raw.length; i++) if (!isJson(raw[i], path)) return false;
			return true;
		}
		return isPlainObject(raw) && Object.values(raw).every((value) => isJson(value, path));
	} finally {
		path.delete(raw);
	}
}

/** JSON 값인지 본다(유한한 수, 평범한 객체와 배열, 고리 없음, 겹침 한도 안). 장면의 migrate 가 돌려준 값도 이것으로 본다 */
export const isJsonValue = (raw: unknown): raw is Json => isJson(raw, new Set());

const isText = (raw: Json): raw is string => typeof raw === 'string';
const isNumber = (raw: Json): raw is number => typeof raw === 'number';
const isRecord = (raw: Json): raw is { [key: string]: Json } => typeof raw === 'object' && raw !== null && !Array.isArray(raw);
const isTexts = (raw: Json): raw is string[] => Array.isArray(raw) && raw.every(isText);
const orNull =
	<T extends Json>(is: (raw: Json) => raw is T) =>
	(raw: Json | undefined): raw is T | null =>
		raw === null || (raw !== undefined && is(raw));
const has = <T extends Json>(raw: Json | undefined, is: (raw: Json) => raw is T): raw is T => raw !== undefined && is(raw);

/** 장면이 선언한 칸 하나의 꼴(종류마다 받는 열쇠와 그 타입). 값의 범위와 모르는 열쇠는 덱을 펴는 함수가 엄격하게 본다 */
function isField(raw: Json): raw is FieldJson {
	if (!isRecord(raw) || !orNull(isText)(raw.description)) return false;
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
		return label && orNull(isText)(raw.unit) && orNull(isNumber)(raw.min) && orNull(isNumber)(raw.max) && orNull(isNumber)(raw.step);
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
	orNull((beats: Json): beats is number[] => Array.isArray(beats) && beats.every(isNumber))(raw.beats) &&
	has(raw.beatDur, isNumber) &&
	typeof raw.continuable === 'boolean' &&
	orNull(isText)(raw.variantOf);

const isSceneMetaList = (raw: { [key: string]: Json }): raw is { scenes: SceneMetaJson[] } =>
	Array.isArray(raw.scenes) && raw.scenes.every(isSceneMeta);

/**
 * deck 메시지가 실어 온 덱과 장면 메타 목록을 덱을 펴는 함수에 넘길 꼴로 읽는다. 받은 값을 고치거나 복사하지 않고 그대로 돌려준다.
 * 덱은 JSON 값인지만 본다(덱의 꼴은 펴는 함수가 보고 거절로 답한다). 장면 메타 목록은 열쇠마다의 타입만 보고, 값의 범위와 모르는
 * 열쇠는 펴는 함수가 엄격하게 본다(틀리면 던진다). 어느 쪽이든 읽지 못하면 그 까닭으로 거절한다.
 */
export function readExpanderInput(deck: unknown, sceneMetas: unknown): ExpanderInputJson | PlanRejected {
	const rejected = (why: string): PlanRejected => new PlanRejected(Detail.of(`덱을 펴지 못했다: ${why}`));
	if (!isJsonValue(deck)) return rejected('deck 이 JSON 값이 아니다');
	if (!isJsonValue(sceneMetas)) return rejected('sceneMetas 가 JSON 값이 아니다');
	if (!isRecord(sceneMetas) || !Array.isArray(sceneMetas.scenes)) return rejected('sceneMetas 가 장면 메타 목록({ scenes: [...] })이 아니다');
	if (!isSceneMetaList(sceneMetas)) {
		const wrong = sceneMetas.scenes.findIndex((scene) => !isSceneMeta(scene));
		return rejected(`sceneMetas 의 장면 메타 ${wrong} 의 꼴이 맞지 않다`);
	}
	return { deck, scenes: sceneMetas };
}

/**
 * 검사한 선언과 판을 옮긴 뒤의 props에서 이 구간이 쓰는 매체만 모은다. 갈래마다 선택한 칸 표만 따라간다.
 * 텍스트 칸이 매체 참조처럼 생겼어도 읽지 않는다. 다른 구간과의 중복은 파생본을 고른 주소로 가린다.
 */
export function segmentMedia(fields: SceneMetaJson['fields'], props: SceneProps): string[] {
	const refs = new Set<string>();
	const visit = (field: FieldJson, value: unknown): void => {
		if (field.kind === 'media' && typeof value === 'string' && MediaHash.parseRef(value) instanceof MediaHash) refs.add(value);
		if (field.kind === 'list' && Array.isArray(value)) {
			for (const item of value) visit(field.item, item);
		}
		if (field.kind === 'variant' && typeof value === 'object' && value !== null && isPlainObject(value)) {
			const key = Object.hasOwn(value, field.tag) ? value[field.tag] : undefined;
			const selected = typeof key === 'string' && Object.hasOwn(field.cases, key) ? field.cases[key] : undefined;
			if (selected) visitFields(selected, value);
		}
	};
	const visitFields = (table: SceneMetaJson['fields'], values: SceneProps['entries']): void => {
		for (const [name, field] of Object.entries(table)) {
			if (Object.hasOwn(values, name)) visit(field, values[name]);
		}
	};
	visitFields(fields, props.entries);
	return [...refs];
}

// ---------- 덱을 펴는 함수가 내는 값 ----------

/**
 * 편 덱에서 무대가 읽는 칸. 정지 자리의 at 은 기준 시각(초)이고 segment 는 구간 번호(0부터)다. 구간의 enter 는 그 구간으로 들어오는
 * 전환의 종류와 이징 이름이고, continueFrom 은 덱을 편 쪽이 짝지은 이어 가기의 원본 구간 번호다(없으면 null)
 */
export type ExpandedDeckJson = {
	readonly canvas: { readonly w: number; readonly h: number };
	readonly theme: string;
	/** 덱 전체 글자 */
	readonly type?: unknown;
	readonly segments: readonly {
		readonly scene: string;
		readonly seed: number;
		readonly props: unknown;
		readonly enter: { readonly kind: string; readonly ease: string };
		readonly continueFrom: number | null;
		readonly morphCandidates: readonly string[];
		/** 구간을 만든 비율 */
		readonly canvas?: unknown;
		/** 요소마다 덧씌운 값 */
		readonly adjust?: unknown;
	}[];
	readonly stops: readonly {
		readonly segment: number;
		readonly progress: number;
		readonly at: number;
		/** 그 구간의 쪽 틀: 쪽 번호(1부터)와 출처 줄(없으면 null). 쪽 틀을 그리지 않는 자리는 null 이다 */
		readonly pageFrame: { readonly page: number | null; readonly source: string | null; readonly footer?: string } | null;
	}[];
};

/** 정지 자리의 쪽 틀을 읽는다. null 은 쪽 틀을 그리지 않는다는 뜻이다. 제외한 장의 미리보기는 쪽 번호 없이 출처만 보인다 */
function readPageFrame(raw: unknown): PageFrame | NoPageFrame | InvalidValue {
	if (raw === null) return new NoPageFrame();
	if (typeof raw !== 'object' || !('page' in raw) || !('source' in raw)) return new InvalidValue();
	const page = raw.page === null && (raw.source !== null || 'footer' in raw) ? null : PageNumber.parse(raw.page);
	const source = raw.source === null ? new NoSourceLine() : SourceText.parse(raw.source);
	const footer = 'footer' in raw ? SourceText.parse(raw.footer) : null;
	return page instanceof InvalidValue || source instanceof InvalidValue || footer instanceof InvalidValue
		? new InvalidValue() : new PageFrame(page, source, footer);
}

/** 선언이 맞지 않으면 빈 목록이다. 선두나 모핑 이외의 전환에는 후보가 있을 수 없다 */
function readCandidates(raw: unknown, kind: unknown, at: number): AnchorName[] | InvalidValue {
	if (!Array.isArray(raw) || (raw.length > 0 && (at === 0 || kind !== 'morph'))) return new InvalidValue();
	if (raw.length === 0) return [];
	const names: AnchorName[] = [];
	const seen = new Set<string>();
	for (const item of raw) {
		const name = AnchorName.parse(item);
		if (name instanceof InvalidValue || seen.has(name.text)) return new InvalidValue();
		seen.add(name.text);
		names.push(name);
	}
	return names;
}

/** 모핑 선언을 별도로 읽는다. 모르는 이름은 교차로 그린다 */
function readEnter(kind: unknown, candidates: readonly AnchorName[]): Enter | InvalidValue {
	if (typeof kind !== 'string') return new InvalidValue();
	if (kind === 'cut') return new CutEnter();
	if (kind === 'fade') return new FadeEnter();
	if (kind === 'crossfade') return new CrossfadeEnter();
	if (kind === 'continue') return new ContinueEnter();
	if (kind === 'push') return new PushEnter();
	if (kind === 'zoom') return new ZoomEnter();
	if (kind === 'morph') return new MorphEnter(candidates);
	return new OtherEnter();
}

/** 이어 가기의 원본 구간을 읽는다. 원본은 그 구간(at)보다 앞의 구간이어야 한다. null 은 원본이 없다는 뜻이다 */
function readContinueFrom(raw: unknown, at: number): SegmentIndex | NoSource | InvalidValue {
	if (raw === null) return new NoSource();
	const source = SegmentIndex.parse(raw);
	return source instanceof InvalidValue || source.value >= at ? new InvalidValue() : source;
}

// ---------- 편 덱에 실린 덧씌운 값 ----------

// 덱 파일을 읽는 두 판독기가 이미 까닭과 함께 거절했으므로 여기서는 맞는지만 가린다. 같은 덱을 거절하는지는 계약 시험이 본다

const MAX_ITEMS = 100;

/** keys 만 적은 객체. 적은 것이 하나도 없으면 값이 아니다 */
const isRecordWith = (raw: unknown, keys: readonly string[]): raw is Record<string, unknown> => {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
	const own = Object.keys(raw);
	return own.length > 0 && own.every((key) => keys.includes(key));
};

/** 적지 않은 열쇠는 null 로, 틀린 값은 wrong 에 세어 읽는다 */
const reader = (raw: Readonly<Record<string, unknown>>) => {
	let wrong = false;
	return {
		wrong: () => wrong,
		read: <T>(key: string, parse: (value: unknown) => T | InvalidValue): T | null => {
			if (!Object.hasOwn(raw, key)) return null;
			const parsed = parse(raw[key]);
			if (!(parsed instanceof InvalidValue)) return parsed;
			wrong = true;
			return null;
		}
	};
};

const readChoice = (raw: unknown): FontChoice | InvalidValue => {
	if (!isRecordWith(raw, ['font', 'weight'])) return new InvalidValue();
	const { read, wrong } = reader(raw);
	const choice = new FontChoice(read('font', FontName.parse), read('weight', FontWeight.parse));
	return wrong() ? new InvalidValue() : choice;
};

/** 덱 전체 글자를 읽는다. 적지 않은 덱이면 null 이다 */
export function readDeckType(raw: unknown): DeckType | null | InvalidValue {
	if (raw === undefined) return null;
	if (!isRecordWith(raw, ['scale', 'title', 'body'])) return new InvalidValue();
	const { read, wrong } = reader(raw);
	const type = new DeckType(read('scale', TypeScale.parse), read('title', readChoice), read('body', readChoice));
	return wrong() ? new InvalidValue() : type;
}

/** 모양을 그대로 두는 구간을 만든 비율. 적지 않았거나 덱의 비율로 다시 그리는 구간이면 null 이다 */
function readKeptShape(raw: unknown): LogicalCanvas | null | InvalidValue {
	if (raw === undefined) return null;
	if (!isRecordWith(raw, ['w', 'h', 'fit'])) return new InvalidValue();
	const canvas = LogicalCanvas.parse(raw.w, raw.h);
	if (canvas instanceof InvalidCanvas || (Object.hasOwn(raw, 'fit') && raw.fit !== 'redraw')) return new InvalidValue();
	return raw.fit === 'redraw' ? null : canvas;
}

const LOOKS = ['font', 'size', 'weight', 'align', 'move', 'width', 'cols', 'swap'];

/** 요소의 자리를 읽는다. 내용 칸의 자리이거나 장면 안의 자식 차례다 */
export function readPlace(raw: Readonly<Record<string, unknown>>): FieldPlace | OrderPlace | InvalidValue {
	const { read, wrong } = reader(raw);
	const text = read('text', ElementText.parse);
	const tag = read('tag', TagName.parse);
	const siblings = read('of', SiblingCount.parse);
	const path = FieldPath.parse(raw.at);
	const order = ChildOrder.parse(raw.at);
	if (wrong()) return new InvalidValue();
	if (path instanceof FieldPath) return tag === null && siblings === null ? new FieldPlace(path, text) : new InvalidValue();
	return order instanceof InvalidValue || tag === null ? new InvalidValue() : new OrderPlace(order, tag, siblings, text);
}

const readAdjustment = (raw: unknown): Adjustment | InvalidValue => {
	if (!isRecordWith(raw, ['at', 'text', 'tag', 'of', ...LOOKS]) || !LOOKS.some((key) => Object.hasOwn(raw, key))) return new InvalidValue();
	const { read, wrong } = reader(raw);
	const place = readPlace(raw);
	if (place instanceof InvalidValue) return place;
	const item = new Adjustment(
		place,
		read('font', FontName.parse),
		read('size', FontSize.parse),
		read('weight', FontWeight.parse),
		read('align', TextAlign.parse),
		read('move', Shift.parse),
		read('width', ElementWidth.parse),
		read('cols', ColumnShares.parse),
		read('swap', (swap) => (swap === true ? new ColumnSwap() : new InvalidValue()))
	);
	return wrong() ? new InvalidValue() : item;
};

/** 요소마다 덧씌운 값을 읽는다. 적지 않은 구간이면 빈 목록이다 */
export function readAdjust(raw: unknown): readonly Adjustment[] | InvalidValue {
	if (raw === undefined) return [];
	if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ITEMS) return new InvalidValue();
	const items: Adjustment[] = [];
	const seen = new Set<string>();
	for (const one of raw) {
		const item = readAdjustment(one);
		if (item instanceof InvalidValue) return item;
		const place = JSON.stringify([one.at, one.text ?? null]);
		if (seen.has(place)) return new InvalidValue();
		seen.add(place);
		items.push(item);
	}
	return items;
}

// ---------- 편 덱을 읽기 ----------

/** 펴지 못한 덱. 규칙 이름, 덱 안의 자리(JSON Pointer), 사람이 읽는 글 */
export type ExpandRejectedJson = {
	readonly errors: readonly { readonly rule: string; readonly path: string; readonly message: string }[];
};

const rejectedText = (rejected: ExpandRejectedJson): string =>
	`덱을 펴지 못했다: ${rejected.errors.map((e) => `[${e.rule}] ${e.path === '' ? '' : `${e.path} `}${e.message}`).join('; ')}`;

/** 펴는 함수가 덱 파일에서 찾은 것으로 거절한 덱. 찾은 것마다 규칙·자리·말을 둔다. detail 은 readPlan 의 거절과 같은 글이다 */
export function readRejected(rejected: ExpandRejectedJson): DeckFileProblem {
	return new DeckFileProblem(
		Detail.of(rejectedText(rejected)),
		rejected.errors.map((e) => new DeckIssue(IssueRule.of(e.rule), IssuePath.of(e.path), Detail.of(e.message)))
	);
}

/**
 * 덱을 편 결과를 읽는다. 펴지 못한 덱은 그 까닭으로, 편 값이 무대가 받는 값(캔버스, 테마 id, 진행도 등)이 아니면 틀린 칸으로
 * 거절한다. 뒤의 것은 펴는 쪽과 판이 어긋난 결함이다.
 */
export function readPlan(result: ExpandedDeckJson | ExpandRejectedJson): DeckPlan | PlanRejected {
	if ('errors' in result) return new PlanRejected(Detail.of(rejectedText(result)));
	const wrong: string[] = [];
	const read = <T>(name: string, parsed: T | InvalidValue | InvalidCanvas): T | null => {
		if (parsed instanceof InvalidValue || parsed instanceof InvalidCanvas) {
			wrong.push(name);
			return null;
		}
		return parsed;
	};
	const canvas = read('canvas', LogicalCanvas.parse(result.canvas.w, result.canvas.h));
	const theme = read('theme', ThemeName.parse(result.theme));
	const type = read('type', readDeckType(result.type));
	// 구간마다 한 번 읽는다. 장면과 props·seed, 들어오는 전환은 구간에 두고, 정지 자리는 그 구간을 가리킨다
	const segments: (SegmentPlan | null)[] = result.segments.map((segment, i) => {
		const index = SegmentIndex.parse(i);
		const scene = read(`segments.${i}.scene`, SceneName.parse(segment.scene));
		const props = read(`segments.${i}.props`, SceneProps.parse(segment.props));
		const seed = read(`segments.${i}.seed`, Seed.parse(segment.seed));
		const candidates = read(`segments.${i}.morphCandidates`, readCandidates(segment.morphCandidates, segment.enter.kind, i));
		const enter = read(`segments.${i}.enter.kind`, readEnter(segment.enter.kind, candidates ?? []));
		const ease = read(`segments.${i}.enter.ease`, EaseName.parse(segment.enter.ease));
		const continueFrom = read(`segments.${i}.continueFrom`, readContinueFrom(segment.continueFrom, i));
		const kept = read(`segments.${i}.canvas`, readKeptShape(segment.canvas));
		const adjust = read(`segments.${i}.adjust`, readAdjust(segment.adjust));
		if (index instanceof InvalidValue || scene === null || props === null || seed === null) return null;
		if (candidates === null || enter === null || ease === null || continueFrom === null || adjust === null) return null;
		return new SegmentPlan(index, scene, props, seed, new Entrance(enter, ease, continueFrom), kept, adjust);
	});
	const stops: StopPlan[] = [];
	result.stops.forEach((stop, i) => {
		const segment = segments[stop.segment];
		if (segment === undefined) {
			wrong.push(`stops.${i}.segment`);
			return;
		}
		const progress = read(`stops.${i}.progress`, Progress.parse(stop.progress));
		const time = read(`stops.${i}.at`, SceneTime.parse(stop.at));
		const pageFrame = read(`stops.${i}.pageFrame`, readPageFrame(stop.pageFrame));
		if (segment !== null && progress !== null && time !== null && pageFrame !== null) {
			stops.push(new StopPlan(segment.index, progress, time, pageFrame));
		}
	});
	const planned = segments.filter((segment) => segment !== null);
	if (canvas === null || theme === null || wrong.length > 0 || planned.length !== segments.length) {
		return new PlanRejected(Detail.of(`펴 놓은 덱의 값이 맞지 않다: ${[...new Set(wrong)].join(', ')}`));
	}
	return new DeckPlan(canvas, theme, planned, stops, type);
}
