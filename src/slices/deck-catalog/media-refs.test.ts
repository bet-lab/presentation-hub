import { describe, expect, it } from 'vitest';
import { readDeckMediaRefs } from './media-refs.wire.ts';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);

const deck = (segments: unknown): string => JSON.stringify({ v: 1, id: 'demo', title: '덱', segments });

describe('readDeckMediaRefs', () => {
	it('구간마다 props 가 가리키는 매체를 구간 차례로 모은다', () => {
		const refs = readDeckMediaRefs(
			deck([
				{ id: 'one', scene: 'two-column', props: { title: '그림', image: `media:${A}` } },
				{ id: 'two', scene: 'title', props: { title: '글' } },
				{ id: 'three', scene: 'pan-board', props: { clip: `media:${B}`, caption: '영상' } }
			])
		);
		expect(refs).toEqual([
			{ segment: 'one', sha256: A },
			{ segment: 'three', sha256: B }
		]);
	});

	it('목록과 객체 안에 든 참조도 적힌 차례로 모으고, 한 구간에서 겹친 것은 한 번만 적는다', () => {
		const refs = readDeckMediaRefs(
			deck([{ id: 'grid', props: { cells: [{ picture: `media:${B}` }, { picture: `media:${A}` }], cover: `media:${B}`, extra: { deep: [[`media:${C}`]] } } }])
		);
		expect(refs).toEqual([
			{ segment: 'grid', sha256: B },
			{ segment: 'grid', sha256: A },
			{ segment: 'grid', sha256: C }
		]);
	});

	it('매체 참조 꼴이 아닌 글은 세지 않는다', () => {
		const props = {
			a: `media:${A.toUpperCase()}`,
			b: `media:${A.slice(1)}`,
			c: `그림은 media:${A} 다`,
			d: A,
			e: 12,
			f: null,
			g: true
		};
		expect(readDeckMediaRefs(deck([{ id: 'none', props }]))).toEqual([]);
	});

	it('구간 id 를 글로 적지 않은 구간은 segment 가 null 이다. props 밖의 참조는 세지 않는다', () => {
		const refs = readDeckMediaRefs(deck([{ props: { image: `media:${A}` } }, { id: 7, props: { image: `media:${B}` } }, { id: 'notes', notes: `media:${C}` }]));
		expect(refs).toEqual([
			{ segment: null, sha256: A },
			{ segment: null, sha256: B }
		]);
	});

	it('구간 목록이 없거나 꼴이 다른 덱은 가리키는 매체가 없다', () => {
		for (const text of ['{}', '[]', 'null', '"글"', JSON.stringify({ segments: 'x' }), deck([null, 3, 'x', []])]) {
			expect(readDeckMediaRefs(text), text).toEqual([]);
		}
	});

	it('JSON 이 아닌 글은 null 이다', () => {
		for (const text of ['', '{ not json', `{"segments": [`]) expect(readDeckMediaRefs(text), text).toBeNull();
	});

	it('아주 깊게 겹친 값도 읽는다', () => {
		let nested: unknown = `media:${A}`;
		for (let depth = 0; depth < 5000; depth++) nested = [nested];
		expect(readDeckMediaRefs(deck([{ id: 'deep', props: { nested } }]))).toEqual([{ segment: 'deep', sha256: A }]);
	});
});
