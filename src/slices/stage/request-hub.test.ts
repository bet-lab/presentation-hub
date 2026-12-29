import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ObjectPicker } from './object-picker.client.ts';
import { standingPicture } from './request-desk-harness.client.ts';
import { documentRequestHub } from './request-hub.client.ts';

// 발표 문서가 허브에 묻고 보내는 길. 허브의 답만 시험이 정한다.

const page = (boot: object): string => `<!doctype html><script id="ph-boot" type="application/json">${JSON.stringify(boot)}</script>`;
const opened = { deck: { id: 'demo', title: '처음' }, scenes: {}, presenter: '/decks/demo/presenter?copy=1' };
const picker: ObjectPicker = { find: () => null, prepare: async () => {}, warm: async () => {}, release: () => {} };

/** opened 를 연 문서가 다시 불렀을 때 이 답을 받으면 새 내용이 있다고 보는지 */
const renewed = async (answer: () => Response) => {
	document.body.innerHTML = page(opened);
	vi.stubGlobal('fetch', async () => answer());
	return documentRequestHub(window, async () => null, picker).renewed();
};
afterEach(() => {
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

/** 이 답을 하는 허브 */
const answering = (answer: () => Response) => {
	vi.stubGlobal('fetch', async () => answer());
	return documentRequestHub(window, async () => null, picker);
};
/** 본문이 오다 끊긴 답 */
const cut = (status: number): Response => new Response(new ReadableStream({ pull: (body) => body.error(new Error('연결이 끊겼다')) }), { status });

describe('요청을 읽고 보내기', () => {
	it('실험의 요청 목록 대신 등록 가능 여부만 묻고 잘못된 권한 값은 버린다', async () => {
		const url = '/api/w/paper/requests';
		const access = { writable: false, held: false, canCreate: true };
		vi.stubGlobal('fetch', async (path: string) => path === url + '?access=1' ? Response.json(access) : new Response(null, { status: 404 }));
		const hub = documentRequestHub(window, async () => null, picker);
		expect(await hub.access?.(url)).toEqual(access);
		expect(await answering(() => Response.json({ ...access, canCreate: 'yes' })).access?.(url)).toBeNull();
	});

	it('요청 조회와 새 내용 비교 각각의 취소 신호를 fetch에 그대로 넘긴다', async () => {
		const fetch = vi.fn<typeof window.fetch>(async () => new Response('', { status: 404, headers: { 'X-Hub-Request-Undo': 'open' } }));
		vi.stubGlobal('fetch', fetch);
		const hub = documentRequestHub(window, async () => null, picker);
		const reading = new AbortController();
		const checking = new AbortController();
		const answer = await hub.read('/api/requests/decks/demo/r1', reading.signal);
		await hub.renewed(checking.signal);
		expect(fetch.mock.calls[0][1]?.signal).toBe(reading.signal);
		expect(fetch.mock.calls[1][1]?.signal).toBe(checking.signal);
		expect(answer).toMatchObject({ status: 404, undo: true });
	});

	it('읽던 본문이 끊기면 거절한다. 빈 요청으로 보면 다시 읽지 않는다', async () => {
		await expect(answering(() => cut(200)).read('/api/requests/decks/demo/r1')).rejects.toThrow('연결이 끊겼다');
		expect(await answering(() => new Response('<p>', { status: 404 })).read('/api/requests/decks/demo/r1')).toEqual({ status: 404, body: null });
	});

	it('보낸 답의 본문이 끊겨도 저장했는지는 상태로 알린다', async () => {
		expect(await answering(() => cut(201)).post('/api/requests', '{}')).toEqual({ status: 201, body: null });
		expect(await answering(() => Response.json({ id: 'r1' }, { status: 201 })).post('/api/requests', '{}')).toEqual({ status: 201, body: { id: 'r1' } });
	});
});

describe('새 내용이 있는지', () => {
	it('덱이나 장면이 달라졌으면 새 내용이다', async () => {
		expect(await renewed(() => new Response(page({ ...opened, deck: { id: 'demo', title: '고침' } })))).toBe(true);
		expect(await renewed(() => new Response(page({ ...opened, scenes: { map: { js: '/g/2/map.js' } } })))).toBe(true);
	});

	it('내용이 같으면 발표자 창의 주소가 달라도 새 내용이 아니다', async () => {
		expect(await renewed(() => new Response(page({ ...opened, presenter: '/decks/demo/presenter' })))).toBe(false);
	});

	it('입장 뒤 저장본 주소로 바뀌면 409만 저장 대기로 구분한다', async () => {
		const original = location.href;
		const hub = answering(() => new Response('', { status: 409 }));
		try {
			expect(await hub.renewed()).toBe(false);
			history.replaceState(null, '', '?source=saved');
			expect(hub.saved).toBe(true);
			expect(await hub.renewed()).toBe('unsaved');
			expect(await renewed(() => new Response('', { status: 404 }))).toBe(false);
			expect(await renewed(() => new Response(page(opened)))).toBe(false);
		} finally {
			history.replaceState(null, '', original);
		}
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

describe('겹친 물체 후보 묻기', () => {
	it('findAll 이 later 면 채비를 마친 뒤 후보 목록을 돌려준다', async () => {
		let ready = false;
		const hit = {
			name: '점', id: '2-1', data: { 계열: '규칙 110' }, from: '/values/1/0', named: true,
			rect: { x: 10, y: 20, w: 10, h: 10 }, code: null
		};
		const reaches: (number | undefined)[] = [];
		const multi: ObjectPicker = {
			find: () => null,
			findAll: (_on, _x, _y, reach) => {
				reaches.push(reach);
				return ready ? [{ element: null, object: hit }] : 'later';
			},
			prepare: async () => { ready = true; },
			warm: async () => {},
			release: () => {}
		};
		const hub = documentRequestHub(window, async () => null, multi);
		const on = await standingPicture();
		const found = await hub.findAll?.(() => ({ on, x: 10, y: 20 }), 18);
		expect(found).toEqual([hit]);
		expect(reaches).toEqual([18, 18]);
	});

	it('요청 목록 응답에서 읽기 전용·저장 보류 상태를 읽는다', async () => {
		vi.stubGlobal('fetch', async () => Response.json({ workspace: null, writable: false, held: true, requests: [] }));
		const hub = documentRequestHub(window, async () => null, picker);
		expect(await hub.access?.('/api/requests')).toEqual({ writable: false, held: true });
	});
});
