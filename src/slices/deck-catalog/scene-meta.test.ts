// 밖에서 받는 장면 메타 목록을 읽는다. 꼴은 scene-kit 의 meta.ts 가 정본이고 계약 시험이 둘을 견준다.
import { describe, expect, it } from 'vitest';
import { InvalidValue, SceneId } from './deck-id.values.ts';
import { ListField, NumberField, TextField } from './scene-meta.model.ts';
import { readSceneMetas } from './scene-meta.wire.ts';

const meta = (over: Record<string, unknown> = {}) => ({
	id: 'card',
	version: 1,
	name: '카드',
	kind: 'slide',
	fields: { title: { kind: 'text', label: '제목' }, sizes: { kind: 'list', item: { kind: 'number', label: '크기', min: 0, max: null, step: null } } },
	anchors: [],
	beats: null,
	beatDur: 800,
	continuable: false,
	variantOf: null,
	...over
});

const id = (raw: string): SceneId => {
	const parsed = SceneId.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error(raw);
	return parsed;
};

describe('readSceneMetas', () => {
	it('장면마다 id, 판, 선언한 칸을 선언한 차례로 읽는다', () => {
		const metas = readSceneMetas({ scenes: [meta(), meta({ id: 'other', version: 3, fields: {} })] });
		const card = metas.find(id('card'));
		expect(card?.version.value).toBe(1);
		expect(card?.fields.map((f) => f.name.text)).toEqual(['title', 'sizes']);
		expect(card?.fields[0]?.field).toBeInstanceOf(TextField);
		const sizes = card?.fields[1]?.field;
		expect(sizes).toBeInstanceOf(ListField);
		if (sizes instanceof ListField) expect(sizes.item).toBeInstanceOf(NumberField);
		expect(metas.find(id('other'))?.version.value).toBe(3);
		expect(metas.find(id('nowhere'))).toBeNull();
	});

	it('__proto__ 같은 칸 이름도 제 칸으로 읽는다', () => {
		const fields: unknown = JSON.parse('{"__proto__": {"kind": "text", "label": "이름"}}');
		const card = readSceneMetas({ scenes: [meta({ fields })] }).find(id('card'));
		expect(card?.fields.map((f) => f.name.text)).toEqual(['__proto__']);
	});

	it('꼴이 맞지 않으면 배선의 결함이라 던진다', () => {
		const bad: unknown[] = [
			null,
			{ scenes: [meta({ extra: 1 })] },
			{ scenes: [meta({ fields: { x: { kind: 'chart', label: '?' } } })] },
			{ scenes: [meta({ fields: { x: { kind: 'select', label: '?', options: [] } } })] },
			{ scenes: [meta({ fields: { x: { kind: 'number', label: '?', min: 2, max: 1, step: null } } })] },
			{ scenes: [meta(), meta()] }
		];
		for (const data of bad) expect(() => readSceneMetas(data), JSON.stringify(data)).toThrow(/장면 메타/);
	});
});
