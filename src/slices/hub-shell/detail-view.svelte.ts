// 상세나 크게 보기를 여닫는 방문 기록. 닫힌 화면에서 여는 이동만 기록에 쌓아, 뒤로 가기가 화면을 떠나지 않고 연 것만 닫게 한다.
// 연 채로 항목을 넘기거나 거르개와 검색을 바꾸는 이동은 지금 기록을 바꿔 쓴다. 닫기 단추와 Esc 는 쌓은 기록을 되짚어 닫아,
// 닫힌 화면이 방문 기록에 두 번 남지 않게 한다.
import { onMount, tick, untrack } from 'svelte';
import { snapshot } from '$app/navigation';
import { page } from '$app/state';
import { ViewQuery } from './view-query.values.ts';
import { currentViewSearch, type ViewState } from './view-state.svelte.ts';

type Search = '' | `?${string}`;
type DetailMove = { replace: boolean; reset: false; shallow: true; state: App.PageState; persistState: true };
type Place = { y: number; id: string };

/** 같은 페이지에서 ? 뒤만 바꿔 이동한다. 페이지의 배선이 제 경로 이름으로 짓는다 */
export type DetailGo = (search: Search, options: DetailMove) => Promise<void>;

const has = (search: string, names: readonly string[]) => names.some((name) => ViewQuery.of(search).get(name) !== null);

/** ? 뒤만 바꾸는 이동의 선택값. 상태는 새로 고쳐도 그 방문 기록에 남는다 */
const shallow = (replace: boolean, state: App.PageState): DetailMove => ({ replace, reset: false, shallow: true, state, persistState: true });

/** 같은 화면에서 보기만 바꾼다. 연 상세는 연 채로 둔다 */
export const keepMove = (): DetailMove => shallow(true, page.state);

/** 화면 밖(명령 팔레트)에서 상세를 연다. 닫힌 화면에서 열면 쌓고, 이미 열려 있으면 바꿔 쓴다 */
export const openMove = (details: readonly string[]): DetailMove =>
	has(currentViewSearch(), details) ? keepMove() : shallow(false, { opened: true });

/** 되짚는 이동이 끝났다는 알림을 기다리는 가장 긴 시간(ms). 다른 이동이 끼어들면 알림이 오지 않는다 */
const LANDING = 1000;

const without = (search: string, names: readonly string[]) =>
	names.reduce((query, name) => query.with(name, null), ViewQuery.of(search)).search;
const place = (focused: Element | null): Place => ({ y: window.scrollY, id: focused?.id ?? '' });
const visible = (element: Element) => {
	const { top, bottom } = element.getBoundingClientRect();
	const middle = (top + bottom) / 2;
	return middle >= 0 && middle <= window.innerHeight;
};

/**
 * 컴포넌트를 만드는 동안 부른다.
 * details 는 상세나 크게 보기가 열렸을 때 주소에 있는 이름, forms 는 목록을 대신하는 입력 양식의 이름이다.
 * 양식은 쌓지 않는다. 얕은 기록을 되짚을 때는 떠나기 전 확인이 불리지 않아 쓰던 글을 잃는다.
 */
export function createDetailView(go: DetailGo, details: readonly string[], forms: readonly string[] = []) {
	/** 이동이 끝나기 전에 먼저 보일 주소 */
	let shown = $state.raw<Search>();
	let moving: Promise<void> | undefined;
	let closing: Promise<void> | undefined;
	/** 되짚는 이동이 끝났다고 알리는 함수와, 닫은 화면을 그리기 전에 읽은 자리 */
	let landed: (() => void) | undefined;
	let leaving: Place | undefined;
	let mounted = false;
	/** 마지막으로 누른 단추와, 상세를 연 단추. Safari 는 누른 단추에 초점을 주지 않아 초점으로는 알 수 없다 */
	let pressed: HTMLElement | null = null;
	let opener: HTMLElement | null = null;
	/** 상세를 떠날 때 연 단추가 옆에 보였는지. 보였으면 연 채로 옮긴 목록의 스크롤을 지킨다 */
	let beside = false;

	const current = (): Search => shown ?? ViewQuery.of(currentViewSearch()).search;
	const step = (search: Search, replace: boolean, state: App.PageState) =>
		moving = go(search, shallow(replace, state));

	function leave() {
		beside = !!opener?.isConnected && visible(opener);
		return place(document.activeElement);
	}

	/** 연 기록을 되짚고, 연 채로 바꾼 것이 있으면 닫힌 기록에 옮긴다. */
	async function retrace(search: Search) {
		await moving;
		const landing = new Promise<void>((resolve) => {
			landed = resolve;
			setTimeout(resolve, LANDING);
		});
		history.back();
		await landing;
		if (mounted && ViewQuery.of(currentViewSearch()).search !== search) await step(search, true, {});
	}

	async function run(search: Search) {
		if (closing) await closing;
		const target = ViewQuery.of(search).search;
		const from = current();
		const opened = has(from, details);
		if (has(target, details) && !opened) {
			opener = pressed;
			try {
				// 양식에서 저장해 여는 상세는 양식이 아니라 목록 위에 쌓는다.
				if (has(from, forms)) {
					shown = target;
					await step(without(from, forms), true, {});
				}
				await step(target, false, { opened: true });
			} finally { shown = undefined; }
		} else if (!has(target, details) && opened && page.state.opened) {
			leaving = leave();
			shown = target;
			try { await (closing = retrace(target)); } finally { closing = shown = leaving = undefined; }
		} else await step(target, true, opened ? page.state : {});
	}

	/** 방문 기록으로 닫거나 다시 열었을 때 스크롤과 초점을 떠나던 자리로 돌린다. */
	async function settle({ y, id }: Place) {
		await tick();
		const back = !has(current(), details) && opener?.isConnected ? opener : null;
		if (!back || !beside || !visible(back)) window.scrollTo(0, y);
		if (document.activeElement === document.body) (back ?? document.getElementById(id))?.focus({ preventScroll: true });
	}

	snapshot({
		id: 'detail-view',
		capture: () => leaving ?? (has(currentViewSearch(), details) ? leave() : place(opener)),
		restore: (saved: Place) => {
			landed?.();
			// 다른 화면에서 돌아온 때의 자리는 SvelteKit 이 돌린다.
			if (mounted) void settle(saved);
		},
		reset: () => landed?.()
	});
	onMount(() => {
		mounted = true;
		const press = (event: MouseEvent) => {
			pressed = event.target instanceof Element ? event.target.closest<HTMLElement>('a, button') : null;
		};
		document.addEventListener('click', press, true);
		return () => {
			mounted = false;
			document.removeEventListener('click', press, true);
		};
	});

	return {
		/** 지금 보일 ? 뒤 */
		get search() { return current(); },
		// 효과 안에서 불러도 그 효과를 주소와 기록의 상태에 묶지 않는다.
		move: (search: Search) => untrack(() => run(search))
	};
}

/** 덱 한 줄의 「모두 보기」는 한 번만 쌓고, 덱 안에서 바꾼 검색·정렬은 그 자리에 둔다. */
export function createSlideView(go: DetailGo): ViewState {
	const view = createDetailView(go, ['from']);
	const query = () => ViewQuery.of(view.search);
	return {
		get: (name) => query().get(name),
		set: (name, value) => view.move(query().with(name, value).search)
	};
}
