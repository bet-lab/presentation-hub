/** 묶음은 이름과 장수만 한 줄로 서고, 설명과 참조 복사는 고른 묶음 것만 편다. */
import { expect, it } from 'vitest';
import { showGroups } from './reference-set-harness.svelte.ts';

it('고르지 않은 묶음은 이름과 장수만 적은 단추 하나다', async () => {
	const { target, chips, toggle, stop } = await showGroups();
	expect(chips.map((chip) => chip.textContent?.trim().replace(/\s+/g, ' '))).toEqual(['차트 화면 3', '표지 0']);
	expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
	expect(target.textContent).not.toContain('연구자');
	expect(target.textContent).not.toContain('에이전트용 주소 복사');
	chips[1].click();
	expect(toggle).toHaveBeenCalledExactlyOnceWith('covers');
	stop();
});

it('고른 묶음의 설명과 참조 복사만 단추 줄 아래에 편다', async () => {
	const { target, chips, copy, toggle, stop } = await showGroups('screens');
	expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
	const open = Array.from(target.querySelectorAll('section'));
	expect(open.map((section) => section.getAttribute('aria-label'))).toEqual(['차트 화면']);
	expect(open[0].textContent).toContain('연구자');
	Array.from(open[0].querySelectorAll('button')).find((button) => button.textContent?.trim() === '에이전트용 주소 복사')?.click();
	expect(copy).toHaveBeenCalledExactlyOnceWith('screens');
	chips[0].click();
	expect(toggle).toHaveBeenCalledExactlyOnceWith('screens');
	stop();
});
