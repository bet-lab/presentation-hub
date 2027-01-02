// 발표 화면에서 보던 그림을 가리켜 고칠 것을 적고, 고친 것을 이어서 본다. 요청은 편집기의 요청과 같은 파일이 되고, 청중이 보던 멈춤점을
// 가리킨다. 보낼 주소와 덱 id 는 서버가 부트 값에 싣고, 구간 id 와 진행도는 편 덱에서 읽는다.
// 어느 슬라이드인지는 칸을 열 때 정한다. 쓰던 글이 남아 있으면 그 글을 쓰던 슬라이드 그대로다. 덱을 넘긴 뒤 다시 열어도 다른 슬라이드의
// 요청이 되지 않는다. 칸이 열려 있는 동안 그림을 세워 두고, 그 슬라이드의 그림에서만 물체를 고른다.
// 넓은 화면에서는 칸이 오른쪽 탭의 맨 위에 놓이고 그 아래에 이 덱의 요청을 보인다. 무대는 탭의 폭만큼 비켜선다. 남긴 뒤에도 탭은 열려 있고
// 초점만 놓아, 넘겨 가며 이어 적는다. 좁은 화면에서는 칸이 그림 위에 접혀 뜨고 목록은 따로 연다.
// 저장은 몇 초 걸린다. 기다리지 않고 다음 요청을 적게 하고, 남기지 못한 글은 까닭과 함께 상태 줄에 내려 둔다.
// 새 내용은 문서를 다시 불러 연다. 저절로 바꾸지 않는다. 쓰던 글과 따라가던 요청은 이 탭에 간직했다가 잇는다.
import type { SlideRequests } from './boot.model.ts';
import type { DeckPosition } from './deck-player.client.ts';
import type { StageEffects } from './effects.client.ts';
import type { ObjectStage } from './object.client.ts';
import { createPointing, type FindObject, type FindObjects } from './pointing.client.ts';
import { createRequestBox, isCompactViewport, UNCERTAIN, type AccessNotice, type MarkMeta } from './request-box.client.ts';
import { createRequestFollow, type FollowHub } from './request-follow.client.ts';
import { createRequestTab } from './request-list.client.ts';
import { formatDraftCopy, requestTarget } from './request-marks.client.ts';
import { createRequestRows, HELD, type RowsHub } from './request-rows.client.ts';
import { createStatusView, statusLine } from './request-status.client.ts';
import { readDesk, readSavedId, type DeskJson, type DraftJson, type HeldJson, type PlaceJson, type RequestAccessJson, type SpotJson } from './slide-request.wire.ts';

/** 다른 글과 자리를 바꿔도 저장 여부를 확인해야 한다는 표시가 초안을 따라간다. */
const uncertainDraft = (draft: DraftJson): HeldJson => ({ draft: { ...draft, uncertain: true }, problem: UNCERTAIN });

/**
 * 보던 슬라이드나 멈춤점이 저장된 덱에 없다. 열어 둔 발표 화면은 덱이 바뀌어도 그대로이고, 저장이 끝나지 않은 덱으로 연 발표(발표 사본)에는
 * 아직 저장되지 않은 것이 있다. 사본은 저장되기 전에 새로고침해도 그대로 열린다
 */
const ABSENT = '저장된 덱에 이 장면이 없어 남기지 못했습니다. 글을 복사해 두고, 덱이 저장된 뒤 새로고침해 주세요.';
/** 서버가 대상 변경(422 마크 불일치·409 충돌)으로 거절했을 때 붙이는 안내 */
const RETRY_GUIDE = '글은 그대로 남아 있습니다. 고치거나 대상을 다시 골라 주세요.';

/** 이 문서와 허브를 잇는 길. 구운 파일에는 없다 */
export type RequestHub = FollowHub & RowsHub & {
	/** JSON 을 보내고 답을 끝까지 읽는다(JSON 이 아니면 body 는 null). 답을 받지 못하면 거절한다 */
	post(path: string, body: string): Promise<{ status: number; body: unknown }>;
	/** 그 점의 물체를 찾는다 */
	find: FindObject;
	/** 그 점(또는 터치 반경 안)의 겹치거나 가까이 있는 후보 물체 목록. 없으면 find 하나로 대신한다 */
	findAll?: FindObjects;
	/** 캔버스에 그린 물체를 찾을 채비를 미리 한다 */
	warm(on: ObjectStage): void;
	/** 이 탭에 간직한 글을 꺼낸다. 꺼낸 것은 지운다 */
	take(): string | null;
	/** 이 문서를 떠날 때 keep 을 불러 받은 글을 이 탭에 간직한다. 돌려준 함수는 그만둔다 */
	leaving(keep: () => string | null): () => void;
	/** 저장을 기다리지 않고 연 발표 사본(?copy=)인지 */
	readonly copy?: boolean;
	/** 작업 파일이 저장본과 일치할 때만 여는 발표인지 */
	readonly saved?: boolean;
	/** 이 주소에 새 요청을 남길 수 있는지 확인한다. 취소하거나 판독하지 못하면 null이다. */
	access?(path: string, signal?: AbortSignal): Promise<RequestAccessJson | null>;
};

