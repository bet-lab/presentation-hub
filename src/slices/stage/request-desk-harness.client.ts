import { vi } from 'vitest';
import { deckBoot, flush, start, type Harness } from './deck-player-harness.client.ts';
import type { ObjectStage } from './object.client.ts';
import type { FoundObject } from './object.wire.ts';
import type { RequestHub } from './request-desk.client.ts';
import type { RequestWrite } from './request-rows.client.ts';
import type { RequestAccessJson, RequestMarkJson, SpotJson } from './slide-request.wire.ts';

// 발표 화면에서 요청을 남기는 시험들(request-desk*.test.ts)이 함께 쓰는 가짜 허브와 손. 시험 파일만 부른다.
// 덱은 deck-player-harness 의 것이다. 구간 둘(s1 은 도착과 진행도 0.5 의 멈춤점, s2 는 진행도 1 에서 도착)이고 캔버스는 1280×800 이다.
// 화면의 상자는 모두 (100, 50) 에서 시작하는 640×400 으로 둔다. 화면의 1px 이 덱의 2px 이다.

export const requests = { url: '/api/w/draft/requests', deck: 'demo', events: '/w/draft/events', ask: '이 덱의 요청을 기다렸다가 고쳐 줘' };

/** 발표에서 R로 요청을 연 순간 허브가 물체 탐색을 준비하는 실제 그림을 받는다. */
export async function standingPicture(): Promise<ObjectStage> {
	const pictures: ObjectStage[] = [];
	const player = start({ boot: deckBoot('present', { requests }), hub: { warm: (on) => pictures.push(on) } });
	player.begin(0);
	await player.deck.ready();
	await press('KeyR');
	const picture = pictures.at(-1);
	if (!picture) throw new Error('요청할 그림이 열리지 않았다');
	return picture;
}

export type Answer = Awaited<ReturnType<RequestHub['post']>>;
type Reading = Awaited<ReturnType<RequestHub['read']>>;
type Comparison = Awaited<ReturnType<RequestHub['renewed']>>;
type Reply<T = Answer> = () => Promise<T> | T;
/** 허브에 보낸 것 */
export type Sent = { path: string; body: { deck: string; text: string; target: Pick<SpotJson, 'segment' | 'beat'> & { marks?: RequestMarkJson[] } } };

/** 요청 파일의 상태와 답 */
type StoredJson = { status: 'open' | 'doing' | 'done'; reply?: string };

type Wrote = Awaited<ReturnType<RequestHub['write']>>;
/** 목록의 한 줄 */
export type ListRowJson = {
	deck: string; id: string; etag: string; place?: { number?: number } | null;
	request: { at: string; text: string; status: 'open' | 'doing' | 'done'; reply?: string; target: { segment?: string; beat?: number } };
};
/** 이 덱의 첫 구간을 가리킨 대기 중인 요청 */
export const row = (id: string, text: string, more: Partial<ListRowJson['request']> = {}, etag = `"${id}"`): ListRowJson =>
	({ deck: 'demo', id, etag, request: { at: '2026-12-29T01:00:00.000Z', text, status: 'open', target: { segment: 's1' }, ...more } });

