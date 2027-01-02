import type { Field, Fields } from './fields.ts';

export type SceneDef<F extends Fields = Fields> = {
	id: string;
	version: number;
	name: string;
	kind: 'continuous' | 'slide';
	props: F;
	anchors?: string[];
	beats?: number[];
	beatDur?: number;
	continuable?: boolean;
	variantOf?: string;
	migrate?: (props: Record<string, unknown>, from: number) => Record<string, unknown>;
};

// 소문자·숫자·하이픈 마디. 변형은 `<원본>--<변형 이름>` 이다
const SCENE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// 열쇠를 가질 수 있는 값(객체와 함수). 프로토타입 사슬을 따라갈 때 쓴다
const isKeyed = (value: unknown): value is object =>
	(typeof value === 'object' || typeof value === 'function') && value !== null;

// 비지 않고 겹치지 않는 문자열의 배열인가
const isNameList = (value: unknown): boolean =>
	Array.isArray(value) &&
	value.every((item) => typeof item === 'string' && item !== '') &&
	new Set(value).size === value.length;

/**
 * 열거되는 제 열쇠만 메타에 실린다. 갈래 표와 그 안의 칸 표도 최상위와 같은 규칙으로 본다.
 */
function checkTable(path: string, table: object): void {
	const bad = (why: string): never => { throw new Error(`장면 정의가 올바르지 않다: ${path} ${why}`); };
	if (typeof table !== 'object' || table === null || Array.isArray(table)) bad('는 칸 선언의 표다');
	// 글자 그대로 적은 __proto__ 는 칸을 만들지 않고 표의 프로토타입을 바꾼다. 그 칸은 제 열쇠로 남지 않아 아래 검사에 보이지 않는다.
	// 그래서 프로토타입을 따라 올라가며 열거되는 열쇠를 가진 것이 있으면 거절한다. 제 열쇠가 같은 이름으로 가린 열쇠도 본다.
	// 클래스로 만든 표처럼 프로토타입에 열거되는 열쇠가 없는 표는 받는다
	for (let above: unknown = Object.getPrototypeOf(table); isKeyed(above); above = Object.getPrototypeOf(above)) {
		const [name] = Object.keys(above);
		if (name !== undefined) {
			bad(`가 물려받은 열쇠(${name})를 갖는다. 칸은 표의 제 열쇠로 적는다(칸 이름으로 __proto__ 는 쓰지 않는다)`);
		}
	}
	// 메타는 열거되는 제 열쇠만 싣는다. 열거되지 않는 칸은 아래 검사에도 메타에도 보이지 않아 조용히 사라진다
	for (const name of Object.getOwnPropertyNames(table)) {
		if (Object.getOwnPropertyDescriptor(table, name)?.enumerable !== true) {
			bad(`의 칸(${name})이 열거되지 않는다. 칸은 열거되는 제 열쇠로 적는다`);
		}
	}
	if (Object.hasOwn(table, '__proto__')) bad('의 칸 이름으로 __proto__ 는 쓰지 않는다');
}

/** 갈래의 판별 열쇠가 그 안의 칸을 덮어쓰면 안 된다. */
function checkFields(path: string, fields: Fields, tag?: string): void {
	checkTable(path, fields);
	for (const [name, field] of Object.entries(fields)) {
		if (name === tag) throw new Error(`장면 정의가 올바르지 않다: ${path}.${name} 은 판별 열쇠와 겹친다`);
		checkField(`${path}.${name}`, field);
	}
}

/** 잘못된 선언은 목록·갈래까지 포함한 경로와 함께 거절한다. */
function checkField(name: string, field: Field): void {
	const bad = (why: string): never => {
		throw new Error(`장면 정의가 올바르지 않다: ${name} ${why}`);
	};
	if (typeof field !== 'object' || field === null) bad('는 칸 선언이 아니다');
	const isText = (value: unknown): boolean => typeof value === 'string' && value !== '';
	if (field.description !== undefined && !isText(field.description)) bad('의 description 은 비지 않은 글이다');
	if (field.kind === 'list') {
		if (typeof field.item !== 'object' || field.item === null) bad('는 item 칸이 있어야 한다');
		checkField(`${name}[]`, field.item);
		return;
	}
	switch (field.kind) {
		case 'variant': {
			if (typeof field.tag !== 'string' || !field.tag || field.tag === '__proto__') bad('의 tag 는 비지 않은 판별 열쇠여야 한다');
			checkTable(`${name}.cases`, field.cases);
			const cases = Object.entries(field.cases);
			if (!cases.length) bad('의 cases 는 하나 이상이어야 한다');
			for (const [key, fields] of cases) {
				if (!key) bad('의 판별값은 빈 글일 수 없다');
				checkFields(`${name}.cases.${key}`, fields, field.tag);
			}
			break;
		}
		case 'text':
			if (field.emphasis !== undefined && field.emphasis !== true) bad('의 emphasis에는 true만 적는다');
			break;
		case 'beat':
		case 'boolean':
		case 'color':
			break;
		case 'media':
			if (field.pixels !== undefined && typeof field.pixels !== 'boolean') bad('의 pixels 는 boolean 이다');
			break;
		case 'number':
			if (field.unit !== undefined && !isText(field.unit)) bad('의 unit 은 비지 않은 글이다');
			if (field.min !== undefined && !isFiniteNumber(field.min)) bad('의 min 은 유한한 수다');
			if (field.max !== undefined && !isFiniteNumber(field.max)) bad('의 max 는 유한한 수다');
			if (field.min !== undefined && field.max !== undefined && field.min > field.max) bad('의 min 이 max 보다 크다');
			if (field.step !== undefined && (!isFiniteNumber(field.step) || !(field.step > 0)))
				bad('의 step 은 0 보다 큰 유한한 수다');
			break;
		case 'select':
			if (!isNameList(field.options) || field.options.length === 0)
				bad('의 options 는 하나 이상이고 겹치지 않는, 비지 않은 문자열의 배열이다');
			break;
		default:
			bad('는 알 수 없는 칸이다');
	}
	if (typeof field.label !== 'string' || field.label === '') bad('는 label 이 있어야 한다');
}

