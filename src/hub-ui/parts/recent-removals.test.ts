/** 「최근 삭제」의 한 줄이 어느 삭제인지 가리는지 본다. */
import { expect, it } from 'vitest';
import { namesOf } from './recent-removals.svelte.ts';

it('한 번에 지운 것의 이름을 넷까지 적고, 더 있으면 나머지 개수를 적는다', () => {
	expect(namesOf(['표지'], '개')).toBe('표지');
	expect(namesOf(['표지', '강'], '개')).toBe('표지, 강');
	expect(namesOf(['표지', '강', '산', '들'], '개')).toBe('표지, 강, 산, 들');
	expect(namesOf(['표지', '강', '산', '들', '비', '눈'], '장')).toBe('표지, 강, 산, 들 외 2장');
});

it('여럿이면 긴 이름을 24자까지만 적고, 하나면 그대로 적는다', () => {
	const long = '가'.repeat(24);
	expect(namesOf([long + '나'], '장')).toBe(long + '나');
	expect(namesOf([long, long + '나', '강'], '장')).toBe(`${long}, ${long}…, 강`);
});
