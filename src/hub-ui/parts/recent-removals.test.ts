/** 「최근 삭제」의 한 줄이 어느 삭제인지 가리는지 본다. */
import { expect, it } from 'vitest';
import { removedNames } from './recent-removals.svelte.ts';

it('한 번에 여럿을 지웠으면 개수와 이름 넷까지 적고, 더 있으면 나머지 개수를 적는다', () => {
	expect(removedNames('애셋', ['표지'], '개')).toBe('애셋 · 표지');
	expect(removedNames('애셋', ['표지', '강'], '개')).toBe('애셋 2개 · 「표지」, 「강」');
	expect(removedNames('애셋', ['표지', '강', '산', '들'], '개')).toBe('애셋 4개 · 「표지」, 「강」, 「산」, 「들」');
	expect(removedNames('슬라이드', ['표지', '강', '산', '들', '비', '눈'], '장')).toBe('슬라이드 6장 · 「표지」, 「강」, 「산」, 「들」 외 2장');
});

it.each(['표지, 강', '「표지」, 「강」', '표지」, 「강', '2개 · 「표지」, 「강」'])('이름이 여럿을 적은 줄처럼 생겨도(%s) 하나를 지운 줄은 여럿을 지운 줄과 다르다', (name) => {
	expect(removedNames('애셋', [name], '개')).not.toBe(removedNames('애셋', ['표지', '강'], '개'));
});

it('여럿이면 긴 이름을 24자까지만 적고, 하나면 그대로 적는다', () => {
	const long = '가'.repeat(24);
	expect(removedNames('슬라이드', [long + '나'], '장')).toBe('슬라이드 · ' + long + '나');
	expect(removedNames('슬라이드', [long, long + '나', '강'], '장')).toBe(`슬라이드 3장 · 「${long}」, 「${long}…」, 「강」`);
});
