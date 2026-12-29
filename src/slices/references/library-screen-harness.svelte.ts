import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { SvelteURLSearchParams } from 'svelte/reactivity';
import { onTestFinished, vi } from 'vitest';
import LibraryScreen from './LibraryScreen.svelte';
import type { Readers } from './browser.client.ts';
import type { LibraryItemJson } from './item.wire.ts';
import { readMembers } from './screen.wire.ts';

/** 시험에서 지어낸 항목의 공통 칸. */
export const fields = {
	v: 1 as const, tags: [], media: [], collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' }
};
/** 숫자마다 다른 매체 참조. 화면에서는 /media/ 뒤에 같은 숫자 64개가 온다. */
export const media = (digit: number) => 'media:' + String(digit).repeat(64);

/** 꼭 있어야 하는 자리. 없으면 시험이 여기서 멈춘다. */
export function part<E extends Element = HTMLElement>(root: ParentNode, selector: string): E {
	const found = root.querySelector<E>(selector);
	if (!found) throw new Error(`「${selector}」 자리가 없다`);
	return found;
}

/** 타이머 하나가 돌 만큼만 기다린다. */
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * 참고 화면을 문서에 붙여 띄우고 목록과 항목 파일을 돌려주는 허브를 대신한다. 이 화면의 시험들만 부르고, 부르는 시험은 $app 의 대역을
 * 먼저 건다. 주소는 시험이 읽고 바꿀 수 있게 상태로 든다. 묶음 줄의 모양과 진술은 이 시험에서 보지 않는다.
 */
export async function showLibrary(items: LibraryItemJson[], query = '', reply?: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		const item = items.find(({ id }) => url === '/api/library/items/' + id);
		return reply?.(url, init) ?? Response.json(item ?? {
			items, reasons: { v: 1, like: ['여백'], dislike: ['가독성'] }, sets: [], statements: [], statementTags: [], writable: true
		}, { headers: { etag: '"one"' } });
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', Object.assign(function open() {
		return Object.assign(new EventTarget(), { readyState: 1, close() {} });
	}, { OPEN: 1, CLOSED: 2 }));
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	// jsdom에는 자리가 없다. 무엇을 어떻게 보이려 했는지만 남긴다.
	const scrolls: { element: Element; options: unknown }[] = [];
	Element.prototype.scrollIntoView = function record(options) { scrolls.push({ element: this, options }); };

	let current = $state(query);
	const target = document.createElement('main');
	document.body.append(target);
	const blank = Object.assign(() => ({}), {});
	const readers: Readers = {
		group: (id, raw) => { const set = readMembers(raw); return set && { id, about: [], ...set }; }, statement: () => null,
		format: (raw) => typeof raw === 'object' && raw && 'item' in raw ? 'item:' + raw.item + ('piece' in raw ? '/' + raw.piece : '') : null
	};
	const screen = mount(LibraryScreen, { target, props: {
		api: '/api/library', eventsUrl: '/events', generation: { id: 'one', scenes: [] }, pending: false,
		refresh: async () => {}, readers, GroupView: blank, Row: blank,
		// 요청 칸 대신 요청이 받은 대상과 그 대상의 편집 권한을 적는다.
		requests: createRawSnippet((aim: () => unknown, writable: () => boolean | null) => ({ render: () => '<i data-requested></i>', setup: (node) => {
			$effect(() => { node.textContent = readers.format(aim()); node.setAttribute('data-writable', String(writable())); });
		} })),
		add: createRawSnippet(() => ({ render: () => '<i data-add></i>' })),
		get query() { return current; },
		move: async (search: string) => { current = search; }
	} });
	flushSync();
	onTestFinished(async () => {
		await unmount(screen);
		target.remove();
		vi.unstubAllGlobals();
	});
	await settle();

	/** 이름이 같은 단추가 여럿이면 시험이 잘못 고른 것이다. */
	function button(name: string, root: ParentNode = document) {
		const found = [...root.querySelectorAll('button')].filter((one) => (one.getAttribute('aria-label') ?? one.textContent.trim()) === name);
		if (found.length !== 1) throw new Error(`「${name}」 단추가 ${found.length}개다`);
		return found[0];
	}
	/** 목록의 타일. 제목으로 찾는다. */
	function tile(title: string) {
		const found = [...target.querySelectorAll<HTMLButtonElement>('button[data-entry]')].find((one) => one.textContent.includes(title));
		if (!found) throw new Error(`「${title}」 타일이 없다`);
		return found;
	}
	return {
		target, button, tile, scrolls, query: () => Object.fromEntries(new SvelteURLSearchParams(current)),
		/** 묶음이나 거르개를 바꾼 주소로 옮긴다. */
		async go(search: string) { current = search; await settle(); },
		async press(key: string, on: Element = document.activeElement ?? document.body) {
			const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			on.dispatchEvent(event);
			await settle();
			return event.defaultPrevented;
		},
		async click(on: string | HTMLElement, root?: ParentNode) {
			(typeof on === 'string' ? button(on, root) : on).click();
			await settle();
		}
	};
}