function checkBeats(beats: number[]): void {
	if (!Array.isArray(beats)) throw new Error('장면 정의가 올바르지 않다: beats 는 배열이다');
	let prev = 0;
	for (const b of beats) {
		if (typeof b !== 'number' || !Number.isFinite(b) || !(b > prev) || b > 1) {
			throw new Error('장면 정의가 올바르지 않다: beats 는 0 초과 1 이하로 늘어나야 한다');
		}
		prev = b;
	}
	// 마지막 멈춤점이 끝 화면이다
	if (beats.length > 0 && prev !== 1) {
		throw new Error('장면 정의가 올바르지 않다: beats 는 1 로 끝나야 한다');
	}
}

// 꼴을 검사하고 선언을 그대로 돌려준다. 칸 이름별 타입이 남도록 제네릭으로 받는다.
export function defineScene<F extends Fields>(def: SceneDef<F>): SceneDef<F> {
	const fail = (why: string): never => {
		throw new Error(`장면 정의가 올바르지 않다: ${why}`);
	};
	if (typeof def !== 'object' || def === null) fail('선언이 객체가 아니다');
	if (typeof def.id !== 'string' || !SCENE_ID.test(def.id)) fail(`id 꼴이 맞지 않는다: ${def.id}`);
	// 덱과 장면 메타를 읽는 쪽은 안전한 정수(Number.MAX_SAFE_INTEGER 이하)만 판으로 받는다
	if (!Number.isSafeInteger(def.version) || def.version < 1) fail('version 은 1 이상의 안전한 정수(Number.MAX_SAFE_INTEGER 이하)다');
	if (typeof def.name !== 'string' || def.name === '') fail('name 이 비어 있다');
	if (def.kind !== 'continuous' && def.kind !== 'slide') fail('kind 는 continuous 나 slide 다');
	checkFields('props', def.props);
	if (def.anchors !== undefined && !isNameList(def.anchors)) {
		fail('anchors 는 겹치지 않는, 비지 않은 문자열의 배열이다');
	}
	if (def.beats !== undefined) checkBeats(def.beats);
	// 길이(ms)의 상한은 덱의 dur·auto 와 같다. 읽는 쪽이 그보다 긴 길이를 받지 않는다
	if (
		def.beatDur !== undefined &&
		(typeof def.beatDur !== 'number' ||
			!Number.isFinite(def.beatDur) ||
			!(def.beatDur > 0) ||
			def.beatDur > Number.MAX_SAFE_INTEGER)
	) {
		fail('beatDur 는 0 보다 크고 Number.MAX_SAFE_INTEGER 이하인 수다');
	}
	if (def.continuable !== undefined && typeof def.continuable !== 'boolean') fail('continuable 은 boolean 이다');
	if (def.migrate !== undefined && typeof def.migrate !== 'function') fail('migrate 는 함수다');
	// 앞 버전의 props 를 옮길 길이 없으면 그 버전으로 만든 덱을 열 수 없다
	if (def.version > 1 && def.migrate === undefined) fail('version 이 1 보다 크면 migrate 가 있어야 한다');

	// 변형 id 와 variantOf 는 함께 있고 앞부분이 같아야 한다
	const sep = def.id.indexOf('--');
	if (sep === -1) {
		if (def.variantOf !== undefined) fail('variantOf 는 변형 id(--)에만 쓴다');
	} else if (def.variantOf !== def.id.slice(0, sep)) {
		fail('변형 id 의 앞부분과 variantOf 가 같아야 한다');
	}
	return def;
}
