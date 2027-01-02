import type { PresenterDeck } from './boot.model.ts';
import { mountDesktop } from './desktop.client.ts';
import { createStopFrame, type ConnectFrame, type StopFrame } from './frame.client.ts';
import { listenViewKeys } from './keys.client.ts';
import { layoutControls, mountLayout, nextCue } from './layout.client.ts';
import { createMarkPanel } from './mark-panel.client.ts';
import { markScope, markTarget, openMarks, type MarkBook } from './marks.client.ts';
import { FORGETFUL, type Memory } from './memory.client.ts';
import type { AgentView, connectNoteAgent } from './note-agent.client.ts';
import type { NoteWriter } from './notes-store.client.ts';
import { createNotes } from './notes.client.ts';
import { createOverview } from './overview.client.ts';
import { beatText, button, element, placesBySegment, setTool, slideNumber, stopLabel } from './parts.client.ts';
import type { LoadPicture } from './pictures.client.ts';
import { centerItem } from './reel.client.ts';
import { createRehearsal } from './rehearsal-panel.client.ts';
import type { LiveReview } from './review-live.client.ts';
import type { MarkHistory } from './review-store.client.ts';
import { createShortcuts } from './shortcuts.client.ts';
import { createSlideNumber } from './slide-number.client.ts';
import { createTimer } from './timer.client.ts';
import { unreadText, unseenText, type UnseenState } from './unseen.client.ts';
import { createZoomView, type ZoomView } from './zoom.client.ts';

// 발표자 보기 화면. 발표 화면이 보낸 상태만 그린다: 지금 자리, 전체 자리 수, 경과 시간, 이어져 있는지. 스스로 자리를 정하지 않고,
// 누른 단추와 키는 명령으로 보내기만 한다(발표 화면이 처리하고 새 상태로 답한다).
// 자리는 슬라이드 번호(청중 화면의 쪽 번호)로 적고, 한 슬라이드에서 여러 번 멈추면 그 안의 몇째인지를 작게 덧붙인다.
// 화면은 머리 띠(덱 제목, 전체 위치, timer.client.ts 의 시계 자리), 지금 화면, 다음 화면, 노트(notes.client.ts), 자리 띠(정지 자리마다 단추), 이전·다음·전체 보기
// 단추와 이음 상태다. 전체 보기는 overview.client.ts 가 그린다. 배치와 밝기는 플레이어 문서의 presenter.css 가 정한다.
// 경과 시간은 받은 값에 받은 뒤 지난 시간을 더해 그린다. 끊기면 마지막 값에서 멈춘다.

export type DrawingTool = 'off' | 'laser' | 'pen';
export type Trace =
	| { kind: 'laser'; point: { x: number; y: number } | null }
	| { kind: 'start' | 'add'; points: { x: number; y: number }[] }
	| { kind: 'end' | 'undo' | 'clear' | 'keep' };
type DrawingFactory = (root: HTMLElement, o: {
	canvas(): { w: number; h: number };
	select(tool: DrawingTool): void;
	send(data: Trace): void;
}) => {
	buttons: HTMLElement;
	key(code: string): (() => void) | null;
	draw(tool: DrawingTool, turn: number | undefined, blocked: boolean): void;
	show(data: Trace): void;
	close(): void;
};

/** 발표 화면이 보낸 상태(presenter-link 의 PresenterSnapshot 과 같은 꼴) */
export type LinkState = {
	at: number;
	total: number;
	/** 발표 화면이 아직 시간을 재지 않는다 */
	clockWaiting?: true;
	looping?: true;
	loopSeconds?: number;
	loopPaused?: true;
	time: number;
	elapsedMs: number;
	connected: boolean;
	input?: string;
	screen?: string;
	run?: string;
	spot?: { id: string; progress: number; from?: number };
	/** 청중 화면을 가렸으면 그 색 */
	cover?: 'black' | 'white';
	/** 지금 보이는 장면에서 읽지 못한 매체가 있을 때만 보낸다 */
	mediaUnread?: true;
	/** 청중 화면에 그림이 나오지 않은 자리 */
	unseen?: UnseenState;
	/** 청중 화면이 확대해 보이는 영역. 덱 캔버스의 좌표(px)다 */
	zoom?: { x: number; y: number; w: number; h: number };
	/** 확대의 차례. 바뀌면 그 전에 시작한 고르기와 옮기기는 끝난 것이다 */
	zoomTurn?: number;
	fullscreen?: 'on' | 'off';
	tool?: DrawingTool;
};
export type LinkAction = 'next' | 'prev' | 'goto' | 'resetClock' | 'pauseLoop' | 'resumeLoop' | 'endLoop' | 'coverBlack' | 'coverWhite' | 'enterFullscreen' | 'exitFullscreen' | 'aim' | 'zoom' | 'unzoom' | DrawingTool;
/** 발표 화면과 잇는 쪽(presenter-link 의 PresenterHandle 과 같은 꼴) */
export type LinkPort = {
	/** aim 은 보고 있는 자리 at 을, zoom 은 그 자리와 영역을 함께 보낸다 */
	send(action: LinkAction, at?: number, zoom?: LinkState['zoom']): void;
	trace?(data: Trace): void;
	/** 끊긴 발표 화면을 마지막 자리에서 다시 연다 */
	reopen(): void;
	close(): void;
};

