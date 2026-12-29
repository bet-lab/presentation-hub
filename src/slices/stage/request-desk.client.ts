// 발표 화면에서 보던 그림을 가리켜 고칠 것을 적고, 고친 것을 이어서 본다. 요청은 편집기의 요청과 같은 파일이 되고, 청중이 보던 멈춤점을
// 가리킨다. 보낼 주소와 덱 id 는 서버가 부트 값에 싣고, 구간 id 와 진행도는 편 덱에서 읽는다.
// 어느 슬라이드인지는 칸을 열 때 정한다. 쓰던 글이 남아 있으면 그 글을 쓰던 슬라이드 그대로다. 덱을 넘긴 뒤 다시 열어도 다른 슬라이드의
// 요청이 되지 않는다. 칸이 열려 있는 동안 그림을 세워 두고, 그 슬라이드의 그림에서만 물체를 고른다.
// 저장은 몇 초 걸린다. 보내면 칸을 바로 닫아 이어서 보거나 다음 요청을 적게 하고, 남기지 못한 글은 까닭과 함께 상태 줄에 내려 둔다.
// 새 내용은 문서를 다시 불러 연다. 저절로 바꾸지 않는다. 쓰던 글과 따라가던 요청은 이 탭에 간직했다가 잇는다.
import type { SlideRequests } from './boot.model.ts';
import type { DeckPosition } from './deck-player.client.ts';
import type { StageEffects } from './effects.client.ts';
import type { ObjectStage } from './object.client.ts';
import { createPointing, type FindObject } from './pointing.client.ts';
import { createRequestBox } from './request-box.client.ts';
import { createRequestFollow, type FollowHub } from './request-follow.client.ts';
import { createStatusView, statusLine } from './request-status.client.ts';
import { readDesk, readSavedId, type DeskJson, type DraftJson, type HeldJson, type PlaceJson, type SpotJson } from './slide-request.wire.ts';

/** 결과를 모른 채 다시 보내면 같은 요청이 둘 생길 수 있다 */
const UNCERTAIN = '저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.';
/**
 * 보던 슬라이드나 멈춤점이 저장된 덱에 없다. 열어 둔 발표 화면은 덱이 바뀌어도 그대로이고, 저장이 끝나지 않은 덱으로 연 발표(발표 사본)에는
 * 아직 저장되지 않은 것이 있다. 사본은 저장되기 전에 새로고침해도 그대로 열린다
 */
const ABSENT = '저장된 덱에 이 장면이 없어 남기지 못했습니다. 글을 복사해 두고, 덱이 저장된 뒤 새로고침해 주세요.';

/** 이 문서와 허브를 잇는 길. 구운 파일에는 없다 */
export type RequestHub = FollowHub & {
	/** JSON 을 보내고 답을 끝까지 읽는다(JSON 이 아니면 body 는 null). 답을 받지 못하면 거절한다 */
	post(path: string, body: string): Promise<{ status: number; body: unknown }>;
	/** 그 점의 물체를 찾는다 */
	find: FindObject;
	/** 캔버스에 그린 물체를 찾을 채비를 미리 한다 */
	warm(on: ObjectStage): void;
	/** 이 탭에 간직한 글을 꺼낸다. 꺼낸 것은 지운다 */
	take(): string | null;
	/** 이 문서를 떠날 때 keep 을 불러 받은 글을 이 탭에 간직한다. 돌려준 함수는 그만둔다 */
	leaving(keep: () => string | null): () => void;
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
	seek(at: number): void;
};