/** 덱에서 이 묶음이 쓰는 면 */
export type DeskDeck = {
	position(): DeckPosition | null;
	/** 지금 선 그림. 움직이는 중이면 null 이다 */
	standing(): ObjectStage | null;
	/** 앞으로 가는 중이면 청중이 보는 자리로 건너뛰어 바로 선다 */
	halt(): void;
	/** 덱에서 그 자리의 번호. 그 구간이 없으면 null 이다 */
	find(place: PlaceJson): number | null;
	/** 그 구간이 몇 번째 슬라이드인지(1부터). 덱에 없으면 null 이다 */
	slide(segment: string): number | null;
	seek(at: number): void;
};
/** 무대가 비켜 줄 폭과 높이(px) */
export type Room = { readonly right: number; readonly bottom: number };

export type DeskOptions = {
	onlyShown?: boolean;
	root: HTMLElement;
	effects: Pick<StageEffects, 'now' | 'after'>;
	requests: SlideRequests;
	deck: DeskDeck;
	/** 적는 동안 그림을 세워 둔다 */
	hold(on: boolean): void;
	/** 칸이 열려 그림 위의 누름과 끌기를 이제 이 묶음이 받는다 */
	took(): void;
	/** 탭이 차지한 자리만큼 무대를 비켜 세운다 */
	room(taken: Room): void;
	/** 지금 화면 가리개가 켜져 있는지. 가린 동안에는 강제 해제하지 않고 가리키기를 중단한다 */
	covered?: () => 'black' | 'white' | null;
	copyText(text: string): Promise<void>;
	/** 묻지 않고 이 문서를 다시 부른다 */
	reload(): void;
};

export type RequestDesk = {
	/** 상태 줄과 적는 칸을 담은 묶음 */
	readonly element: HTMLElement;
	/** 새 내용을 열 때 정해 둔 자리. 없으면 null 이다 */
	readonly place: PlaceJson | null;
	/** 칸을 여닫는다. 쓰던 글은 남는다 */
	toggle(): void;
	/** 바로 적게 한다. 열려 있던 탭에서는 글 칸으로 초점만 옮긴다 */
	write(): void;
	/** 그림 위의 누름과 끌기를 다른 도구에 내준다. 열린 칸을 닫고 쓰던 글은 남긴다 */
	release(): void;
	/** 화면의 단추를 숨겨 두었는지(H 키) 받는다. 숨기면 칸을 닫고, 숨겨 둔 동안에는 상태도 보이지 않는다 */
	conceal(on: boolean): void;
	/** 다 고친 요청이 있으면 보던 자리에서 새 내용을 연다 */
	renew(): void;
	/** 덱이 움직이기 시작했거나 새 그림에 닿았다 */
	moved(): void;
	close(): void;
};
export type OpenDesk = (o: DeskOptions) => RequestDesk;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 서버가 거절한 까닭을 사람이 읽을 글로. 까닭을 적지 않은 답이면 남기지 못했다고만 적는다 */
function refusal(code: number, body: unknown): string {
	const { message, issues } = isRecord(body) ? body : {};
	const list = Array.isArray(issues) ? issues.filter(isRecord) : [];
	const targetChange = list.find((issue) => {
		const path = typeof issue.path === 'string' ? issue.path : '';
		const rule = typeof issue.rule === 'string' ? issue.rule : '';
		const msg = typeof issue.message === 'string' ? issue.message.trim() : '';
		if (/\/(?:marks|object)(?:\/|$)/.test(path)) return true;
		if (rule !== '' && rule !== 'request-target' && /target|object|mark|stale|changed|conflict/i.test(rule)) return true;
		return code === 422 && rule === 'request-target' && msg !== '' && path !== '/target/segment' && path !== '/target/beat' && !/덱에 없다|멈추지 않는다/.test(msg);
	});
	if (targetChange !== undefined) {
		const detail = typeof targetChange.message === 'string' && targetChange.message.trim() !== ''
			? targetChange.message.trim()
			: '선택한 대상이 저장된 덱과 달라 남기지 못했습니다.';
		return `${detail} ${RETRY_GUIDE}`;
	}
	if (code === 409) {
		const issue = list.find((issue) => typeof issue.message === 'string' && issue.message.trim() !== '');
		const detail = typeof issue?.message === 'string'
			? issue.message.trim()
			: typeof message === 'string' && message.trim() !== ''
				? message.trim()
				: '대상이 바뀌어 요청을 남기지 못했습니다.';
		if (issue?.rule === 'request-picture') return `${detail} 글은 그대로 남아 있습니다. 발표를 다시 열고 대상을 다시 가리켜 주세요.`;
		return `${detail} ${RETRY_GUIDE}`;
	}
	if (list.some((issue) => issue.rule === 'request-target')) return ABSENT;
	return typeof message === 'string' ? `요청을 남기지 못했습니다. ${message}` : '요청을 남기지 못했습니다.';
}

