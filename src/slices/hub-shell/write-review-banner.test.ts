/** 쓰기 중지 배너가 무엇을 왜 멈췄는지와 바뀐 파일의 수를 말하는지 본다. 검토하고 처리하는 흐름은 tests/e2e/write-review.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FIRST_CHECK_DELAY } from './first-check.client.ts';
import { showWriteReview } from './write-review-harness.client.ts';

vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

let close: (() => Promise<void>) | undefined;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
	vi.useRealTimers();
	await close?.();
	close = undefined;
	vi.unstubAllGlobals();
});

async function open(answer: object) {
	vi.stubGlobal('fetch', vi.fn(async () => Response.json(answer, { headers: { etag: '"version:1"' } })));
	close = showWriteReview();
	await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY);
	return vi.waitFor(() => {
		const banner = document.querySelector('[data-testid="write-review-status"]');
		if (!banner) throw new Error('배너가 없다');
		return { banner, title: banner.querySelector('h2')?.textContent, said: document.querySelector('[role=status]')?.textContent?.trim() };
	});
}
const buttons = (banner: Element) => [...banner.querySelectorAll('button')].map((one) => one.textContent.trim());

// 「새 덱」 사이는 줄을 바꾸지 않는 빈칸이다
const why = '허브 밖에서 파일이 바뀌어 저장, 새\u00a0덱, 삭제를 멈췄습니다';

it('허브 밖의 변경은 무엇을 왜 멈췄는지 말하고 검토를 연다', async () => {
	const { banner, title, said } = await open({
		state: 'changed', message: '바뀐 파일을 검토해 받아들이거나 버리면 다시 저장할 수 있습니다.',
		changes: [{ path: 'decks/demo/deck.json', kind: 'modified', before: null, after: null }]
	});
	expect(title).toBe(why);
	expect(said).toBe(why + '. 바뀐 파일 1개.');
	expect(banner.textContent).toContain('받아들이거나 버리면 다시 저장할 수 있습니다.');
	expect(buttons(banner)).toEqual(['변경 검토']);
});

it('한꺼번에 검토할 수 없으면 전체 개수와 앞의 이름을 보인다', async () => {
	const names = ['decks/a/deck.json', 'decks/b/deck.json'];
	const { banner, title, said } = await open({ state: 'blocked', message: '바뀐 파일이 36개라 여기에서 검토할 수 없습니다.', changes: [], files: { count: 36, names } });
	expect(title).toBe(why);
	expect(said).toBe(why + '. 바뀐 파일 36개.');
	expect([...banner.querySelectorAll('li')].map((one) => one.textContent)).toEqual([...names, '외 34개']);
	expect(buttons(banner)).toEqual(['상태 다시 확인']);
});

it('파일이 아닌 이유로 멈추면 바깥 변경이라고 하지 않고 서버가 적은 이유를 그대로 보인다', async () => {
	const message = 'Git 인덱스가 잠겨 있습니다(index.lock).';
	const { banner, title } = await open({ state: 'blocked', message, changes: [] });
	expect(title).toBe('저장, 새\u00a0덱, 삭제를 멈췄습니다');
	expect(banner.textContent).toContain(message);
	expect(banner.querySelector('li')).toBeNull();
});
