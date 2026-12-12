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

function checkField(name: string, field: Field): void {
	const bad = (why: string): never => {
		throw new Error(`장면 정의가 올바르지 않다: props.${name} ${why}`);
	};
	switch (field.kind) {
		case 'text':
		case 'media':
			if (typeof field.label !== 'string' || field.label === '') bad('는 label 이 있어야 한다');
			if (field.kind === 'media' && field.pixels !== undefined && typeof field.pixels !== 'boolean')
				bad('의 pixels 는 boolean 이다');
			return;
		case 'list':
			if (typeof field.item !== 'object' || field.item === null) bad('는 item 칸이 있어야 한다');
			checkField(`${name}[]`, field.item);
			return;
		default:
			bad('는 알 수 없는 칸이다');
	}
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
	if (typeof def.id !== 'string' || !SCENE_ID.test(def.id)) fail(`id 꼴이 맞지 않는다: ${def.id}`);
	if (!Number.isInteger(def.version) || def.version < 1) fail('version 은 1 이상의 정수다');
	if (typeof def.name !== 'string' || def.name === '') fail('name 이 비어 있다');
	if (def.kind !== 'continuous' && def.kind !== 'slide') fail('kind 는 continuous 나 slide 다');
	for (const [name, field] of Object.entries(def.props)) checkField(name, field);
	if (def.beats !== undefined) checkBeats(def.beats);
	if (
		def.beatDur !== undefined &&
		(typeof def.beatDur !== 'number' || !Number.isFinite(def.beatDur) || !(def.beatDur > 0))
	) {
		fail('beatDur 는 0 보다 큰 유한한 수다');
	}

	// 변형 id 와 variantOf 는 함께 있고 앞부분이 같아야 한다
	const sep = def.id.indexOf('--');
	if (sep === -1) {
		if (def.variantOf !== undefined) fail('variantOf 는 변형 id(--)에만 쓴다');
	} else if (def.variantOf !== def.id.slice(0, sep)) {
		fail('변형 id 의 앞부분과 variantOf 가 같아야 한다');
	}
	return def;
}
