// 비교 화면이 바뀐 값을 편집기와 같은 이름으로 적는지 본다. 비교 화면은 편집기를 import하지 않고 배선이 넘긴 함수를 쓴다.
import { expect, it } from 'vitest';
import { changedValues, deckValues, type SceneMeta, type ValueSegment } from '../../src/slices/deck-review/changed-values.wire.ts';
import { itemName, valueTexts } from '../../src/slices/deck-editing/element-summary.client.ts';
import { editorNames } from '../../src/slices/deck-editing/index.ts';
import type { AdjustJson, SegmentJson } from '../../src/slices/deck-editing/format.wire.ts';
import type { SceneMetaJson } from '../../src/slices/deck-editing/ports.ts';

const label = (name: string) => ({ kind: 'text', label: name, description: null } as const);
const meta: SceneMetaJson = {
	id: 'rule', version: 1, name: '규칙 하나', kind: 'slide', anchors: [], beats: null, beatDur: 0, continuable: false, variantOf: null,
	fields: { title: label('제목'), points: { kind: 'list', description: null, item: label('줄') } }
};
// 장면 선언의 꼴이 달라지면 여기서 타입이 맞지 않는다
const scenes: SceneMeta[] = [meta];
const adjust: AdjustJson[] = [
	{ at: '/title', font: 'sans', size: 52, weight: 700, move: [0, 12] }, { at: '/points/1', text: '둘째', align: 'center' },
	{ at: '/points', size: 20 }, { at: '1/2', cols: [60, 40] }
];
const segment: SegmentJson = { id: 'one', scene: 'rule', sceneVersion: 1, seed: 1, props: { title: '첫 제목', points: ['첫째', '둘째'] }, beats: [] };
const side = (segment: ValueSegment) => ({ number: 1, segment });

it('덧씌운 요소의 이름과 값이 편집기의 「고친 요소」와 같다', () => {
	const values = changedValues({ moved: false, both: true, causes: [], now: side(segment), next: side({ ...segment, adjust }) }, scenes, editorNames);
	const view = { segment: { ...segment, adjust }, generation: { sceneMetas: { scenes: [meta] } } };
	expect(values.map((value) => value.label)).toEqual(adjust.map((item) => itemName(view, item)));
	expect(values.map((value) => value.after)).toEqual(adjust.map((item) => valueTexts(item, (font) => font).join(' · ')));
	expect(values.map((value) => value.before)).toEqual(adjust.map(() => '손대지 않음'));
});

it('장면에 이름을 붙이는 법과 전환, 비율, 덱 설정의 이름이 편집기와 같다', () => {
	expect(editorNames.title(segment, meta)).toBe('첫 제목');
	expect(editorNames.title({ scene: 'gone', props: {} }, undefined)).toBe('gone');
	const next: SegmentJson = { ...segment, enter: { kind: 'morph', dur: 800 }, canvas: { w: 1280, h: 720 } };
	expect(changedValues({ moved: false, both: true, causes: [], now: side(segment), next: side(next) }, scenes, editorNames)).toEqual([
		{ label: '화면 맞춤', before: '덱의 비율', after: '16:9로 만든 모양 그대로' }, { label: '들어오는 전환', before: '바로 바꾸기', after: '모핑 · 0.8초' }
	]);
	const deck = { title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default' };
	const type = { scale: 1.1, title: { font: 'noto-serif', weight: 700 }, body: { font: 'mono' } };
	expect(deckValues(deck, { ...deck, canvas: { w: 1280, h: 800 }, type }, ['canvas', 'type'], editorNames, (id) => id)).toEqual([
		{ label: '화면 비율', before: '16:9', after: '16:10' },
		{ label: '덱 전체 글자', before: null, after: '크기 110% · 제목 글꼴 Noto Serif · 제목 굵기 700 굵게 · 본문 글꼴 고정폭 글꼴' }
	]);
});