/** 가짜 허브. 저장한 요청은 r1, r2 … 의 id 를 받고 열린 채로 있다 */
export type FakeHub = {
	readonly sent: Sent[];
	/** 요청 파일. id 로 찾는다 */
	readonly stored: Map<string, StoredJson>;
	/** 다음에 보낸 것부터 이 답을 받는다 */
	next: Reply;
	/** 요청을 이렇게 바꾸고 알린다. null 이면 파일을 지운다 */
	change(id: string, stored: StoredJson | null): Promise<void>;
	/** 내용이 빈 알림(덱 저장, 빌드, 요청 목록)을 보낸다 */
	notify(name: string): Promise<void>;
	/** 문서를 지금 다시 부르면 새 내용이 열린다 */
	renewed: Comparison | Promise<Comparison>;
	/** 끊겼던 알림을 잇는다. 끊긴 동안의 변경 알림은 다시 오지 않는다 */
	reconnect(): Promise<void>;
	/** renewed 를 물은 수 */
	asked: number;
	/** 허브가 잠깐 답하지 못한다. 읽으면 503 이고 새 내용이 있는지도 알 수 없다 */
	down: boolean;
	/** 요청마다 파일 대신 돌려줄 답. id 로 찾는다 */
	readonly answers: Map<string, Reply<Reading>>;
	/** 마지막 조회와 비교에서 허브까지 전해진 취소 신호 */
	readonly reading: Map<string, AbortSignal | undefined>;
	checking: AbortSignal | undefined;
	/** 듣고 있는 연결의 주소 */
	readonly listening: string[];
	/** 허브의 요청 목록. 다른 사람이 남긴 것도 있다 */
	rows: ListRowJson[];
	/** 목록을 고칠 수 있는 공간인지 */
	writable: boolean;
	/** 저장이 잠시 보류된 공간인지 */
	held: boolean;
	/** 목록을 읽은 수 */
	lists: number;
	/** 고치고 지우고 되돌리려 보낸 것 */
	readonly writes: ({ path: string } & RequestWrite)[];
	/** 다음 쓰기의 답 */
	wrote: (change: RequestWrite) => Promise<Wrote> | Wrote;
	/** 그 점에서 찾을 물체 */
	found: FoundObject | null | (() => Promise<FoundObject | null>);
	/** 그 점에서 겹치거나 가까이 있는 후보 물체 목록(없으면 found 를 쓴다) */
	foundAll: readonly FoundObject[] | null | ((reach?: number) => Promise<readonly FoundObject[]> | readonly FoundObject[]);
	/** 문서를 다시 부른 수 */
	reloads: number;
	/** 저장 전 발표 사본(?copy=)인지 */
	copy: boolean;
	/** 요청 주소의 쓰기 가능 상태. 응답을 늦추거나 확인하지 못한 경우도 재현한다. */
	access: RequestAccessJson | Promise<RequestAccessJson> | null;
	/** 이 탭에 간직한 글 */
	kept: string | null;
	/** 문서를 떠난다. 간직할 것이 없으면 kept 는 그대로다 */
	leave(): void;
};