const sameSpot = (a: SpotJson, b: SpotJson): boolean => a.segment === b.segment && a.beat === b.beat;

/** 청중이 보는 슬라이드. 도착 화면이면 멈춤점을 적지 않는다 */
export const seenSpot = (seen: Pick<DeckPosition, 'seenSegment' | 'seenPage' | 'seenBeat' | 'seenId' | 'seenProgress'>): SpotJson => ({
	slide: seen.seenPage ?? seen.seenSegment + 1, segment: seen.seenId, ...(seen.seenBeat > 0 && { beat: seen.seenProgress })
});

/** 번호가 모두 지금 문서의 그림을 가리킬 때만 보낸다. 확인 값은 저장할 대상 밖에 둔다. */
export const requestBody = (deck: string, draft: DraftJson): string => JSON.stringify({
	deck, target: requestTarget(draft), text: draft.text,
	picture: draft.marks.length ? draft.pictures?.[draft.marks[0].n] : undefined
});

/** 오른쪽 탭의 폭(px) */
const SIDE = 360;
/** 비켜 줄 것이 없다 */
const NONE: Room = { right: 0, bottom: 0 };
/**
 * 열린 모습. side 는 적는 칸과 목록이 함께 있는 오른쪽 탭, float 는 그림 위에 뜬 적는 칸, sheet 는 좁은 화면에서 목록만 펼친 것이다
 */
type Layout = 'side' | 'float' | 'sheet';

const placeOf = ({ segment, beat = 0 }: SpotJson): PlaceJson => ({ segment, progress: beat });

