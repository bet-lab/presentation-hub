import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ObjectPicker } from './object-picker.client.ts';
import { documentRequestHub } from './request-hub.client.ts';

// 발표 문서가 새 내용이 있는지 보는 길. 다시 받은 문서의 답만 시험이 정한다.

const page = (boot: object): string => `<!doctype html><script id="ph-boot" type="application/json">${JSON.stringify(boot)}</script>`;
const opened = { deck: { id: 'demo', title: '처음' }, scenes: {}, presenter: '/decks/demo/presenter?copy=1' };
const picker: ObjectPicker = { find: () => null, prepare: async () => {}, warm: async () => {}, release: () => {} };

/** opened 를 연 문서가 다시 불렀을 때 이 답을 받으면 새 내용이 있다고 보는지 */
const renewed = async (answer: () => Response): Promise<boolean> => {
	document.body.innerHTML = page(opened);
	vi.stubGlobal('fetch', async () => answer());
	return documentRequestHub(window, async () => null, picker).renewed();
};
afterEach(() => {
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

describe('새 내용이 있는지', () => {
	it('덱이나 장면이 달라졌으면 새 내용이다', async () => {
		expect(await renewed(() => new Response(page({ ...opened, deck: { id: 'demo', title: '고침' } })))).toBe(true);
		expect(await renewed(() => new Response(page({ ...opened, scenes: { map: { js: '/g/2/map.js' } } })))).toBe(true);
	});

	it('내용이 같으면 발표자 창의 주소가 달라도 새 내용이 아니다', async () => {
		expect(await renewed(() => new Response(page({ ...opened, presenter: '/decks/demo/presenter' })))).toBe(false);
	});

	it('고치다 열리지 않게 된 덱으로는 바꾸지 않는다', async () => {
		expect(await renewed(() => new Response(page({ errors: [{ rule: 'prop-field' }] })))).toBe(false);
		expect(await renewed(() => new Response('', { status: 404 }))).toBe(false);
		expect(await renewed(() => new Response('<!doctype html><p>없음</p>'))).toBe(false);
	});

	it('허브가 답하지 못하면 없다고 하지 않고 거절한다', async () => {
		await expect(renewed(() => new Response('', { status: 503 }))).rejects.toThrow('허브가 답하지 못했다');
	});
});