/** 요청을 받을 곳이 있는 발표 문서와 그 허브. kept 는 앞 문서가 간직한 글이고, at 은 주소의 해시에 적힌 자리다 */
export async function present({ kept = null, at = 0, copy = false, ...o }: { kept?: string | null; at?: number; copy?: boolean } & Parameters<typeof start>[0] = {}): Promise<{ h: Harness; hub: FakeHub }> {
	vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 640, 400));
	const stored = new Map<string, StoredJson>();
	const listeners = new Set<{ opened(): void; heard(name: string, data: string): void }>();
	const heard = (name: string, data: string): void => { for (const one of [...listeners]) one.heard(name, data); };
	let keep: (() => string | null) | null = null;
	const hub: FakeHub = {
		sent: [],
		stored,
		next: () => {
			const id = `r${stored.size + 1}`;
			stored.set(id, { status: 'open' });
			return { status: 201, body: { id } };
		},
		change: async (id, next) => {
			if (next === null) stored.delete(id);
			else stored.set(id, next);
			heard('requests', JSON.stringify({ deck: 'demo', id }));
			await flush();
		},
		notify: async (name) => {
			heard(name, '{}');
			await flush();
		},
		reconnect: async () => {
			for (const one of [...listeners]) one.opened();
			await flush();
		},
		renewed: false,
		asked: 0,
		down: false,
		answers: new Map(),
		reading: new Map(),
		checking: undefined,
		listening: [],
		rows: [],
		writable: true,
		held: false,
		lists: 0,
		writes: [],
		wrote: () => ({ status: 200, body: null, etag: '"new"' }),
		found: null,
		foundAll: null,
		copy,
		access: null,
		reloads: 0,
		kept,
		leave: () => { hub.kept = keep?.() ?? hub.kept; }
	};
	const h = start({
		boot: deckBoot('present', { requests }),
		reload: () => { hub.reloads += 1; },
		...o,
		hub: {
			saved: o.hub?.saved,
			post: async (path, body) => {
				hub.sent.push({ path, body: JSON.parse(body) });
				return hub.next();
			},
			write: async (path, change) => {
				hub.writes.push({ path, ...change });
				return hub.wrote(change);
			},
			read: async (path, signal) => {
				if (path === requests.url) {
					hub.lists += 1;
					return hub.down ? refused(503, null) : { status: 200, body: { writable: hub.writable, held: hub.held, requests: structuredClone(hub.rows) } };
				}
				const id = path.split('/').at(-1) ?? '';
				hub.reading.set(id, signal);
				const [file, answer] = [stored.get(id), hub.answers.get(id)];
				if (!path.startsWith(`${requests.url}/decks/demo/`)) throw new Error(`모르는 주소: ${path}`);
				if (hub.down) return refused(503, null);
				if (answer !== undefined) return answer();
				return file === undefined ? { status: 404, body: null } : { status: 200, body: file };
			},
			listen: (path, opened, heard) => {
				hub.listening.push(path);
				const listener = { opened, heard };
				listeners.add(listener);
				opened();
				return () => {
					hub.listening.splice(hub.listening.indexOf(path), 1);
					listeners.delete(listener);
				};
			},
			renewed: async (signal) => {
				hub.checking = signal;
				hub.asked += 1;
				if (hub.down) throw new Error('허브가 답하지 못했다');
				return hub.renewed;
			},
			find: async (picture) => {
				if (picture() === null) return null;
				return typeof hub.found === 'function' ? hub.found() : hub.found;
			},
			findAll: async (picture, reach) => {
				if (picture() === null) return [];
				if (hub.foundAll !== null) return typeof hub.foundAll === 'function' ? hub.foundAll(reach) : hub.foundAll;
				const one = typeof hub.found === 'function' ? await hub.found() : hub.found;
				return one ? [one] : [];
			},
			copy,
			access: async () => hub.access,
			take: () => {
				const taken = hub.kept;
				hub.kept = null;
				return taken;
			},
			leaving: (ask) => {
				keep = ask;
				return () => { keep = null; };
			}
		}
	});
	h.begin(at);
	await flush();
	return { h, hub };
}

/** 답을 붙잡아 둔 허브. done 이 답을 놓는다 */
export function held(response: () => Answer): { answer: () => Promise<Answer>; done(): Promise<void> } {
	const waiting = Promise.withResolvers<Answer>();
	return { answer: () => waiting.promise, done: async () => { waiting.resolve(response()); await flush(); } };
}
export const refused = (status: number, body: unknown): Answer => ({ status, body });

/** 이름과 코드 줄이 있는 물체. 둘레는 덱의 px 이다 */
export const thing = (name: string, x: number, y: number): FoundObject => ({
	name, id: null, data: { value: '3' }, from: '/title', named: true, rect: { x, y, w: 100.4, h: 50 },
	code: { file: 'scenes/a/index.ts', line: 7, nth: 2, of: 3, by: [] }
});

