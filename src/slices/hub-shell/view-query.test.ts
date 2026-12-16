import { describe, expect, it } from 'vitest';
import { ViewQuery } from './view-query.values.ts';

describe('보기 상태의 물음', () => {
	it('? 뒤의 이름 하나를 읽는다. 없으면 null 이다', () => {
		const query = ViewQuery.of('?view=table&q=%ED%95%9C');
		expect(query.get('view')).toBe('table');
		expect(query.get('q')).toBe('한');
		expect(query.get('sort')).toBeNull();
	});

	it('이름 하나를 더하거나 바꾸고 나머지 이름과 차례를 지킨다', () => {
		expect(ViewQuery.of('').with('view', 'table').search).toBe('?view=table');
		expect(ViewQuery.of('?q=a&view=cards&sort=title').with('view', 'table').search).toBe('?q=a&view=table&sort=title');
	});

	it('null 이나 빈 값을 주면 그 이름을 지운다. 남은 이름이 없으면 ? 도 없다', () => {
		expect(ViewQuery.of('?q=a&view=table').with('view', null).search).toBe('?q=a');
		expect(ViewQuery.of('?view=table').with('view', '').search).toBe('');
		expect(ViewQuery.of('').with('view', null).search).toBe('');
	});

	it('값은 주소의 꼴로 적는다', () => {
		expect(ViewQuery.of('').with('q', '작은 규칙&무늬').search).toBe('?q=%EC%9E%91%EC%9D%80+%EA%B7%9C%EC%B9%99%26%EB%AC%B4%EB%8A%AC');
		expect(ViewQuery.of('').with('q', '작은 규칙&무늬').get('q')).toBe('작은 규칙&무늬');
	});

	it('바꾼 물음은 원래 물음을 바꾸지 않는다', () => {
		const query = ViewQuery.of('?view=cards');
		query.with('view', 'table');
		expect(query.get('view')).toBe('cards');
	});
});
