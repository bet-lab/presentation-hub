import { describe, expect, it } from 'vitest';
import { namingProblems, type NamedLabel } from './object-names.client.ts';

// 이름표만으로 하는 판정. 보이는 그림에서 이름표를 모으는 일은 실제 브라우저로 그리는 시험(tests/e2e/check-scenes.spec.ts)이 본다.

const label = (name: string | null, id: string | null = null, more: Partial<NamedLabel> = {}): NamedLabel =>
	({ name, id, data: {}, from: null, held: true, ...more });

describe('namingProblems', () => {
	it('이름을 붙이지 않았거나 이름과 번호로 물체 하나가 정해지면 틀린 것이 없다', () => {
		expect(namingProblems([])).toEqual([]);
		expect(namingProblems([
			label('제목'),
			label('막대', '1', { data: { 값: '10' }, from: '/values/0' }),
			label('막대', '2', { data: { 값: '10' }, from: '/values/1' }),
			label('건물', '1')
		])).toEqual([]);
	});

	it('물체 하나를 나눠 그리면 같은 이름과 번호를 여러 번 붙인다. 자료를 한쪽에만 적어도 된다', () => {
		expect(namingProblems([
			label('점', '3', { data: { 값: '41', 단위: 'kW' }, from: '/values/2' }), label('점', '3'), label('점', '3', { data: { 값: '41' } })
		])).toEqual([]);
	});

	it('빈 이름과 번호 없이 여러 번 붙인 이름을 이름마다 한 번 알린다', () => {
		expect(namingProblems([label(''), label('', '2'), label('창문'), label('창문', '2'), label('창문')])).toEqual([
			'이름이 빈 물체가 있다. 이름을 적거나 이름표를 뗀다',
			'물체 「창문」: 같은 이름이 여럿인데 번호가 없는 것이 있다. 물체마다 다른 번호를 붙인다'
		]);
	});

	it('이름과 번호가 같은데 자료나 덱의 자리가 다르면 어긋난 값을 적고, 같은 이름의 나머지는 수만 센다', () => {
		const bars = (from: string) => ['1', '2', '3'].map((id, i) => label('막대', id, { data: { 값: `${from}${i}` }, from: `/values/${from}/${i}` }));
		expect(namingProblems([...bars('0'), ...bars('1')])).toEqual([
			'물체 「막대」 1번: 같은 번호에 다른 값을 적었다(값 00, 10). 다른 물체면 번호를 달리 붙인다. 이런 물체가 2개 더 있다'
		]);
		expect(namingProblems([label('점', '1', { from: '/values/0' }), label('점', '1', { from: '/values/1' })])).toEqual([
			'물체 「점」 1번: 같은 번호에 다른 값을 적었다(덱의 자리 /values/0, /values/1). 다른 물체면 번호를 달리 붙인다'
		]);
	});

	it('덱의 값이 없는 자리를 적었으면 그 자리를 알린다. 이름 없이 자리만 적은 요소도 본다', () => {
		expect(namingProblems([
			label('막대', '9', { from: '/values/9', held: false }), label('막대', '10', { from: '/values/10', held: false }),
			label(null, null, { from: '/titel', held: false }), label(null, null, { from: '/title' })
		])).toEqual([
			'물체 「막대」 9번: 적은 자리 /values/9 에 덱의 값이 없다. 이런 물체가 1개 더 있다',
			'이름 없는 물체: 적은 자리 /titel 에 덱의 값이 없다'
		]);
	});
});
