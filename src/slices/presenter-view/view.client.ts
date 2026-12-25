import type { PresenterDeck } from './boot.model.ts';
import { createStopFrame, type ConnectFrame, type StopFrame } from './frame.client.ts';
import { listenViewKeys } from './keys.client.ts';
import type { Memory } from './memory.client.ts';
import { createOverview } from './overview.client.ts';
import { beatText, button, element, placesBySegment, slideNumber, stopLabel } from './parts.client.ts';
import type { LoadPicture } from './pictures.client.ts';

// 발표자 보기 화면. 발표 화면이 보낸 상태만 그린다: 지금 자리, 전체 자리 수, 경과 시간, 이어져 있는지. 스스로 자리를 정하지 않고,
// 누른 단추와 키는 명령으로 보내기만 한다(발표 화면이 처리하고 새 상태로 답한다).
// 자리는 슬라이드 번호(청중 화면의 쪽 번호)로 적고, 한 슬라이드에서 여러 번 멈추면 그 안의 몇째인지를 작게 덧붙인다.
// 화면은 머리 띠(덱 제목, 전체 위치, 경과 시간과 다시 재기), 지금 화면, 다음 화면, 노트, 자리 띠(정지 자리마다 단추), 이전·다음·전체 보기
// 단추와 이음 상태다. 전체 보기는 overview.client.ts 가 그린다. 배치와 밝기는 플레이어 문서의 presenter.css 가 정한다.
// 경과 시간은 받은 값에 받은 뒤 지난 시간을 더해 그린다. 끊기면 마지막 값에서 멈춘다.

/** 발표 화면이 보낸 상태(presenter-link 의 PresenterSnapshot 과 같은 꼴) */
export type LinkState = {
	at: number;
	total: number;
	time: number;
	elapsedMs: number;
	connected: boolean;
	input?: string;
	/** 청중 화면을 가렸으면 그 색 */
	cover?: 'black' | 'white';
};
export type LinkAction = 'next' | 'prev' | 'goto' | 'resetClock' | 'coverBlack' | 'coverWhite';
/** 발표 화면과 잇는 쪽(presenter-link 의 PresenterHandle 과 같은 꼴) */
export type LinkPort = { send(action: LinkAction, at?: number): void; close(): void };

