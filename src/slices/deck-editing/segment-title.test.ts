import { expect, it } from 'vitest';
import type { JsonObject, SegmentJson } from './format.wire.ts';
import type { FieldJson, SceneMetaJson } from './ports.ts';
import { segmentTitle } from './segment-title.wire.ts';

const text: FieldJson = { kind: 'text', label: '글', description: null };
const list = (item: FieldJson): FieldJson => ({ kind: 'list', description: null, item });
const box: FieldJson = {
	kind: 'variant', tag: 'kind', label: '상자', description: null,
	cases: { image: { alt: text }, text: { body: text } }
};
const scene = (fields: Record<string, FieldJson>): SceneMetaJson => ({
	id: 'board', version: 1, name: '보드', kind: 'slide', fields, anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
});
const segment = (props: JsonObject): SegmentJson => ({ id: 'secret-id', scene: 'board', sceneVersion: 1, seed: 0, props, beats: [] });

it.each<[string, JsonObject, Record<string, FieldJson>, string]>([
	['제목 칸이 먼저다', { label: '머리글', title: '강의 길이' }, { label: text, title: text }, '강의 길이'],
	['제목이 빈칸뿐이면 다음 글을 쓴다', { title: ' \n', note: '설명' }, { title: text, note: text }, '설명'],
	['자유 배치는 상자의 첫 글이다. 앞의 그림 설명이나 빈 글은 건너뛴다',
		{ boxes: [{ kind: 'image', alt: '사진' }, { kind: 'text', text: '' }, { kind: 'text', text: '둘째 글' }] }, { boxes: list(box) }, '둘째 글'],
	['제목 칸이 없으면 장면이 선언한 차례의 첫 글 칸이다. 파일에 적힌 차례나 수 칸은 보지 않는다',
		{ note: '뒤', value: '42', size: 3 }, { size: { ...text, kind: 'boolean' }, value: text, note: text }, '42'],
	['목록과 갈래 안은 앞에서부터 찾는다',
		{ rows: [[''], ['', '셋째']], items: [{ kind: 'text', body: '뒤' }] }, { rows: list(list(text)), items: list(box) }, '셋째'],
	['갈래는 고른 갈래의 칸만 본다', { item: { kind: 'text', alt: '아닌 글', body: '맞는 글' } }, { item: box }, '맞는 글'],
	['글이 하나도 없으면 장면 이름이다', { title: '', note: null }, { title: text, note: text }, '보드'],
	['여러 줄과 겹친 빈칸은 한 줄로 적는다', { title: ' 한 줄\n두  줄 ' }, { title: text }, '한 줄 두 줄'],
	['굵게 적는 표시는 빼고, 짝이 없는 별표는 둔다', { title: '이제 **고정된 건물**이 아니다 2 ** 3' }, { title: text }, '이제 고정된 건물이 아니다 2 ** 3']
])('%s', (_, props, fields, title) => {
	expect(segmentTitle(segment(props), scene(fields))).toBe(title);
});

it('장면이 없으면 제목이나 상자의 글을 쓰고, 그것도 없으면 장면 id다. 구간 id는 어디에도 없다', () => {
	expect(segmentTitle(segment({ boxes: [{ text: '남은 글' }] }), undefined)).toBe('남은 글');
	expect(segmentTitle(segment({ note: '선언을 모르는 글' }), undefined)).toBe('board');
});