export type ViewOptions = {
	writer?: NoteWriter | undefined;
	/** 허브가 쓰기 가능한 덱을 연 경우에만 요청함을 연결한다. */
	agent?: ((view: AgentView) => ReturnType<typeof connectNoteAgent>) | undefined;
	liveReview?: LiveReview | undefined;
	markHistory?(book: MarkBook): MarkHistory;
	/** 허브가 이 문서와 지금 덱의 입력이 다른지 알린다. 돌려준 함수가 구독을 거둔다. */
	watchInput?(notify: (different: boolean) => void): () => void;
	/** 전체 보기의 그림을 받는다. 없으면(구운 덱) 번호와 글로 보인다 */
	loadPicture?: LoadPicture | undefined;
	/** 구운 덱이 주는 캡처 틀 연결. 없으면 허브의 카드 문서를 쓴다. */
	connectFrame?: ConnectFrame;
	/** 발표 화면과 잇는다. 상태를 받을 때마다 onState 를 부른다 */
	connect(onState: (state: LinkState) => void, onTrace: (data: Trace) => void): LinkPort;
	createDrawing?: DrawingFactory | undefined;
	/** 발표자가 정한 것을 이 브라우저에 기억한다. 없으면 기억하지 않는다 */
	memory?: Memory;
	/** 현재 시각. 없으면 기기의 시계다 */
	wall?(): Date;
	/** 지금 시각(ms, 단조) */
	now(): number;
	/** ms 마다 부른다. 돌려준 함수가 그만 부른다 */
	every(ms: number, tick: () => void): () => void;
};

export type Parts = {
	readonly steps: HTMLElement;
	readonly timer: HTMLElement;
	readonly audience: HTMLElement;
	readonly nowLabel: HTMLElement;
	readonly nextLabel: HTMLElement;
	readonly layout: ReturnType<typeof layoutControls>;
	readonly cue: HTMLElement;
	readonly main: HTMLElement;
	readonly nav: HTMLElement;
	readonly strip: HTMLOListElement;
	readonly place: HTMLElement;
	readonly placeNow: HTMLElement;
	readonly placeBeat: HTMLElement;
	readonly where: HTMLElement;
	readonly nextWhere: HTMLElement;
	readonly status: HTMLElement;
	readonly prev: HTMLButtonElement;
	readonly next: HTMLButtonElement;
	readonly all: HTMLButtonElement;
	readonly cover: HTMLButtonElement;
	readonly coveredNotice: HTMLElement;
	readonly nowHead: HTMLElement;
	readonly zoom: ZoomView;
	readonly reopen: HTMLButtonElement;
	/** 전체 보기가 덮는 것. 상태 글과 복구 단추는 전체 보기로 옮긴다. */
	readonly covered: readonly HTMLElement[];
	readonly notesBox: HTMLElement;
	readonly stops: readonly HTMLButtonElement[];
	readonly nowFrame: HTMLElement;
	readonly nextFrame: HTMLElement;
};

/** 화면 가리기 단추의 글. 가렸으면 걷는 단추가 된다 */
const COVER_LABEL = { open: '화면 가리기', covered: '화면 보이기' };
const COVERED = { black: '청중 화면을 검게 가렸습니다', white: '청중 화면을 희게 가렸습니다' };

