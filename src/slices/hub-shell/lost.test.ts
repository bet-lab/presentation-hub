import { describe, expect, it } from 'vitest';
import { lostOf, MissingExperiment, MissingPage, UnreadPage } from './lost.values.ts';

const at = (o: Partial<Parameters<typeof lostOf>[0]>) => lostOf({ httpStatus: 404, route: null, name: undefined, message: 'Not Found', ...o });
/** 없는 실험이면 화면에 적을 이름, 아니면 undefined */
const experiment = (o: Parameters<typeof at>[0]) => {
	const lost = at(o);
	return lost instanceof MissingExperiment ? lost.name : undefined;
};
const unread = (o: Parameters<typeof at>[0]) => {
	const lost = at(o);
	return lost instanceof UnreadPage ? lost.detail : undefined;
};

describe('열지 못한 화면이 말할 것', () => {
	it('경로가 없는 주소는 없는 주소다', () => {
		expect(at({})).toBeInstanceOf(MissingPage);
	});

	it('실험의 경로에서 404 면 그 실험이 없는 것이다', () => {
		expect(experiment({ route: '/(hub)/w/[name]/decks', name: 'paper' })).toBe('paper');
		expect(experiment({ route: '/w/[name]', name: 'paper-2' })).toBe('paper-2');
	});

	it('실험의 이름이 될 수 없는 글은 주소에서 화면으로 옮기지 않는다', () => {
		for (const name of ['Draft', 'a b', 'a/b', '지금 이 주소로 가세요', 'a'.repeat(65), '']) {
			expect(experiment({ route: '/w/[name]', name }), name).toBeNull();
		}
	});

	it('그 밖의 실패는 허브가 적은 까닭만 보이고 예외의 글은 보이지 않는다', () => {
		expect(unread({ httpStatus: 503, message: '이 실험의 자동 갱신이 멈췄습니다.' })).toBe('이 실험의 자동 갱신이 멈췄습니다.');
		expect(unread({ httpStatus: 500, message: 'Internal Error' })).toBe('');
	});
});