export type ViewOptions = {
	/** 허브가 이 문서와 지금 덱의 입력이 다른지 알린다. 돌려준 함수가 구독을 거둔다. */
	watchInput?(notify: (different: boolean) => void): () => void;
	/** 전체 보기의 그림을 받는다. 없으면(구운 덱) 번호와 글로 보인다 */
	loadPicture?: LoadPicture | undefined;
	/** 구운 덱이 주는 캡처 틀 연결. 없으면 허브의 카드 문서를 쓴다. */
	connectFrame?: ConnectFrame;
	/** 발표 화면과 잇는다. 상태를 받을 때마다 onState 를 부른다 */
	connect(onState: (state: LinkState) => void): LinkPort;
	/** 발표자가 정한 것을 이 브라우저에 기억한다. 없으면 기억하지 않는다 */
	memory?: Memory;
	/** 지금 시각(ms, 단조) */
	now(): number;
	/** ms 마다 부른다. 돌려준 함수가 그만 부른다 */
	every(ms: number, tick: () => void): () => void;
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** 경과 시간을 글로. 한 시간이 안 되면 분:초, 넘으면 시:분:초다 */
export function clockText(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** 경과 시간을 화면 읽기 프로그램이 읽는 글로 */
const clockLabel = (ms: number): string => {
	const total = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	return [hours > 0 ? `${hours}시간` : '', minutes > 0 || hours > 0 ? `${minutes}분` : '', `${seconds}초`].filter((part) => part !== '').join(' ');
};

type Parts = {
	readonly main: HTMLElement;
	readonly place: HTMLElement;
	readonly placeNow: HTMLElement;
	readonly placeBeat: HTMLElement;
	readonly clock: HTMLTimeElement;
	readonly reset: HTMLButtonElement;
	readonly where: HTMLElement;
	readonly nextWhere: HTMLElement;
	readonly notes: HTMLElement;
	readonly status: HTMLElement;
	readonly prev: HTMLButtonElement;
	readonly next: HTMLButtonElement;
	readonly all: HTMLButtonElement;
	readonly cover: HTMLButtonElement;
	readonly coveredNotice: HTMLElement;
	/** 전체 보기가 덮는 것. 상태 글은 덮인 동안에도 읽히게 뺀다 */
	readonly covered: readonly HTMLElement[];
	readonly notesBox: HTMLElement;
	readonly stops: readonly HTMLButtonElement[];
	readonly nowFrame: HTMLElement;
	readonly nextFrame: HTMLElement;
};

/** 화면 가리기 단추의 글. 가렸으면 걷는 단추가 된다 */
const COVER_LABEL = { open: '화면 가리기', covered: '화면 보이기' };
const COVERED = { black: '청중 화면을 검게 가렸습니다', white: '청중 화면을 희게 가렸습니다' };

/** 화면의 뼈대를 만든다. 값은 render 가 채운다 */
function build(root: HTMLElement, deck: PresenterDeck): Parts {
	const doc = root.ownerDocument;
	const main = element(doc, 'main', 'ph-presenter');
	main.style.setProperty('--ph-canvas', `${deck.canvas.w} / ${deck.canvas.h}`);
	main.style.setProperty('--ph-ratio', String(deck.canvas.w / deck.canvas.h));
	main.dataset.link = 'waiting';

	const bar = element(doc, 'header', 'ph-presenter-bar');
	const title = element(doc, 'h1', 'ph-presenter-title', deck.title.text);
	const place = element(doc, 'p', 'ph-presenter-place');
	const placeNow = element(doc, 'span', 'ph-presenter-place-now', '–');
	const placeBeat = element(doc, 'span', 'ph-presenter-place-beat');
	const places = placesBySegment(deck);
	place.append(
		element(doc, 'span', 'ph-presenter-place-word', '슬라이드 '), placeNow,
		element(doc, 'span', 'ph-presenter-place-total', ` / ${places.size}`), ' ', placeBeat
	);
	const timer = element(doc, 'div', 'ph-presenter-timer');
	const clock = element(doc, 'time', 'ph-presenter-clock', clockText(0));
	clock.setAttribute('role', 'timer');
	clock.setAttribute('aria-label', '지난 시간 0초');
	const reset = button(doc, 'ph-presenter-reset', '다시 재기');
	timer.append(clock, reset);
	bar.append(title, place, timer);

	const nowBox = element(doc, 'section', 'ph-presenter-now');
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
	nowFrame.append(coveredNotice);
	nowFit.append(nowFrame);
	nowBox.append(nowHead, nowFit);

	const nextBox = element(doc, 'section', 'ph-presenter-next');
	nextBox.setAttribute('aria-labelledby', 'ph-presenter-next-label');
	const nextHead = element(doc, 'div', 'ph-presenter-head');
	const nextLabel = element(doc, 'h2', 'ph-presenter-label', '다음');
	nextLabel.id = 'ph-presenter-next-label';
	const nextWhere = element(doc, 'p', 'ph-presenter-where');
	nextHead.append(nextLabel, nextWhere);
	const nextFrame = element(doc, 'div', 'ph-presenter-frame');
	nextFrame.append(element(doc, 'p', 'ph-presenter-end', '마지막 화면입니다'));
	const nextFit = element(doc, 'div', 'ph-presenter-fit');
	nextFit.append(nextFrame);
	nextBox.append(nextHead, nextFit);

	const notesBox = element(doc, 'section', 'ph-presenter-notes');
	notesBox.setAttribute('aria-labelledby', 'ph-presenter-notes-label');
	const notesLabel = element(doc, 'h2', 'ph-presenter-label', '노트');
	notesLabel.id = 'ph-presenter-notes-label';
	const notes = element(doc, 'div', 'ph-presenter-notes-body');
	notesBox.append(notesLabel, notes);

	const nav = element(doc, 'nav', 'ph-presenter-nav');
	nav.setAttribute('aria-label', '정지 자리');
	const steps = element(doc, 'div', 'ph-presenter-steps');
	const prev = button(doc, 'ph-presenter-step', '이전');
	const next = button(doc, 'ph-presenter-step', '다음');
	const all = button(doc, 'ph-presenter-step', '전체 보기');
	const cover = button(doc, 'ph-presenter-step ph-presenter-cover', COVER_LABEL.open);
	cover.setAttribute('aria-keyshortcuts', 'B');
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

	main.append(bar, nowBox, nextBox, notesBox, nav);
	root.append(main);
	const covered = [nowLabel, where, nowFit, nextBox, notesBox];
	return {
		main, place, placeNow, placeBeat, clock, reset, where, nextWhere, notes, status, prev, next, all, covered, notesBox, stops, nowFrame, nextFrame,
		cover, coveredNotice
	};
}

/** 노트 글을 문단으로. 빈 줄이 문단을 가르고, 문단 안의 줄바꿈은 그대로 둔다 */
const paragraphs = (doc: Document, text: string, className: string): HTMLParagraphElement[] =>
	text
		.split(/\n\s*\n/)
		.map((part) => part.trim())
		.filter((part) => part !== '')
		.map((part) => element(doc, 'p', className, part));

/** 발표자 보기를 어둡게 그린다. 발표장은 어둡고, 발표자의 화면이 밝으면 청중 쪽으로 빛이 샌다 */
const DARK = true;

const STATUS = {
	waiting: '발표 화면을 기다리는 중입니다',
	lost: '발표 화면과 끊겼습니다. 다시 잇는 중입니다',
	stale: '발표 화면의 덱이 바뀌었습니다. 이 창을 다시 불러오세요',
	linked: ''
};

/** 발표자 보기를 root 에 그리고 발표 화면과 잇는다. 돌려준 함수가 화면을 거두고 잇기를 그만둔다 */
export function startView(root: HTMLElement, deck: PresenterDeck, o: ViewOptions): () => void {
	const doc = root.ownerDocument;
	doc.title = `발표자 보기 · ${deck.title.text}`;
	doc.documentElement.dataset.presenter = '';
	doc.documentElement.classList.toggle('dark', DARK);
	const parts = build(root, deck);
	const places = placesBySegment(deck);
	let cardExpired = false;
	const expired = (): void => {
		cardExpired = true;
		draw();
	};
	const nowFrame: StopFrame = createStopFrame(parts.nowFrame, deck.frame.href, '지금 화면', o.connectFrame, expired);
	const nextFrame: StopFrame = createStopFrame(parts.nextFrame, deck.frame.href, '다음 화면', o.connectFrame, expired);

	let last: LinkState | null = null;
	/** 마지막 상태를 받은 시각 */
	let receivedAt = 0;
	let shownClock = '';
	let shownAt: number | null = null;

	const elapsed = (): number => {
		if (last === null) return 0;
		return last.connected ? last.elapsedMs + Math.max(0, o.now() - receivedAt) : last.elapsedMs;
	};

	const drawClock = (): void => {
		const ms = elapsed();
		const text = clockText(ms);
		if (text === shownClock) return;
		shownClock = text;
		parts.clock.textContent = text;
		parts.clock.dateTime = `PT${Math.floor(ms / 1000)}S`;
		// 초마다 바뀌는 글을 읽게 하지 않는다. 이름은 분이 바뀔 때만 고친다
		if (text.endsWith(':00') || parts.clock.getAttribute('aria-label') === '지난 시간 0초') {
			parts.clock.setAttribute('aria-label', `지난 시간 ${clockLabel(ms)}`);
		}
	};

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
		parts.placeNow.textContent = String(slideNumber(stop));
		parts.placeBeat.textContent = beatText(stop, places);
		const beat = count > 1 ? `, 화면 ${count}개 가운데 ${stop.beat.value + 1}번째` : '';
		parts.place.setAttribute('aria-label', `슬라이드 ${places.size}장 가운데 ${slideNumber(stop)}번째${beat}`);
	};

	let shownNotes: string | null = null;

	const drawNotes = (at: number): void => {
		const stop = deck.stops[at];
		// 멈춤점에 제 노트가 없으면 넘겨도 구간의 노트가 그대로다. 같은 글은 다시 그리지 않아 내려 읽던 곳이 남는다
		const notes = JSON.stringify([stop?.beatNotes?.text ?? null, stop?.notes?.text ?? null]);
		if (notes === shownNotes) return;
		shownNotes = notes;
		const blocks: HTMLElement[] = [];
		if (stop?.beatNotes !== null && stop?.beatNotes !== undefined) {
			blocks.push(...paragraphs(doc, stop.beatNotes.text, 'ph-presenter-beat-note'));
		}
		if (stop?.notes !== null && stop?.notes !== undefined) blocks.push(...paragraphs(doc, stop.notes.text, 'ph-presenter-note'));
		parts.main.dataset.notes = blocks.length > 0 ? 'some' : 'none';
		if (blocks.length === 0) blocks.push(element(doc, 'p', 'ph-presenter-no-notes', '이 화면에는 노트가 없습니다'));
		parts.notes.replaceChildren(...blocks);
		// 칸은 같은 요소라 앞 노트에서 내려 읽던 만큼이 남는다. 그대로 두면 새 노트의 첫 줄이 가려진다
		parts.notes.scrollTop = 0;
	};

	const drawPlace = (at: number, total: number): void => {
		if (at === shownAt) return;
		shownAt = at;
		drawPlaceNumber(at);
		parts.where.textContent = whereText(at);
		const following = at + 1 < total ? at + 1 : null;
		parts.nextWhere.textContent = following === null ? '' : whereText(following);
		parts.main.dataset.last = following === null ? 'true' : 'false';
		nowFrame.show(at);
		nextFrame.show(following);
		drawNotes(at);
		for (const go of parts.stops) {
			if (Number(go.dataset.at) === at) go.setAttribute('aria-current', 'step');
			else go.removeAttribute('aria-current');
		}
		parts.stops[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	};

	// 목록은 저장 사실만 알려 준다. 두 창의 판은 서로의 문서를 열 때 받은 값으로만 비교한다.
	const opened = new URL(deck.frame.href).searchParams.get('input') || null;
	/** 한쪽이 입력 판을 모르는 이전 문서면 기존 자리 수 검사만 적용한다. */
	const mismatched = (state: LinkState): boolean =>
		opened !== null && state.input !== undefined && state.input !== opened;

	/** 다른 판의 자리 번호로 명령을 보내지 않는다. 같은 옛 판에서는 계속 발표할 수 있다. */
	const linkOf = (state: LinkState | null): keyof typeof STATUS => {
		if (cardExpired) return 'stale';
		if (state === null) return 'waiting';
		if (!state.connected) return 'lost';
		return mismatched(state) || state.total !== deck.stops.length ? 'stale' : 'linked';
	};

	let different = false;
	/** 두 문서가 다른 경우에는 최신 목록이 어느 쪽과 같든 두 창을 모두 안내한다. */
	const drawStatus = (link: keyof typeof STATUS): void => {
		const mismatch = link === 'stale' && last !== null && mismatched(last);
		parts.status.classList.toggle('ph-presenter-input', cardExpired || mismatch || (link === 'linked' && different));
		let text = STATUS[link];
		if (cardExpired) text = '이 버전의 화면을 불러올 수 없습니다. 두 창을 다시 열어 주세요.';
		else if (mismatch) text = '발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.';
		else if (link === 'linked' && different) text = '덱이 바뀌었습니다. 발표 화면과 이 창을 다시 열면 새 판을 볼 수 있습니다.';
		if (parts.status.textContent !== text) parts.status.textContent = text;
	};

	/** 청중 화면을 가렸는지 알린다. 끊긴 동안에는 청중이 무엇을 보는지 모르므로 알리지 않는다 */
	const drawCover = (color: LinkState['cover'] | null): void => {
		const text = color === undefined || color === null ? '' : COVERED[color];
		if (text === '') delete parts.main.dataset.cover;
		else parts.main.dataset.cover = color ?? '';
		if (parts.coveredNotice.textContent !== text) parts.coveredNotice.textContent = text;
		parts.cover.textContent = text === '' ? COVER_LABEL.open : COVER_LABEL.covered;
	};

	const draw = (): void => {
		const state = last;
		const link = linkOf(state);
		parts.main.dataset.link = link;
		drawStatus(link);
		const usable = link === 'linked';
		// 가린 동안에는 이전과 다음이 걷기만 하므로 처음과 마지막 자리에서도 쓸 수 있다
		const covered = state?.cover !== undefined;
		parts.prev.disabled = !usable || state === null || (state.at <= 0 && !covered);
		parts.next.disabled = !usable || state === null || (state.at >= state.total - 1 && !covered);
		parts.cover.disabled = !usable;
		drawCover(usable ? state?.cover : null);
		parts.reset.disabled = !usable;
		for (const go of parts.stops) go.disabled = !usable;
		overview.draw(state?.at ?? null, usable);
		if (state !== null && state.at < deck.stops.length) drawPlace(state.at, deck.stops.length);
		drawClock();
	};

	// 이미 서 있는 자리를 고르면 닫기만 한다. 명령을 보내면 발표 화면이 그 자리의 기준 화면으로 다시 서며 움직임이 끊긴다
	const overview = createOverview(
		{ root: parts.main, before: parts.notesBox, toggle: parts.all, next: parts.next, covered: parts.covered },
		deck,
		(at) => {
			if (at !== shownAt) send('goto', at);
		},
		o.loadPicture
	);

	const port = o.connect((state) => {
		last = state;
		receivedAt = o.now();
		draw();
	});

	// 키도 단추와 같은 때에만 보낸다. 판이나 자리 수가 다르면 이 창의 자리 번호를 발표 화면에 쓸 수 없다.
	const send = (action: LinkAction, at?: number): void => {
		if (linkOf(last) !== 'linked') return;
		port.send(action, at);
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
	// 가린 색을 다시 청하면 걷힌다
	const onCover = (event: MouseEvent): void => press(last?.cover === 'white' ? 'coverWhite' : 'coverBlack')(event);
	parts.cover.addEventListener('click', onCover);
	parts.prev.addEventListener('click', onPrev);
	parts.next.addEventListener('click', onNext);
	parts.reset.addEventListener('click', onReset);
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
		black: () => send('coverBlack'),
		white: () => send('coverWhite'),
		overview
	});
	const stopTicking = o.every(250, drawClock);
	draw();
	const stopWatching = o.watchInput?.((changed) => {
		different = changed;
		drawStatus(linkOf(last));
	});

	return () => {
		stopWatching?.();
		stopTicking();
		stopKeys();
		overview.stop();
		port.close();
		nowFrame.close();
		nextFrame.close();
		parts.prev.removeEventListener('click', onPrev);
		parts.next.removeEventListener('click', onNext);
		parts.reset.removeEventListener('click', onReset);
		parts.cover.removeEventListener('click', onCover);
		parts.stops.forEach((go, at) => {
			const listener = onStops[at];
			if (listener !== undefined) go.removeEventListener('click', listener);
		});
		parts.main.remove();
	};
}