/** 묶음을 만든다. 고르는 층은 뿌리에 달고, element 는 부르는 쪽이 단추 뒤에 단다 */
export function createRequestDesk(o: DeskOptions & { hub: RequestHub }): RequestDesk {
	const doc = o.root.ownerDocument;
	const { hub, deck } = o;
	const before = readDesk(hub.take());
	/** 다시 부르기 전에 칸이 열려 있었다. 첫 그림이 나오면 다시 연다 */
	let reopening = before?.listing === true || before?.open === true && (before.draft !== null || !isCompactViewport(doc));
	// 이전 문서의 보류 목록에는 결과를 모른다는 안내문만 남아 있다.
	let held: readonly HeldJson[] = before?.held.map((row) => !row.draft.uncertain && row.problem === UNCERTAIN ? uncertainDraft(row.draft) : row) ?? [];
	/** 지금 보인 초안의 알림만 잠시 접는다. 새로 실패한 글과 문서를 다시 열 때는 알림이 돌아온다. */
	let hiddenHeld: HeldJson | undefined;
	/** 다른 슬라이드에서 쓰다 닫아 둔 초안. 새 장에서 R 을 열어도 잃지 않고 분리한다 */
	let parked: readonly DraftJson[] = before?.parked ?? [];
	const draftMetas = new WeakMap<DraftJson, ReadonlyMap<number, MarkMeta>>();
	/** 보내고 답을 기다리는 요청 */
	const sending = new Map<DraftJson, Promise<void>>();
	let copied: boolean | null = null;
	let open = false;
	/** 닫혀 있으면 null 이다. sheet 일 때는 적는 칸이 닫혀 있다 */
	let layout: Layout | null = null;
	let holding = false;
	/** 물체를 찾는 동안 칸을 닫거나 글과 대상을 바꾸면 앞 전송을 취소한다. */
	let revision = 0;
	let inserting = false;
	/** 번호까지 확정한 뒤 권한만 기다리는 초안. 조회가 바뀌어도 이 글을 한 번만 보낸다. */
	let pendingSend: DraftJson | null = null;
	let concealed = false;
	let place: PlaceJson | null = null;
	let closed = false;
	let checkingAccess: AbortController | undefined;
	/** 저장 보류가 풀렸는지 다시 물을 때까지의 기다림을 그만둔다 */
	let cancelRecheck: (() => void) | undefined;
	let accessState: RequestAccessJson | null = null;

	/** 일시적인 보류는 풀린 뒤 바로 다시 보낼 수 있다. 읽기 전용일 때만 전송을 막는다. */
	const currentAccess = (): AccessNotice | null => {
		if (accessState?.held === true) {
			return { kind: 'held', message: '저장 보류 중인 공간입니다. 남기지 못하면 글 복사로 전달해 주세요.' };
		}
		if (accessState && !(accessState.canCreate ?? accessState.writable)) {
			return { kind: 'readonly', message: '읽기 전용 공간이라 저장할 수 없습니다. 가리킨 뒤 글 복사로 전달해 주세요.' };
		}
		if (hub.copy === true) {
			return { kind: 'copy', message: '저장 전 사본으로 연 발표입니다. 아직 저장되지 않은 장면은 남기지 못할 수 있어 글 복사를 쓸 수 있습니다.' };
		}
		return null;
	};
	/** 새 조회가 앞 조회를 대체하면 그 답을 기다리지 않고 새 답으로 대기 중인 전송을 처리한다. */
	const checkAccess = (): void => {
		checkingAccess?.abort();
		checkingAccess = undefined;
		cancelRecheck?.();
		cancelRecheck = undefined;
		if (closed || !open || hub.access === undefined) return;
		const controller = new AbortController();
		checkingAccess = controller;
		void hub.access(o.requests.url.path, controller.signal).catch(() => null).then((result) => {
			if (controller.signal.aborted) return;
			checkingAccess = undefined;
			// 다시 묻다 답을 못 받았으면 보류된 채로 둔다
			accessState = result ?? (accessState?.held === true ? accessState : null);
			if (accessState?.held === true) cancelRecheck = o.effects.after(HELD, checkAccess);
			box.access(currentAccess());
			finishSend();
		});
	};

	const coverColor = (): 'black' | 'white' | null => o.covered?.() ?? null;
	/** 이전 문서에서 같은 자리에 두 글을 남겼어도 다른 초안을 덮지 않는다. */
	const parkDraft = (draft: DraftJson, meta: ReadonlyMap<number, MarkMeta>): void => {
		draftMetas.set(draft, new Map(meta));
		parked = [...parked, draft];
	};
	const takeParked = (spot: SpotJson): { readonly draft: DraftJson; readonly meta?: ReadonlyMap<number, MarkMeta> } | null => {
		const found = parked.find((one) => sameSpot(one.spot, spot));
		if (found === undefined) return null;
		parked = parked.filter((one) => one !== found);
		return { draft: found, meta: draftMetas.get(found) };
	};
	const syncParked = (): void => {
		const current = box.spot();
		const other = parked.findLast((one) => current === null || !sameSpot(one.spot, current));
		if (other === undefined) {
			box.parked(null);
			return;
		}
		const label = current !== null && other.spot.slide === current.slide
			? `${other.spot.slide}번 다른 멈춤점 초안 이어쓰기`
			: `${other.spot.slide}번 초안 이어쓰기`;
		box.parked({ slide: other.spot.slide, label });
	};
	/** 적는 요청의 그림이 화면에 서 있는지 */
	const here = (): boolean => {
		const [spot, position] = [box.spot(), deck.position()];
		return spot !== null && position !== null && position.at === position.seen && deck.find(placeOf(spot)) === position.seen;
	};
	const draw = (): void => {
		const covering = coverColor();
		pointing.draw(box.marks(), box.activeMark());
		box.covered(covering);
		box.access(currentAccess());
		box.away(open && !here());
		syncParked();
	};
	const render = (): void => {
		if (closed) return;
		const line = statusLine({
			held: hiddenHeld === held.at(-1) ? [] : held,
			sending: [...sending.keys()].map(({ spot }) => spot), sent: follow.sent(), fresh: follow.fresh(), nobody: follow.nobody(), copied,
			seen: deck.position()?.seenId ?? null
		});
		// 목록이 보이는 동안에는 남겼다거나 고치는 중이라는 말을 되풀이하지 않는다
		const told = (layout === 'side' || layout === 'sheet') && line !== null && line.detail === null && line.acts.every((act) => act === 'dismiss');
		status.show(concealed || told ? null : line);
		drawList();
	};
	const drawList = (): void => {
		if (layout !== 'side' && layout !== 'sheet') return;
		const position = deck.position();
		tab.draw({
			...rows.view(), onlyShown: !!o.onlyShown, sending: [...sending.keys()], slideOf: (segment) => deck.slide(segment), now: Date.now(),
			here: position === null ? null : { segment: position.seenId, slide: position.seenPage ?? position.seenSegment + 1 }
		});
	};
	/** 탭 안에서는 적는 동안에만 그림을 세운다. 남긴 뒤 넘겨 볼 때는 발표처럼 움직인다 */
	const still = (): void => {
		const on = open && (layout !== 'side' || box.writing());
		if (on === holding) return;
		holding = on;
		o.hold(on);
		if (on) deck.halt();
	};
	/** 칸과 목록을 그 모습의 자리에 놓고 무대를 비켜 세운다. 글 칸을 떼었다 붙이면 초점을 잃으므로 모습이 바뀔 때만 옮긴다 */
	const arrange = (next: Layout | null): void => {
		const changed = next !== layout;
		layout = next;
		if (changed) {
			const parent = next === 'side' ? tab.slot : element;
			if (box.element.parentElement !== parent) parent.append(box.element);
			box.embed(next === 'side');
			tab.alone(next === 'sheet');
			tab.show(next === 'side' || next === 'sheet');
			rows.watch(next === 'side' || next === 'sheet');
			if (next === null || next === 'float') delete element.dataset.layout;
			else element.dataset.layout = next;
		}
		const view = doc.defaultView;
		if (view === null || (next !== 'side' && next !== 'sheet')) return o.room(NONE);
		// 세로로 든 휴대폰에서는 아래를, 그 밖에는 오른쪽을 쓴다
		const below = next === 'sheet' && view.innerHeight > view.innerWidth;
		const taken = below ? { right: 0, bottom: Math.round(view.innerHeight * 0.58) }
			: { right: next === 'side' ? SIDE : Math.round(Math.min(SIDE, view.innerWidth * 0.5)), bottom: 0 };
		tab.element.toggleAttribute('data-below', below);
		tab.element.style.width = below ? '' : `${taken.right}px`;
		tab.element.style.height = below ? `${taken.bottom}px` : '';
		o.room(taken);
	};
	/** 글은 그대로 두고 아직 허브에 넘기지 않은 전송만 취소한다. */
	const cancelSend = (): void => {
		revision += 1;
		if (pendingSend === null) return;
		pendingSend = null;
		box.waiting(false);
	};
	/** 칸을 여닫거나 교체하면 앞 글의 전송을 취소하고, 새 칸의 권한을 읽는다. */
	const show = (on: boolean, compact = false, focus = true): void => {
		if (on && !open) o.took();
		open = on;
		cancelSend();
		accessState = null;
		pointing.drop();
		arrange(!on ? null : isCompactViewport(doc) ? 'float' : 'side');
		box.show(on, { focus: focus && !compact, compact });
		still();
		if (on) hiddenHeld = undefined;
		draw();
		checkAccess();
		// 목록이 열리고 닫히면 알림 줄에 보일 것도 달라진다
		render();
		const standing = on && coverColor() === null ? deck.standing() : null;
		if (standing !== null) hub.warm(standing);
	};
	/** 지금 보는 슬라이드의 빈 칸으로 되돌린다 */
	const clear = (): void => {
		const position = deck.position();
		if (position !== null) box.load({ spot: seenSpot(position), text: '', marks: [] });
		syncParked();
	};

	/** 거절된 초안은 남겨 두고 그 사이 새로 연 칸의 권한을 다시 확인한다. */
	const leave = async (draft: DraftJson, meta: ReadonlyMap<number, MarkMeta>): Promise<void> => {
		let failed: HeldJson | null = null;
		let id: string | null = null;
		try {
			const { status: code, body } = await hub.post(o.requests.url.path, requestBody(o.requests.deck.text, draft));
			if (code === 201) {
				id = readSavedId(body);
				// 답이 오다 끊기면 어느 요청인지 알 수 없어 따라가지 못한다
				if (id === null) failed = uncertainDraft(draft);
			} else {
				failed = code >= 500 ? uncertainDraft(draft) : { draft, problem: refusal(code, body) };
				if (code === 403 || code === 409) {
					checkAccess();
					rows.reload();
				}
			}
		} catch {
			failed = uncertainDraft(draft);
		}
		sending.delete(draft);
		if (closed) return;
		if (failed !== null) {
			draftMetas.set(failed.draft, meta);
			held = [...held, failed];
		}
		if (id !== null) {
			follow.add(draft.spot, id);
			rows.add(id, draft.spot, draft.text, new Date().toISOString());
		}
		render();
	};
	/** 권한 조회가 끝나고 번호까지 확정한 글만 보낸다. 읽기 전용이면 칸에 그대로 둔다. */
	const finishSend = (): void => {
		const draft = pendingSend;
		if (draft === null) return;
		if (currentAccess()?.kind === 'readonly') return cancelSend();
		// 실제로 다시 보낼 때부터는 이번 전송의 결과를 따른다.
		delete draft.uncertain;
		const meta = box.meta();
		if (layout === 'side') {
			// 탭은 열어 두고 초점만 놓는다. 넘겨 가며 이어 적는다
			cancelSend();
			pointing.drop();
			clear();
			box.rest();
			still();
			draw();
		} else {
			show(false);
			clear();
		}
		copied = null;
		sending.set(draft, leave(draft, meta));
		render();
	};
	/** 전송 전에 누른 물체의 번호가 들어오기를 기다린다. 그사이 고친 글이나 다시 연 칸은 보내지 않는다. */
	const send = async (): Promise<void> => {
		const pressed = revision;
		await pointing.settled();
		if (closed || !open || pressed !== revision || pendingSend !== null) return;
		pendingSend = box.draft();
		if (pendingSend === null) return;
		if (checkingAccess) box.waiting(true);
		else finishSend();
	};
	/** 내려 둔 글을 칸에 올린다. 칸에 쓰던 글과 불러올 자리에 닫아 둔 초안은 상태 줄에 남긴다. */
	const rewrite = (): void => {
		const last = held.at(-1);
		if (last === undefined) return;
		const draft = box.draft();
		if (draft !== null) draftMetas.set(draft, new Map(box.meta()));
		const displaced = [draft, takeParked(last.draft.spot)?.draft];
		held = [...displaced.flatMap((one) => one ? [{ draft: one, problem: one.uncertain ? UNCERTAIN : null }] : []), ...held.slice(0, -1)];
		box.load(last.draft, last.problem, draftMetas.get(last.draft));
		show(true, false);
		render();
	};
	/** 다른 장에 보류해 둔 초안을 칸으로 불러와 이어 쓴다 */
	const resume = (): void => {
		const current = box.spot();
		const target = parked.findLast((one) => current === null || !sameSpot(one.spot, current));
		if (target === undefined) return;
		parked = parked.filter((one) => one !== target);
		const draft = box.draft();
		if (draft !== null) parkDraft(draft, box.meta());
		box.load(target, null, draftMetas.get(target));
		const at = deck.find(placeOf(target.spot));
		if (at !== null) deck.seek(at);
		show(true, false);
	};
	/** 보내던 요청의 저장을 기다려도 차이가 남아 있으면 새 내용을 연다. spot 이 없으면 보던 자리에서다 */
	const renew = async (spot: SpotJson | null): Promise<void> => {
		if (!follow.fresh()) return;
		// 떠나면서 끊긴 저장은 결과를 알 수 없다
		await Promise.all(sending.values());
		if (closed || !follow.fresh()) return;
		// 파일을 고친 직후에는 변경 알림보다 U가 먼저 올 수 있다.
		if (hub.saved && !(await follow.confirm())) return;
		const position = deck.position();
		place = spot !== null ? placeOf(spot) : position === null ? null : { segment: position.seenId, progress: position.seenProgress };
		o.reload();
	};
	const copy = async (): Promise<void> => {
		copied = await o.copyText(o.requests.ask.text).then(() => true, () => false);
		render();
	};

	const element = doc.createElement('div');
	element.className = 'ph-request-dock';
	element.lang = 'ko';
	const rows = createRequestRows({ requests: o.requests, hub, effects: o.effects, changed: () => {
		if (closed) return;
		drawList();
		// 저장이 막혔다 풀리거나 새로 막히면 적는 칸의 권한도 다시 읽는다
		const { phase, writable } = rows.view();
		if (phase === 'ready' && open && checkingAccess === undefined && accessState !== null && accessState.writable !== writable) checkAccess();
	} });
	const tab = createRequestTab(doc, {
		edit: rows.edit,
		remove: (id) => void rows.remove(id),
		restore: (id) => void rows.restore(id),
		go: ({ segment, beat = 0 }) => {
			const at = segment === null ? null : deck.find({ segment, progress: beat });
			if (at !== null) deck.seek(at);
		},
		write: () => compose(),
		leave: () => (open ? show(false) : arrange(null))
	});
	const follow = createRequestFollow({ requests: o.requests, hub, effects: o.effects, changed: () => render() });
	const status = createStatusView(doc, (act, { about }) => {
		if (act === 'rewrite') rewrite();
		else if (act === 'hide') {
			hiddenHeld = held.at(-1);
			render();
		}
		else if (act === 'copy') void copy();
		else if (act === 'renew') void renew(null);
		else if (act === 'go') void renew(about.findLast(({ spot }) => spot.segment !== deck.position()?.seenId)?.spot ?? null);
		else {
			copied = null;
			follow.dismiss(about);
		}
	});
	const box = createRequestBox(doc, {
		picture: (segment) => o.requests.pictures?.get(segment),
		send: () => void send(),
		cancel: () => {
			show(false);
			clear();
		},
		leave: () => show(false),
		back: () => {
			const spot = box.spot();
			const at = spot === null ? null : deck.find(placeOf(spot));
			if (at !== null) deck.seek(at);
		},
		resume,
		copyDraft: async () => {
			const spot = box.spot();
			if (spot === null) return false;
			const draft = box.draft() ?? { spot, text: '', marks: box.marks() };
			const origins = new Map([...box.meta()].map(([n, m]) => [n, m.origin]));
			const context = { deck: o.requests.deck.text, path: o.requests.url.path, canvas: deck.standing()?.canvas };
			return o.copyText(formatDraftCopy(draft, context, origins)).then(() => true, () => false);
		},
		preview: (place, label) => pointing.preview(place, label),
		hidesMark: () => pointing.obscuredBy(box.element, status.element),
		highlighted: draw,
		edited: () => {
			if (!inserting) cancelSend();
			still();
			draw();
		},
		quiet: () => tab.typing(),
		turned: () => { if (!closed) still(); },
		list: () => {
			show(false);
			arrange('sheet');
			render();
			tab.focus();
		}
	});
	const pointing = createPointing({
		doc, effects: o.effects, picture: () => (open && here() && coverColor() === null ? deck.standing() : null),
		find: (picture, reach) => hub.findAll ? hub.findAll(picture, reach) : hub.find(picture).then((one) => (one ? [one] : [])),
		picked: (choice) => {
			// 전송 전에 누른 물체의 번호가 뒤늦게 들어오는 것은 새 편집이 아니다.
			inserting = true;
			try { box.insert(choice); } finally { inserting = false; }
		},
		busy: (pending) => {
			if (pending) cancelSend();
			box.busy(pending);
			// 찾는 동안 넘긴 덱을 이제 따라간다. 번호가 들어왔으면 그 슬라이드의 글로 남는다
			if (!pending) trail();
			still();
		}
	});
	element.append(status.element, box.element, tab.element);
	o.root.append(pointing.element);
	/** 창이 바뀌어 탭과 뜬 칸이 서로 바뀌면 쓰던 글과 초점을 그대로 옮긴다 */
	const resized = (): void => {
		if (open && isCompactViewport(doc) && tab.typing()) {
			// 줄의 글을 고치는 중이면 목록을 남긴다. 감추면 치던 글자가 덱의 키가 된다
			open = false;
			cancelSend();
			pointing.drop();
			arrange('sheet');
			box.show(false);
			still();
			render();
		} else if (open) {
			const next = isCompactViewport(doc) ? 'float' : 'side';
			const focused = box.focused();
			arrange(next);
			if (focused && !box.focused()) box.focus();
			still();
		} else if (layout === 'sheet') arrange('sheet');
		draw();
	};
	// 적는 칸이 닫힌 채 목록만 열려 있을 때의 Esc. 칸이 열려 있으면 칸이 받는다
	const escaped = (event: KeyboardEvent): void => {
		if (layout !== 'sheet' || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		event.preventDefault();
		arrange(null);
	};
	doc.addEventListener('keydown', escaped);
	doc.defaultView?.addEventListener('resize', resized);
	const stopKeeping = hub.leaving(() => {
		const draft = box.draft();
		// 보내던 것은 결과를 모른다. 새 내용으로 본 답은 다시 알리지 않는다
		const unsure = [...sending.keys()].map(uncertainDraft);
		const sent = follow.sent().filter((row) => !(row.status === 'done' && follow.fresh()));
		const edits = tab.edits();
		if (draft === null && unsure.length + held.length + sent.length + parked.length + edits.length === 0 && place === null) return null;
		return JSON.stringify({
			// 쓰던 것 없이 열어만 둔 탭은 새 내용으로 이을 때만 다시 연다. 다음 발표가 탭을 연 채 시작하지 않는다
			draft, open: open && (draft !== null || edits.length > 0 || place !== null), held: [...held, ...unsure], sent, place,
			...(parked.length > 0 && { parked: [...parked] }), ...(edits.length > 0 && { edits }),
			...(edits.length > 0 && layout === 'sheet' && { listing: true as const })
		} satisfies DeskJson);
	});
	if (before !== null) {
		follow.restore(before.sent);
		if (before.draft !== null) box.load(before.draft);
		tab.resume(before.edits ?? []);
	}

	/** 지금 보는 자리의 칸을 놓는다. 다른 자리에서 쓰던 글은 닫아 둔 초안으로 남긴다 */
	const settle = (): void => {
		const position = deck.position();
		const nowSpot = position === null ? null : seenSpot(position);
		const spot = box.spot();
		if (nowSpot !== null && spot !== null && !sameSpot(spot, nowSpot)) {
			// 앞 슬라이드에서 보내려던 글과 가리키던 자리는 새 칸으로 넘어오지 않는다. 글은 초안으로 남는다
			cancelSend();
			pointing.drop();
		}
		const existing = box.draft();
		if (nowSpot !== null) {
			if (existing !== null && !sameSpot(existing.spot, nowSpot)) {
				parkDraft(existing, box.meta());
				const restored = takeParked(nowSpot);
				if (restored !== null) box.load(restored.draft, null, restored.meta);
				else box.load({ spot: nowSpot, text: '', marks: [] });
			} else if (existing === null) {
				const restored = takeParked(nowSpot);
				if (restored !== null) box.load(restored.draft, null, restored.meta);
				else box.load({ spot: nowSpot, text: '', marks: [] });
			}
		}
	};
	/** 지금 보는 자리에 적게 칸을 연다 */
	const compose = (): void => {
		settle();
		if (box.spot() === null) return;
		const compact = isCompactViewport(doc) && coverColor() === null && !box.hasProblem();
		show(true, compact);
		render();
	};
	/** 탭을 연 채 넘기면 빈 칸이 청중이 보는 자리를 따라간다. 닫아 둔 초안은 그 그림이 다 선 뒤에 꺼낸다 */
	const trail = (): void => {
		const position = deck.position();
		const spot = box.spot();
		if (closed || layout !== 'side' || position === null || spot === null || box.draft() !== null || box.pending()) return;
		const now = seenSpot(position);
		const back = deck.standing() === null ? null : takeParked(now);
		if (back !== null) box.load(back.draft, null, back.meta);
		else if (!sameSpot(spot, now)) box.load({ spot: now, text: '', marks: [] });
	};

	return {
		element,
		place: before?.place ?? null,
		toggle: () => {
			if (open) show(false);
			else if (layout === 'sheet') arrange(null);
			else return compose();
			render();
		},
		write: () => {
			if (layout !== 'side') return open ? show(false) : compose();
			settle();
			hiddenHeld = undefined;
			box.focus();
			still();
			draw();
			render();
		},
		release: () => {
			if (open) show(false);
		},
		conceal: (on) => {
			concealed = on;
			if (on && open) show(false);
			else if (on && layout === 'sheet') arrange(null);
			render();
		},
		renew: () => void renew(null),
		// 닿았다는 알림은 재생이 멈추기 바로 앞에 온다. 그 차례가 끝난 뒤에 그림을 본다
		moved: () => queueMicrotask(() => {
			if (closed) return;
			if (reopening) {
				reopening = false;
				if (box.draft() === null) settle();
				if (before?.listing === true && isCompactViewport(doc)) arrange('sheet');
				else show(true, false, box.draft() !== null);
			} else if (open) {
				trail();
				still();
				draw();
			}
			render();
		}),
		close: () => {
			closed = true;
			checkingAccess?.abort();
			cancelRecheck?.();
			stopKeeping();
			doc.removeEventListener('keydown', escaped);
			doc.defaultView?.removeEventListener('resize', resized);
			rows.close();
			follow.close();
			pointing.close();
			box.close();
			element.remove();
		}
	};
}