/** 화면의 뼈대를 만든다. 값은 render 가 채운다. timer 는 머리 띠의 끝에 놓을 시계 자리이고 notesBox 는 노트 칸이다 */
function build(root: HTMLElement, deck: PresenterDeck, timer: HTMLElement, notesBox: HTMLElement, tellZoom: Parameters<typeof createZoomView>[2]): Parts {
	const doc = root.ownerDocument;
	const main = element(doc, 'main', 'ph-presenter');
	main.style.setProperty('--ph-canvas', `${deck.canvas.w} / ${deck.canvas.h}`);
	main.style.setProperty('--ph-ratio', String(deck.canvas.w / deck.canvas.h));
	main.dataset.link = 'waiting';

	const bar = element(doc, 'header', 'ph-presenter-bar');
	const title = element(doc, 'h1', 'ph-presenter-title', deck.title.text);
	const heading = element(doc, 'div', 'desk-title');
	const audience = element(doc, 'span', 'desk-audience');
	audience.setAttribute('aria-live', 'polite');
	heading.append(title, audience);
	const place = element(doc, 'p', 'ph-presenter-place');
	const placeNow = element(doc, 'span', 'ph-presenter-place-now', '–');
	const placeBeat = element(doc, 'span', 'ph-presenter-place-beat');
	const places = placesBySegment(deck);
	place.append(
		element(doc, 'span', 'ph-presenter-place-word', '슬라이드 '), placeNow,
		element(doc, 'span', 'ph-presenter-place-total', ` / ${places.size}`), ' ', placeBeat
	);
	const layout = layoutControls(doc);
	bar.append(heading, layout.label, place, timer);

	const nowBox = element(doc, 'section', 'ph-presenter-now');
	nowBox.id = 'ph-presenter-now';
	nowBox.setAttribute('aria-labelledby', 'ph-presenter-now-label');
	const nowHead = element(doc, 'div', 'ph-presenter-head');
	const nowLabel = element(doc, 'h2', 'ph-presenter-label', '지금');
	nowLabel.id = 'ph-presenter-now-label';
	const where = element(doc, 'p', 'ph-presenter-where');
	const status = element(doc, 'p', 'ph-presenter-status');
	status.setAttribute('role', 'status');
	nowHead.append(nowLabel, status, where);
	const nowFrame = element(doc, 'div', 'ph-presenter-frame');
	const nowFit = element(doc, 'div', 'ph-presenter-fit');
	const coveredNotice = element(doc, 'p', 'ph-presenter-covered');
	coveredNotice.setAttribute('aria-live', 'polite');
	const zoom = createZoomView(nowFrame, deck.canvas, tellZoom);
	nowHead.append(zoom.tip, zoom.button);
	nowFrame.append(coveredNotice);
	const reopen = button(doc, 'ph-presenter-reopen', '발표 화면 다시 열기');
	reopen.hidden = true;
	nowFit.append(nowFrame, reopen);
	nowBox.append(nowHead, nowFit);

	const nextBox = element(doc, 'section', 'ph-presenter-next');
	nextBox.setAttribute('aria-labelledby', 'ph-presenter-next-label');
	const nextHead = element(doc, 'div', 'ph-presenter-head');
	const nextLabel = element(doc, 'h2', 'ph-presenter-label', '다음');
	nextLabel.id = 'ph-presenter-next-label';
	const nextWhere = element(doc, 'p', 'ph-presenter-where');
	const cue = element(doc, 'p', 'ph-presenter-cue');
	nextHead.append(nextLabel, nextWhere, cue);
	const nextFrame = element(doc, 'div', 'ph-presenter-frame');
	nextFrame.append(element(doc, 'p', 'ph-presenter-end', '마지막 장면입니다'));
	const nextFit = element(doc, 'div', 'ph-presenter-fit');
	nextFit.append(nextFrame);
	nextBox.append(nextHead, nextFit);

	const nav = element(doc, 'nav', 'ph-presenter-nav');
	nav.setAttribute('aria-label', '장면');
	const steps = element(doc, 'div', 'ph-presenter-steps');
	const prev = button(doc, 'ph-presenter-step ph-tool-prev', '');
	const next = button(doc, 'ph-presenter-step ph-tool-next', '');
	const all = button(doc, 'ph-presenter-step ph-tool-all', '');
	const cover = button(doc, 'ph-presenter-step ph-presenter-cover', '');
	cover.setAttribute('aria-keyshortcuts', 'B');
	setTool(prev, '이전', '←');
	setTool(next, '다음', '→');
	setTool(all, '전체 보기', 'O');
	setTool(cover, COVER_LABEL.open, 'B');
	steps.append(prev, next, all, cover);
	const strip = element(doc, 'ol', 'ph-presenter-strip');
	const stops: HTMLButtonElement[] = [];
	let group: HTMLOListElement | null = null;
	deck.stops.forEach((stop, at) => {
		if (stop.beat.value === 0 || group === null) {
			const item = element(doc, 'li', 'ph-presenter-segment');
			group = element(doc, 'ol', 'ph-presenter-segment-stops');
			item.append(group);
			strip.append(item);
		}
		const entry = element(doc, 'li', '');
		// 묶음의 첫 칸은 슬라이드 번호이고, 나머지 칸은 그 슬라이드 안의 몇째인지다
		const go = button(doc, 'ph-presenter-stop', String(stop.beat.value === 0 ? slideNumber(stop) : stop.beat.value + 1));
		go.dataset.at = String(at);
		go.dataset.beat = String(stop.beat.value);
		go.setAttribute('aria-label', stopLabel(stop, places));
		entry.append(go);
		group.append(entry);
		stops.push(go);
	});
	nav.append(steps, strip);

	layout.work.append(nowBox, nextBox, layout.divider, notesBox);
	main.append(bar, layout.work, nav);
	root.append(main);
	const covered = [nowLabel, where, nowFit, nextBox, layout.divider, notesBox];
	return {
		layout, cue, steps, timer, audience, nowLabel, nextLabel,
		main, nav, strip, place, placeNow, placeBeat, where, nextWhere, status, prev, next, all, covered, notesBox, stops, nowFrame, nextFrame,
		cover, coveredNotice, reopen, nowHead, zoom
	};
}