export type DeskOptions = {
	root: HTMLElement;
	effects: Pick<StageEffects, 'now' | 'after'>;
	requests: SlideRequests;
	deck: DeskDeck;
	/** 적는 동안 그림을 세워 둔다 */
	hold(on: boolean): void;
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
function refusal(body: unknown): string {
	const { message, issues } = isRecord(body) ? body : {};
	if (Array.isArray(issues) && issues.some((issue) => isRecord(issue) && issue.rule === 'request-target')) return ABSENT;
	return typeof message === 'string' ? `요청을 남기지 못했습니다. ${message}` : '요청을 남기지 못했습니다.';
}

/** 청중이 보는 슬라이드. 도착 화면이면 멈춤점을 적지 않는다 */
export const seenSpot = (seen: Pick<DeckPosition, 'seenSegment' | 'seenBeat' | 'seenId' | 'seenProgress'>): SpotJson => ({
	slide: seen.seenSegment + 1, segment: seen.seenId, ...(seen.seenBeat > 0 && { beat: seen.seenProgress })
});

/** 허브의 요청 만들기에 보낼 본문 */
export const requestBody = (deck: string, { spot, text, marks }: DraftJson): string => JSON.stringify({
	deck, target: { segment: spot.segment, ...(spot.beat !== undefined && { beat: spot.beat }), ...(marks.length > 0 && { marks }) }, text
});

const placeOf = ({ segment, beat = 0 }: SpotJson): PlaceJson => ({ segment, progress: beat });

/** 묶음을 만든다. 고르는 층은 뿌리에 달고, element 는 부르는 쪽이 단추 뒤에 단다 */
export function createRequestDesk(o: DeskOptions & { hub: RequestHub }): RequestDesk {
	const doc = o.root.ownerDocument;
	const { hub, deck } = o;
	const before = readDesk(hub.take());
	/** 다시 부르기 전에 칸이 열려 있었다. 첫 그림이 나오면 다시 연다 */
	let reopening = before?.open === true && before.draft !== null;
	let held: readonly HeldJson[] = before?.held ?? [];
	/** 보내고 답을 기다리는 요청 */
	const sending = new Map<DraftJson, Promise<void>>();
	let copied: boolean | null = null;
	let open = false;
	/** 칸을 여닫거나 글을 바꾼 수 */
	let shown = 0;
	let concealed = false;
	let place: PlaceJson | null = null;
	let closed = false;

	/** 적는 요청의 그림이 화면에 서 있는지 */
	const here = (): boolean => {
		const [spot, position] = [box.spot(), deck.position()];
		return spot !== null && position !== null && position.at === position.seen && deck.find(placeOf(spot)) === position.seen;
	};
	const draw = (): void => {
		pointing.draw(box.marks());
		box.away(open && !here());
	};
	const render = (): void => {
		if (closed) return;
		status.show(concealed ? null : statusLine({
			held, sending: [...sending.keys()].map(({ spot }) => spot), sent: follow.sent(), fresh: follow.fresh(), nobody: follow.nobody(), copied,
			seen: deck.position()?.seenId ?? null
		}));
	};
	const show = (on: boolean): void => {
		open = on;
		shown += 1;
		pointing.drop();
		o.hold(on);
		if (on) deck.halt();
		box.show(on);
		draw();
		const standing = on ? deck.standing() : null;
		if (standing !== null) hub.warm(standing);
	};
	/** 지금 보는 슬라이드의 빈 칸으로 되돌린다 */
	const clear = (): void => {
		const position = deck.position();
		if (position !== null) box.load({ spot: seenSpot(position), text: '', marks: [] });
	};

	const leave = async (draft: DraftJson): Promise<void> => {
		let problem: string | null = null;
		let id: string | null = null;
		try {
			const { status: code, body } = await hub.post(o.requests.url.path, requestBody(o.requests.deck.text, draft));
			if (code === 201) {
				id = readSavedId(body);
				// 답이 오다 끊기면 어느 요청인지 알 수 없어 따라가지 못한다
				if (id === null) problem = UNCERTAIN;
			} else problem = code >= 500 ? UNCERTAIN : refusal(body);
		} catch {
			problem = UNCERTAIN;
		}
		sending.delete(draft);
		if (closed) return;
		if (problem !== null) held = [...held, { draft, problem }];
		if (id !== null) follow.add(draft.spot, id);
		render();
	};
	const send = async (): Promise<void> => {
		// 누른 자리의 답이 오면 번호가 글에 들어간다
		const pressed = shown;
		await pointing.settled();
		const draft = box.draft();
		// 기다리는 사이에 칸을 닫았으면 그만둔 것이다. 다시 열어 쓰는 글은 아직 보내라고 하지 않았다
		if (draft === null || pressed !== shown) return;
		show(false);
		clear();
		copied = null;
		sending.set(draft, leave(draft));
		render();
	};
	/** 내려 둔 글을 칸에 올린다. 칸에 쓰던 글이 있으면 그것을 내려 둔다 */
	const rewrite = (): void => {
		const last = held.at(-1);
		if (last === undefined) return;
		const draft = box.draft();
		held = [...(draft === null ? [] : [{ draft, problem: null }]), ...held.slice(0, -1)];
		box.load(last.draft, last.problem);
		show(true);
		render();
	};
	/** 보내던 요청의 저장을 기다려도 차이가 남아 있으면 새 내용을 연다. spot 이 없으면 보던 자리에서다 */
	const renew = async (spot: SpotJson | null): Promise<void> => {
		if (!follow.fresh()) return;
		// 떠나면서 끊긴 저장은 결과를 알 수 없다
		await Promise.all(sending.values());
		if (closed || !follow.fresh()) return;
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
	const follow = createRequestFollow({ requests: o.requests, hub, effects: o.effects, changed: () => render() });
	const status = createStatusView(doc, (act, { about }) => {
		if (act === 'rewrite') rewrite();
		else if (act === 'copy') void copy();
		else if (act === 'renew') void renew(null);
		else if (act === 'go') void renew(about.findLast(({ spot }) => spot.segment !== deck.position()?.seenId)?.spot ?? null);
		else {
			copied = null;
			follow.dismiss(about);
		}
	});
	const box = createRequestBox(doc, {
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
		edited: () => draw()
	});
	const pointing = createPointing({
		doc, effects: o.effects, picture: () => (open && here() ? deck.standing() : null), find: (picture) => hub.find(picture),
		picked: (picked) => box.insert(picked)
	});
	element.append(status.element, box.element);
	o.root.append(pointing.element);
	doc.defaultView?.addEventListener('resize', draw);
	const stopKeeping = hub.leaving(() => {
		const draft = box.draft();
		// 보내던 것은 결과를 모른다. 새 내용으로 본 답은 다시 알리지 않는다
		const unsure = [...sending.keys()].map((one): HeldJson => ({ draft: one, problem: UNCERTAIN }));
		const sent = follow.sent().filter((row) => !(row.status === 'done' && follow.fresh()));
		if (draft === null && unsure.length + held.length + sent.length === 0 && place === null) return null;
		return JSON.stringify({ draft, open, held: [...held, ...unsure], sent, place } satisfies DeskJson);
	});
	if (before !== null) {
		follow.restore(before.sent);
		if (before.draft !== null) box.load(before.draft);
	}

	return {
		element,
		place: before?.place ?? null,
		toggle: () => {
			if (!open && box.draft() === null) clear();
			if (open || box.spot() !== null) show(!open);
		},
		conceal: (on) => {
			concealed = on;
			if (on && open) show(false);
			render();
		},
		renew: () => void renew(null),
		// 닿았다는 알림은 재생이 멈추기 바로 앞에 온다. 그 차례가 끝난 뒤에 그림을 본다
		moved: () => queueMicrotask(() => {
			if (closed) return;
			if (reopening) {
				reopening = false;
				show(true);
			} else if (open) {
				draw();
			}
			render();
		}),
		close: () => {
			closed = true;
			stopKeeping();
			doc.defaultView?.removeEventListener('resize', draw);
			follow.close();
			pointing.close();
			box.close();
			element.remove();
		}
	};
}