const find = <T extends Element>(h: Harness, selector: string): T => {
	const found = h.root.querySelector<T>(selector);
	if (found === null) throw new Error(`${selector} 가 없다`);
	return found;
};
export const box = (h: Harness): HTMLFormElement => find(h, 'form.ph-request');
export const field = (h: Harness): HTMLTextAreaElement => find(h, '.ph-request textarea');
export const send = (h: Harness): HTMLButtonElement => find(h, '.ph-request-send');
export const cancel = (h: Harness): HTMLButtonElement => find(h, '.ph-request .ph-request-actions button[type="button"]');
export const opener = (h: Harness): HTMLButtonElement => find(h, 'button.ph-slide-request');
export const back = (h: Harness): HTMLButtonElement => find(h, '.ph-request-head button');
export const layer = (h: Harness): HTMLElement => find(h, '.ph-pointing');
export const aim = (h: Harness): HTMLElement => find(h, '.ph-aim');
export const name = (h: Harness): string | null => find(h, '.ph-request-name').textContent;
export const problem = (h: Harness): string | null => find(h, '.ph-request-problem').textContent;
export const marksList = (h: Harness): HTMLElement[] => [...h.root.querySelectorAll<HTMLElement>('.ph-request-mark')];
export const firstMark = (h: Harness): HTMLElement => find(h, '.ph-request-mark');
export const parked = (h: Harness): HTMLElement | null => h.root.querySelector<HTMLElement>('.ph-request-parked');
export const coverNote = (h: Harness): HTMLElement | null => h.root.querySelector<HTMLElement>('.ph-request-cover');
export const toggleCollapse = (h: Harness): HTMLButtonElement | null => h.root.querySelector<HTMLButtonElement>('[data-request-act="toggle"]');
/** 요청 탭과 그 안의 줄. 목록의 단추는 하는 일의 이름으로 누른다 */
export const tab = (h: Harness): HTMLElement => find(h, '.ph-request-tab');
export const line = (h: Harness, id: string): HTMLElement | null => tab(h).querySelector<HTMLElement>(`[data-request-id="${id}"]`);
export const hit = async (h: Harness, act: string, id?: string): Promise<void> => {
	const from = id === undefined ? tab(h) : line(h, id);
	const button = from?.querySelector<HTMLButtonElement>(`[data-list-act="${act}"]`);
	if (!button) throw new Error(`${act} 단추가 없다`);
	button.click();
	await flush();
};
/** 고치는 줄의 글 칸 */
export const editor = (h: Harness, id = 'a'): HTMLTextAreaElement | null => line(h, id)?.querySelector('textarea') ?? null;

/** 상태 줄의 글과 덧붙인 글, 단추. 보이지 않으면 null 이다 */
export const status = (h: Harness): { text: string; detail: string | null; acts: string[] } | null => {
	const line = find<HTMLElement>(h, '.ph-request-status');
	if (line.hidden) return null;
	return {
		text: line.querySelector('p')?.textContent ?? '',
		detail: line.querySelector('.ph-request-detail')?.textContent ?? null,
		acts: [...line.querySelectorAll('button')].map((button) => button.dataset.act ?? '')
	};
};
/** 상태 줄의 단추를 누른다 */
export const act = async (h: Harness, which: string): Promise<void> => {
	find<HTMLButtonElement>(h, `.ph-request-status [data-act="${which}"]`).click();
	await flush();
};
/** 초점이 있는 곳(없으면 문서)에서 키를 누른다 */
export const press = async (code: string, init: KeyboardEventInit = {}): Promise<void> => {
	const target = document.activeElement ?? document.body;
	target.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true, ...init }));
	target.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }));
	await flush();
};
/** 칸을 열어 적고 남긴다. 탭은 남긴 뒤에도 열려 있으므로 Esc 로 닫는다. 닫지 않은 탭은 request-desk-list.test.ts 가 본다 */
export const leave = async (h: Harness, text: string): Promise<void> => {
	if (box(h).hidden) await press('KeyR');
	field(h).value = text;
	send(h).click();
	await flush();
	if (!box(h).hidden && field(h).value === '') await press('Escape');
};
/** 층의 그 화면 자리에서 포인터 사건을 낸다 */
const point = (h: Harness, type: string, x: number, y: number, init: PointerEventInit = {}): void => {
	layer(h).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, ...init }));
};
export const hover = async (h: Harness, x: number, y: number): Promise<void> => {
	point(h, 'pointermove', x, y);
	await flush();
};
/** 누르고 뗀다. to 가 있으면 그리로 끌어서 뗀다 */
export const tap = async (h: Harness, [x, y]: [number, number], [toX, toY]: [number, number] = [x, y], init: PointerEventInit = {}): Promise<void> => {
	point(h, 'pointerdown', x, y, init);
	if (toX !== x || toY !== y) point(h, 'pointermove', toX, toY, init);
	point(h, 'pointerup', toX, toY, init);
	await flush();
};