const STATUS = {
	waiting: '발표 화면을 기다리는 중입니다',
	lost: '발표 화면과 끊겼습니다. 다시 잇는 중입니다',
	gone: '발표 화면이 닫혔거나 끊겼습니다',
	stale: '발표 화면의 덱이 바뀌었습니다. 이 창을 다시 불러오세요',
	linked: ''
};
/** 발표 화면과의 이음. gone 은 lost 가 길어진 것이다 */
export type Link = Exclude<keyof typeof STATUS, 'gone'>;

/** 끊긴 뒤 이만큼 지나도 돌아오지 않으면 발표 화면이 닫힌 것으로 보고 다시 여는 단추를 낸다(ms). 다시 불러오는 화면은 그 안에 돌아온다 */
const GONE_AFTER_MS = 3000;

/** 발표자 보기를 root 에 그리고 발표 화면과 잇는다. 돌려준 함수가 화면을 거두고 잇기를 그만둔다 */
export function startView(root: HTMLElement, deck: PresenterDeck, o: ViewOptions): () => void {
	const doc = root.ownerDocument;
	doc.title = `발표자 보기 · ${deck.title.text}`;
	doc.documentElement.dataset.presenter = '';
	const memory = o.memory ?? FORGETFUL;
	const notes = createNotes(doc, memory, o.writer, () => {
		if (shownAt === null) return;
		overview.updateNotes();
		parts.main.dataset.notes = notes.draw(deck.stops[shownAt]) ? 'some' : 'none';
		drawNextNotes(shownAt, shownNext);
		agent?.draw();
	});
	const timer = createTimer(doc, {
		memory,
		deck: new URL(deck.frame.href).pathname,
		wall: o.wall ?? (() => new Date())
	});
	const parts = build(root, deck, timer.element, notes.element, {
		aim: (at) => send('aim', at),
		send: (zoom) => {
			if (zoom === null) send('unzoom');
			else send('zoom', zoom.at, zoom.area);
		}
	});
	const drawing = o.createDrawing?.(parts.nowFrame, {
		canvas: () => deck.canvas,
		select: (tool) => send(tool),
		send: (data) => port.trace?.(data)
	});
	const places = placesBySegment(deck);
	let cardExpired = false;
	const expired = (): void => {
		cardExpired = true;
		draw();
	};
	const nowFrame: StopFrame = createStopFrame(parts.nowFrame, deck.frame.href, '지금 장면', o.connectFrame, expired);
	const nextFrame: StopFrame = createStopFrame(parts.nextFrame, deck.frame.href, '다음 장면', o.connectFrame, expired);

	let last: LinkState | null = null;
	/** 마지막 상태를 받은 시각 */
	let receivedAt = 0;
	let shownAt: number | null = null;
	let shownNext: number | null = null;
	/** 끊긴 때. 이어져 있으면 null 이다 */
	let lostAt: number | null = null;

	const elapsed = (): number => {
		if (last === null) return 0;
		return last.connected && last.clockWaiting !== true ? last.elapsedMs + Math.max(0, o.now() - receivedAt) : last.elapsedMs;
	};

	const scope = markScope(deck);
	const book = scope && doc.defaultView && openMarks(doc.defaultView, scope);
	// 발표 화면의 다음 응답을 기다리지 않고 표시하거나 메모를 여는 순간의 회차와 시계를 함께 읽는다.
	const marks = book && createMarkPanel(parts, deck, book, (place) => {
		const run = rehearsal?.status();
		return run ? { place: { ...place, run: run.id, clockWaiting: false }, elapsedMs: run.spokenMs }
			: { place, elapsedMs: elapsed() };
	}, o.markHistory?.(book));

	const tools = marks?.tools ?? element(doc, 'div', 'ph-mark-tools');
	if (!marks) parts.strip.before(tools);
	const shortcuts = createShortcuts(parts.main, tools, !!deck.source, !!marks);
	const fullscreen = button(doc, 'ph-audience-screen', '');
	fullscreen.hidden = true;
	parts.cover.after(fullscreen);
	fullscreen.addEventListener('click', (event) => {
		if (event.detail > 0) fullscreen.blur();
		if (last?.fullscreen) send(last.fullscreen === 'on' ? 'exitFullscreen' : 'enterFullscreen');
	});

	const drawClock = (): void => timer.draw(elapsed(), last?.clockWaiting === true);

	const whereText = (at: number): string => {
		const stop = deck.stops[at];
		if (stop === undefined) return '';
		// 좁은 창에서 줄이 바뀌어도 「2 / 3」은 갈라지지 않게 한다
		const beat = beatText(stop, places).replaceAll(' ', '\u00a0');
		return [`슬라이드 ${slideNumber(stop)}`, beat].filter((part) => part !== '').join(' · ');
	};

	/** 머리 띠의 자리: 몇째 슬라이드이고, 그 안에서 여러 번 멈추면 몇째인지 */
	const drawPlaceNumber = (at: number): void => {
		const stop = deck.stops[at];
		if (stop === undefined) return;
		const count = places.get(stop.segment.value) ?? 1;
		parts.placeNow.textContent = String(stop.segment.value + 1);
		parts.placeBeat.textContent = beatText(stop, places);
		const beat = count > 1 ? `, 장면 ${count}개 가운데 ${stop.beat.value + 1}번째` : '';
		parts.place.setAttribute('aria-label', `슬라이드 ${places.size}장 가운데 ${stop.segment.value + 1}번째${beat}`);
	};

	const drawNextNotes = (at: number, following: number | null): void => {
		parts.cue.textContent = following === null ? '' :
			nextCue(notes.read(deck.stops[at]), notes.read(deck.stops[following]));
	};

	const revealStop = (at: number): void => centerItem(parts.strip, parts.stops[at]);

	const followingAt = (at: number, total: number): number | null =>
		at + 1 < total ? at + 1 : last?.looping && total > 1 ? 0 : null;

	const drawPlace = (at: number, total: number): void => {
		const following = followingAt(at, total);
		if (at === shownAt && following === shownNext) return;
		shownNext = following;
		shownAt = at;
		drawPlaceNumber(at);
		parts.where.textContent = whereText(at);
		parts.nextWhere.textContent = following === null ? '' : whereText(following);
		drawNextNotes(at, following);
		parts.main.dataset.last = following === null ? 'true' : 'false';
		nowFrame.show(at);
		nextFrame.show(following);
		parts.main.dataset.notes = notes.draw(deck.stops[at]) ? 'some' : 'none';
		for (const go of parts.stops) {
			if (Number(go.dataset.at) === at) go.setAttribute('aria-current', 'step');
			else go.removeAttribute('aria-current');
		}
		revealStop(at);
	};

	// 기본은 두 창을 연 판이다. 이 세션에서 직접 저장한 노트로만 달라진 판도 이어 간다.
	const frame = new URL(deck.frame.href);
	const opened = frame.searchParams.get('input') || null;
	/** 작업 공간에서는 지금 자리가 같아도 다른 구간의 순서가 바뀔 수 있다. 옛 문서는 양쪽이 아는 값만 견준다. */
	const mismatched = (state: LinkState): boolean => {
		// 발표 구성 밖의 편집은 전체 덱의 입력 판만 바꾼다. 이때 두 창이 받은 구성의 화면 서명을 견준다.
		const sameRun = frame.searchParams.has('order') && state.screen && state.screen === deck.source?.screen;
		if (!sameRun && opened !== null && state.input !== undefined && state.input !== opened && !o.writer?.matches(state.input)) return true;
		if (deck.source?.screen && state.screen !== undefined && state.screen !== deck.source.screen) return true;
		const anchor = deck.stops[state.at]?.anchor;
		return !!anchor && !!state.spot && (anchor.id !== state.spot.id || anchor.progress !== state.spot.progress);
	};

	/** 다른 판의 자리 번호로 명령을 보내지 않는다. 같은 옛 판에서는 계속 발표할 수 있다. */
	const linkOf = (state: LinkState | null): Link => {
		if (cardExpired) return 'stale';
		if (state === null) return 'waiting';
		if (!state.connected) return 'lost';
		return mismatched(state) || state.total !== deck.stops.length ? 'stale' : 'linked';
	};

	/** 끊긴 발표 화면이 돌아오지 않는다 */
	const gone = (): boolean => lostAt !== null && o.now() - lostAt >= GONE_AFTER_MS;

	let different = false;
	let notice = '';
	const number = createSlideNumber({ first: deck.stops[0] ? slideNumber(deck.stops[0]) : 1, total: places.size, now: () => o.now(), go: (slide) => goSlide(slide), changed: () => drawStatus(linkOf(last)) });
	const stopLayout = mountLayout(parts.main, parts.layout, deck.canvas.w / deck.canvas.h, memory, number);
	/** 이음 상태의 자리에 그린 번호의 글 */
	let shownTyped = '';
	/** 두 문서가 다른 경우에는 최신 목록이 어느 쪽과 같든 두 창을 모두 안내한다. */
	const drawStatus = (link: Link): void => {
		const mismatch = link === 'stale' && last !== null && mismatched(last);
		const typed = number.hint();
		shownTyped = typed;
		// 번호를 누르는 동안에는 그 글이 먼저다. 잠깐 뒤 앞의 알림으로 돌아온다
		const issue = link === 'linked' && typed === '' ? last : null;
		const unseen = issue?.unseen;
		const unread = issue?.mediaUnread === true && !unseen && !cardExpired;
		parts.status.classList.toggle('ph-presenter-input', cardExpired || mismatch || (link === 'linked' && (different || !!notice) && !unread && unseen === undefined && typed === ''));
		parts.status.classList.toggle('ph-presenter-media', unread);
		parts.status.classList.toggle('ph-presenter-missed', unread || unseen?.failed === true);
		let text = STATUS[link === 'lost' && gone() ? 'gone' : link];
		if (cardExpired) text = '이 버전의 화면을 불러올 수 없습니다. 두 창을 다시 열어 주세요.';
		else if (mismatch) text = '발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.';
		else if (last !== null && unseen !== undefined) text = unseenText(deck, last.at, unseen);
		else if (issue && unread) text = unreadText(deck, issue.at);
		else if (link === 'linked' && typed !== '') text = typed;
		else if (link === 'linked' && notice) text = notice;
		else if (link === 'linked' && different) text = '덱이 바뀌었습니다. 발표 화면과 이 창을 다시 열면 바뀐 덱을 볼 수 있습니다.';
		if (parts.status.textContent !== text) parts.status.textContent = text;
	};

	/** 청중 화면을 가렸는지 알린다. 끊긴 동안에는 청중이 무엇을 보는지 모르므로 알리지 않는다 */
	const drawCover = (color: LinkState['cover'] | null): void => {
		const text = color === undefined || color === null ? '' : COVERED[color];
		if (text === '') delete parts.main.dataset.cover;
		else parts.main.dataset.cover = color ?? '';
		parts.cover.setAttribute('aria-pressed', String(text !== ''));
		if (parts.coveredNotice.textContent !== text) parts.coveredNotice.textContent = text;
		setTool(parts.cover, text === '' ? COVER_LABEL.open : COVER_LABEL.covered, 'B');
	};

	let loopButtons: { pause: HTMLButtonElement; end: HTMLButtonElement } | null = null;
	const drawLoop = (state: LinkState | null): void => {
		// 반복 여부만 아는 옛 발표 화면에는 새 명령을 보내지 않는다.
		if (!state?.loopSeconds) {
			loopButtons?.pause.remove();
			loopButtons?.end.remove();
			loopButtons = null;
			return;
		}
		if (!loopButtons) {
			const pause = button(doc, 'ph-presenter-step ph-loop-toggle', '');
			const end = button(doc, 'ph-presenter-step ph-loop-end', '');
			pause.setAttribute('aria-keyshortcuts', 'K');
			end.setAttribute('aria-keyshortcuts', 'X');
			setTool(end, '자동 반복 끝내기', 'X');
			pause.addEventListener('click', event => press(last?.loopPaused ? 'resumeLoop' : 'pauseLoop')(event));
			end.addEventListener('click', event => press('endLoop')(event));
			parts.cover.after(pause, end);
			loopButtons = { pause, end };
		}
		loopButtons.pause.toggleAttribute('data-resume', !!state.loopPaused);
		setTool(loopButtons.pause, state.loopPaused ? '자동 반복 이어 하기' : '자동 반복 일시정지', 'K');
	};

	/** 마지막으로 받은 상태를 그린다. 복구 단추를 거둘 때 그 단추에 있던 초점만 옮긴다. */
	const draw = (received = false): void => {
		const state = last;
		const link = linkOf(state);
		const hideReopen = link !== 'lost' || !gone();
		// 연결 안내와 복구 단추의 두 줄이 차례로 바뀌면 브라우저가 읽던 메모를 두 번 옮긴다.
		const restore = parts.main.dataset.link !== link || parts.reopen.hidden !== hideReopen ? overview.keepReviewScroll() : undefined;
		parts.main.dataset.link = link;
		desktop.draw(link, state);
		drawStatus(link);
		const usable = link === 'linked';
		notes.linked(usable && !different);
		const place = markTarget(deck, usable && !state?.unseen?.blank ? state : null);
		marks?.draw(place);
		if (received || !place) rehearsal?.receive(place, !!state?.cover, !!state?.unseen, !!state?.unseen?.failed, !!state?.looping);
		// 가린 동안에는 이전과 다음이 걷기만 하므로 처음과 마지막 자리에서도 쓸 수 있다
		const covered = state?.cover !== undefined;
		parts.prev.disabled = !usable || state === null || (state.at <= 0 && !covered);
		// 마지막 자리를 불러오지 못했으면 다음이 그 자리를 다시 부른다
		parts.next.disabled = !usable || state === null || (followingAt(state.at, state.total) === null && !covered && state.unseen?.failed !== true);
		parts.cover.disabled = !usable;
		drawLoop(usable ? state : null);
		drawCover(usable ? state?.cover : null);
		fullscreen.hidden = !usable || !state?.fullscreen;
		const active = state?.fullscreen === 'on';
		if (!fullscreen.hidden && fullscreen.getAttribute('aria-pressed') !== String(active)) {
			fullscreen.setAttribute('aria-pressed', String(active));
			setTool(fullscreen, active ? '청중 화면 전체화면 끝내기' : '청중 화면 전체화면');
		}
		// 다시 이어졌을 때 가림을 먼저 되살리고 확대한 영역을 그 아래에 그린다
		parts.zoom.draw(usable ? state : null);
		drawing?.draw(state?.tool ?? 'off', state?.zoomTurn, !usable || !state?.tool || covered || !!state.zoom);
		timer.reset.disabled = !usable;
		for (const go of parts.stops) go.disabled = !usable;
		overview.draw(state?.at ?? null, usable);
		if (state !== null && state.at < deck.stops.length) drawPlace(state.at, deck.stops.length);
		agent?.draw();
		if (hideReopen && doc.activeElement === parts.reopen) {
			if (overview.isOpen()) overview.move('here');
			else (parts.next.disabled ? parts.all : parts.next).focus({ preventScroll: true });
		}
		parts.reopen.hidden = hideReopen;
		restore?.();
		drawClock();
	};

	// 이미 서 있는 자리를 고르면 닫기만 한다. 명령을 보내면 발표 화면이 그 자리의 기준 화면으로 다시 서며 움직임이 끊긴다. 화면을 가렸거나
	// 다른 자리로 가던 중이면 보낸다. 그 자리가 다시 보여야 한다
	const goTo = (at: number): void => {
		if (at !== shownAt || last?.cover !== undefined || last?.unseen !== undefined) send('goto', at);
	};
	const overview = createOverview(
		{
			root: parts.main, before: parts.notesBox, toggle: parts.all, next: parts.next, covered: parts.covered,
			moveConnection: (head) => {
				if (head) head.append(parts.status, parts.reopen);
				else {
					parts.where.before(parts.status);
					parts.nowFrame.after(parts.reopen);
				}
			}
		},
		deck,
		goTo,
		o.loadPicture,
		notes.read,
		book && marks ? {
			book, notes, edit: marks.edit, live: o.liveReview,
			current: () => linkOf(last) === 'linked' && !different
		} : undefined
	);

	const rehearsal = book && createRehearsal(deck, book, {
		timer: timer.element, nav: parts.nav, notesBox: parts.notesBox,
		now: () => o.now(), clearNumber: number.clear,
		go: (at) => { overview.close(); goTo(at); }
	});
	const agent = o.agent?.({
		notes, at: () => last?.at ?? null,
		go: (at) => { overview.close(); goTo(at); },
		linked: () => linkOf(last) === 'linked' && !different,
		different: () => different,
		recording: () => !!rehearsal?.status(),
		canReload: () => linkOf(last) === 'linked' && !last?.cover && !last?.unseen && !rehearsal?.status()
			&& !notes.element.matches('[data-editing], [data-composing]') && !parts.main.querySelector('dialog[open]'),
		notice: (message) => { notice = message; drawStatus(linkOf(last)); }
	});
	const desktop = mountDesktop(parts, deck, memory, o.loadPicture, drawing?.buttons);
	const unmark = book?.subscribe(desktop.marked);
	const unwatchCommands = agent && notes.watchWrite?.(desktop.commands);
	// 이미 연결된 발표에서 청중이 최신 원문을 다시 연 경우에만 따라간다. 작성 중인 노트와 요청은 지킨다.
	let linkedScreen = false;
	const port = o.connect((state) => {
		if (frame.searchParams.has('order') && state.connected && state.screen && deck.source?.screen) {
			if (linkedScreen && state.screen !== deck.source.screen && !rehearsal?.status() &&
				!notes.element.matches('[data-editing], [data-composing]') && !parts.main.querySelector('dialog[open], #nr-panel:not([hidden])')) {
				linkedScreen = false;
				root.ownerDocument.defaultView?.location.reload();
			} else if (state.screen === deck.source.screen) linkedScreen = true;
		}
		if (!state.connected || state.run !== last?.run || state.at !== last?.at) drawing?.show({ kind: 'clear' });
		last = state;
		receivedAt = o.now();
		lostAt = state.connected ? null : lostAt ?? o.now();
		draw(true);
	}, (data) => drawing?.show(data));

	// 키도 단추와 같은 때에만 보낸다. 판이나 자리 수가 다르면 이 창의 자리 번호를 발표 화면에 쓸 수 없다.
	const send = (action: LinkAction, at?: number, zoom?: LinkState['zoom']): void => {
		if (linkOf(last) !== 'linked') return;
		if (zoom === undefined) port.send(action, at);
		else port.send(action, at, zoom);
	};

	/** 번호로 간다 */
	const goSlide = (slide: number): void => {
		overview.close();
		const at = deck.stops.findIndex((stop) => slideNumber(stop) === slide);
		if (at >= 0) goTo(at);
	};

	const press = (action: LinkAction, at?: number) => (event: MouseEvent): void => {
		event.preventDefault();
		// 마우스나 손가락으로 눌렀으면 단추에 초점을 남기지 않는다. 남기면 다음 스페이스가 덱을 넘기지 않고 그 단추를 다시 누른다
		if (event.detail > 0 && event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
		send(action, at);
	};
	const onPrev = press('prev');
	const onNext = press('next');
	const onReset = press('resetClock');
	const onReopen = (): void => port.reopen();
	parts.reopen.addEventListener('click', onReopen);
	// 가린 색을 다시 청하면 걷힌다
	const onCover = (event: MouseEvent): void => press(last?.cover === 'white' ? 'coverWhite' : 'coverBlack')(event);
	parts.cover.addEventListener('click', onCover);
	parts.prev.addEventListener('click', onPrev);
	parts.next.addEventListener('click', onNext);
	timer.reset.addEventListener('click', onReset);
	const onStops = parts.stops.map((go, at) => {
		const listener = press('goto', at);
		go.addEventListener('click', listener);
		return listener;
	});
	const stopKeys = listenViewKeys(doc, {
		next: () => send('next'),
		prev: () => send('prev'),
		first: () => send('goto', 0),
		last: () => send('goto', deck.stops.length - 1),
		loopKey: code => {
			if (!loopButtons) return null;
			if (code === 'KeyK') return () => send(last?.loopPaused ? 'resumeLoop' : 'pauseLoop');
			if (code === 'KeyX') return () => send('endLoop');
			return null;
		},
		black: () => send('coverBlack'),
		white: () => send('coverWhite'),
		zoom: parts.zoom, drawing, shortcuts,
		notes,
		marks,
		number,
		overview
	});
	const stopTicking = o.every(250, () => {
		drawClock();
		rehearsal?.draw();
		// 끊긴 채 기다린 시간이 차면 다시 그린다
		if (parts.reopen.hidden && gone()) draw();
		// 누르다 만 번호의 글은 쉬면 지운다
		if (shownTyped !== number.hint()) drawStatus(linkOf(last));
	});
	draw();
	const view = doc.defaultView;
	let stripWidth = parts.strip.clientWidth;
	const watchStrip = view !== null && 'ResizeObserver' in view ? new view.ResizeObserver(() => {
		const width = parts.strip.clientWidth;
		if (width === stripWidth) return;
		stripWidth = width;
		if (shownAt !== null) revealStop(shownAt);
	}) : null;
	watchStrip?.observe(parts.strip);
	// 지금 그림은 칸의 높이에 따라 양쪽이 빌 수 있다. 안내의 왼쪽 끝을 그림에 맞춘다.
	const watchFrame = view !== null && 'ResizeObserver' in view ? new view.ResizeObserver(([entry]) => {
		const width = entry?.borderBoxSize[0]?.inlineSize;
		if (width) parts.status.style.setProperty('--ph-now-width', `${width}px`);
	}) : null;
	watchFrame?.observe(parts.nowFrame);
	const stopWatching = o.watchInput?.((changed) => {
		different = changed;
		rehearsal?.changed(changed);
		draw();
	});

	return () => {
		unmark?.();
		unwatchCommands?.();
		desktop.stop();
		agent?.stop();
		stopWatching?.();
		watchStrip?.disconnect();
		watchFrame?.disconnect();
		stopTicking();
		stopKeys();
		shortcuts.stop();
		stopLayout();
		overview.stop();
		port.close();
		parts.zoom.stop();
		drawing?.close();
		nowFrame.close();
		nextFrame.close();
		parts.prev.removeEventListener('click', onPrev);
		parts.next.removeEventListener('click', onNext);
		timer.reset.removeEventListener('click', onReset);
		timer.stop();
		rehearsal?.stop();
		notes.stop();
		marks?.stop();
		parts.cover.removeEventListener('click', onCover);
		parts.reopen.removeEventListener('click', onReopen);
		parts.stops.forEach((go, at) => {
			const listener = onStops[at];
			if (listener !== undefined) go.removeEventListener('click', listener);
		});
		parts.main.remove();
	};
}
