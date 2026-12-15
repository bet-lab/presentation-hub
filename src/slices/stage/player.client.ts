import { holdMotions, stageMotions, type Motions } from './animations.client.ts';
import { BootRejected, type Boot } from './boot.model.ts';
import { readBoot } from './boot.wire.ts';
import { Detail, ThemeName, type FontTimeout, type SegmentIndex, type StopIndex } from './deck.values.ts';
import type { LoadSeq, SceneName } from './scene-input.values.ts';
import { moveStop, referenceInput, stopAt } from './deck.decide.ts';
import {
	DeckMessage,
	DeckRejected,
	DeckReplyTarget,
	NoTheme,
	OtherMessage,
	PlanRejected,
	ThemeChange,
	type DeckPlan,
	type StopMove
} from './deck.model.ts';
import { readExpanderInput, readPlan } from './deck-plan.wire.ts';
import { documentEffects, type StageEffects } from './effects.client.ts';
import { Load, LoadRejected, ReplyTarget, type SceneChunks, type StageInput } from './load.model.ts';
import {
	deckRejectedJson,
	deckRejectionMessage,
	errorMessage,
	failedJson,
	mountedJson,
	noticeJson,
	readHubMessage,
	readSceneModule,
	sceneIdOfModule,
	rejectionMessage,
	sceneInputJson,
	stopFailedJson,
	stopJson,
	type PlayerReplyJson,
	type SceneModule
} from './message.wire.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type StageFrame } from './mount.client.ts';
import { createReadiness, SETTLE_TIMEOUT_MS } from './ready.client.ts';
import { SettleCancelled, SettleFailed, SettleTimedOut, Settled, type SettleResult } from './ready.model.ts';
import type { Ease, ExpandDeck, MoveProgress } from './ports.ts';
import { createThemeStyles, dropThemeFonts, themeFontLoaded } from './theme.client.ts';

// 플레이어. 부모 창(허브 화면)이 보낸 load·deck 을 받아 장면 청크를 불러오고, 스타일을 건 뒤 무대에 mount 한다.
// load 는 장면 하나를 테마 없이, deck 은 덱을 펴서 정지 자리 하나를 그 덱의 테마로 그린다.
// key 는 지금 덱의 정지 자리 사이를 건너뛰고(같은 구간 안이면 장면을 다시 올리지 않고 update 로 그린다), theme 은 지금 자리의
// 테마를 바꿔 다시 그린다. 덱의 정지 자리는 그린다 → 장면의 약속이 끝나면 무대의 CSS 움직임을 그 자리의 기준 시각에 맞춘다 →
// 그 이동의 준비됨(settle: 글꼴 준비와 프레임 둘)을 기다린다 → 답한다의 차례다.
// 가장 큰 seq 의 메시지만 화면에 올리고, 늦게 끝난 앞 일의 결과와 답은 버린다. 닫은 뒤에는 아무것도 올리지 않고 답하지 않는다.

export type PlayerMessageEvent = { readonly data: unknown; readonly origin: string; readonly source: unknown };

/** 플레이어가 쓰는 창의 면. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다. */
export type PlayerWindow = {
	readonly parent: { postMessage(message: unknown, targetOrigin: string): void };
	readonly location: { readonly href: string; readonly origin: string };
	readonly innerWidth: number;
	readonly innerHeight: number;
	addEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	addEventListener(type: 'resize', listener: () => void): void;
	removeEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	removeEventListener(type: 'resize', listener: () => void): void;
};

/** 배선이 넘기는 timeline 의 함수(포트). 무대는 받은 JSON 을 그대로 넘기고 돌려받은 JSON 을 읽는다 */
export type PlayerPorts = {
	/** 덱을 편다. 덱은 거절로 답하고, 장면 메타 목록의 꼴이 틀리면 던진다. 플레이어는 둘 다 deck-rejected 로 답한다 */
	expandDeck: ExpandDeck;
	/** 정지 자리로 가는 움직임의 진행도 */
	moveProgress: MoveProgress;
	/** 전환의 이징. 전환을 그릴 때 쓴다 */
	ease: Ease;
};

export type PlayerOptions = PlayerPorts & {
	root: HTMLElement;
	win: PlayerWindow;
	resolver: (ref: string) => string;
	/** 장면 청크를 불러온다. 주소는 이미 확인한 같은 출처의 /g/<세대 id>/ 아래다 */
	importChunk(url: string): Promise<unknown>;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	/** 테마 CSS(link)가 싣는 글꼴 파일 하나를 받아 무대에서 쓸 수 있게 되면 끝난다. 받지 못하면 거절한다 */
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	/** 한도 안에 받지 못한 글꼴 파일을 테마 CSS(link)에서 뗀다. 늦게 와도 그 스타일로는 쓰이지 않는다 */
	dropFonts(link: HTMLLinkElement, urls: readonly string[]): void;
	/** 시계·타이머·프레임·문서 가시성·글꼴 준비. 전역에서 부르지 않고 이것으로 받는다 */
	effects: StageEffects;
	/** 테마 글꼴을 기다리는 한도(부트 값) */
	fontTimeout: FontTimeout;
	/** 무대 뿌리 안의 CSS 움직임 */
	motions(root: HTMLElement): Motions;
};

/** 덱의 정지 자리로 올린 장면이 선 곳: 그 deck, 구간, 건 테마. 같은 곳으로 옮기면 다시 올리지 않고 update 로 그린다 */
type Place = { readonly message: DeckMessage; readonly segment: SegmentIndex; readonly theme: ThemeName | NoTheme };
/** 올린 장면. place 는 덱의 정지 자리로 올렸을 때만 있다(load 는 null) */
type Shown = { mounted: MountedSceneModule; frame: StageFrame; links: HTMLLinkElement[]; place: Place | null };
/** 걸었지만 아직 다 읽히지 않은 장면 스타일. 그 스타일을 건 일이 가진다 */
type Staging = { links: HTMLLinkElement[]; cancel(): void };
/** 지금 덱: 가장 큰 seq 의 deck. 그리는 정지 자리와 거는 테마를 함께 둔다 */
type CurrentDeck = { readonly message: DeckMessage; readonly plan: DeckPlan; readonly at: StopIndex; readonly theme: ThemeName };
/** 장면 하나를 올리는 일과 그 일의 답 */
type Draw = {
	scene: SceneChunks;
	input: StageInput;
	theme: ThemeName | NoTheme;
	place: Place | null;
	done: PlayerReplyJson;
	failed(message: string): PlayerReplyJson;
};

const sameTheme = (a: ThemeName | NoTheme, b: ThemeName | NoTheme): boolean =>
	a instanceof ThemeName ? b instanceof ThemeName && a.is(b) : !(b instanceof ThemeName);
const samePlace = (a: Place, b: Place): boolean => a.message === b.message && a.segment.is(b.segment) && sameTheme(a.theme, b.theme);

export function createPlayer(o: PlayerOptions): { close(): void } {
	const doc = o.root.ownerDocument;
	let latest: LoadSeq | null = null;
	let shown: Shown | null = null;
	let staging: Staging | null = null;
	let deck: CurrentDeck | null = null;
	// 지금 일. 새 일을 시작하거나 닫으면 앞 일을 그만두게 한다(그 일은 올리지 않고 답하지 않는다)
	let work = new AbortController();
	// 지금 일의 이동 번호. 새 일마다 하나씩 올린다. 더 큰 번호가 오면 앞 이동의 준비됨(settle)은 취소로 끝난다
	let moves = 0;
	const readiness = createReadiness(o.effects);
	const themes = createThemeStyles({
		doc,
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		after: (ms, done) => o.effects.after(ms, done),
		fontTimeout: o.fontTimeout
	});

	const reply = (message: PlayerReplyJson): void => o.win.parent.postMessage(message, o.win.location.origin);
	const detach = (links: readonly HTMLLinkElement[]): void => {
		for (const link of links) link.remove();
	};
	// 앞 일이 기다리던 장면 스타일은 다음 일이 오거나 닫을 때 바로 뗀다
	const dropStaging = (): void => {
		if (staging === null) return;
		const last = staging;
		staging = null;
		detach(last.links);
		last.cancel();
	};
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일의 신호를 돌려준다 */
	const begin = (): AbortSignal => {
		work.abort();
		dropStaging();
		work = new AbortController();
		moves += 1;
		readiness.begin(moves);
		return work.signal;
	};

	// 장면의 destroy 는 플레이어가 건 스타일을 지우지 않으므로 여기서 뗀다.
	// destroy 가 던져도 거두기는 끝까지 하고 그 오류는 적어 두기만 한다. 부른 쪽의 답(실패의 까닭, 다음 장면)을 바꾸지 않는다
	const clear = (): void => {
		if (shown === null) return;
		const last = shown;
		shown = null;
		try {
			last.mounted.destroy();
		} catch (error) {
			console.error('장면의 destroy 가 실패했다', error);
		} finally {
			last.frame.remove();
			detach(last.links);
		}
	};

	/** 장면 스타일을 걸고 다 읽히기를 기다린다. 기다리는 동안 다음 일이 오거나 닫으면 떼고 null 을 돌려준다 */
	const attachStyles = async (scene: SceneChunks): Promise<HTMLLinkElement[] | null> => {
		const links = scene.css.map((url) => {
			const link = doc.createElement('link');
			link.rel = 'stylesheet';
			link.href = url.href;
			link.dataset.sceneStyle = scene.name.text;
			doc.head.append(link);
			return link;
		});
		let cancel = (): void => {};
		const cancelled = new Promise<null>((resolve) => {
			cancel = () => resolve(null);
		});
		const mine: Staging = { links, cancel };
		staging = mine;
		try {
			return await Promise.race([Promise.all(links.map((link) => o.styleLoaded(link))).then(() => links), cancelled]);
		} catch (error) {
			detach(links);
			throw error;
		} finally {
			if (staging === mine) staging = null;
		}
	};

	/**
	 * 덱의 정지 자리를 다 그린 뒤(장면의 준비 약속이 끝난 뒤, 글꼴 준비와 프레임 앞) 무대의 CSS 움직임을 그 자리의 기준 시각에 맞춘다.
	 * @keyframes 애니메이션은 멈춰 기준 시각에 두고 도는 전환은 끝 상태로 넘긴다. load 는 덱의 자리가 아니라 맞추지 않는다
	 */
	const hold = (draw: Draw, frame: StageFrame): void => {
		if (draw.place !== null) holdMotions(o.motions(frame.target), draw.input.time);
	};

	/**
	 * 그린 장면의 준비를 기다린다. 장면의 약속(drawn)이 끝나면 그 일이 그만두어지지 않았을 때 움직임을 맞춘다. 덱의 정지 자리는 그 뒤
	 * 그 이동의 settle 로 글꼴 준비와 프레임 둘까지 기다린다(프레임이 움직임을 맞춘 화면을 그린다). load 는 덱의 이동이 아니라 장면의
	 * 약속만 기다린다. move 는 그 일을 시작한 begin 이 정한 번호다
	 */
	const settleDraw = (
		draw: Draw,
		move: number,
		frame: StageFrame,
		drawn: Promise<unknown>,
		signal: AbortSignal
	): Promise<SettleResult> => {
		const held = drawn.then(() => {
			if (!signal.aborted) hold(draw, frame);
		});
		if (draw.place !== null) return readiness.settle(move, [held]);
		return held.then(
			() => new Settled(),
			(error: unknown) => new SettleFailed(Detail.of(errorMessage(error)))
		);
	};

	/**
	 * settle 의 결과로 그 일의 답을 보낸다. 준비됨이면 그 일의 답을, 실패면 discard 로 그 장면을 거둔 뒤 까닭을 실은 실패를 보낸다.
	 * 시간 넘김은 그린 화면을 둔 채 실패를 보낸다. 취소면 답하지 않는다(뒤 이동이 답한다)
	 */
	const answer = (result: SettleResult, draw: Draw, discard: () => void): void => {
		if (result instanceof Settled) {
			reply(draw.done);
		} else if (result instanceof SettleFailed) {
			discard();
			reply(draw.failed(result.detail.text));
		} else if (result instanceof SettleTimedOut) {
			reply(draw.failed(`${SETTLE_TIMEOUT_MS / 1000}초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)`));
		} else if (!(result instanceof SettleCancelled)) {
			const unreachable: never = result;
			return unreachable;
		}
	};

	const sameSceneOrThrow = (module: SceneModule, name: SceneName): void => {
		const id = sceneIdOfModule(module);
		if (id !== name.text) {
			throw new Error(`장면 청크의 scene.id(${id ?? '없음'})가 불러온 장면(${name.text})과 다르다`);
		}
	};

	/** 장면 하나를 올리고 그 일의 답을 보낸다. signal 이 그만두라고 하면 더 올리지 않고 답하지 않는다 */
	const show = async (draw: Draw, signal: AbortSignal): Promise<void> => {
		const live = (): boolean => !signal.aborted;
		// show 와 update 는 그만두지 않은 일에서 기다림 없이 불린다. 그래서 지금 번호가 이 일을 시작한 begin 의 번호다
		const move = moves;
		let links: HTMLLinkElement[] = [];
		let frame: StageFrame | null = null;
		let mine: Shown | null = null;
		try {
			const module = readSceneModule(await o.importChunk(draw.scene.js.href));
			if (!live()) return;
			if (module === null) throw new Error('장면 청크가 mount 와 configureMedia 함수를 내보내지 않는다');
			// scene.id 는 세 번 본다. 장면 코드(앞 장면의 destroy, configureMedia, 기다리는 사이에 도는 코드)가
			// 그 값을 바꿀 수 있어서다. 스타일을 걸기 전, 스타일을 기다린 뒤 앞 장면을 거두기 전(바뀌었으면 그리던
			// 장면을 그대로 둔다), 그리고 mount 를 부르기 바로 앞이다
			sameSceneOrThrow(module, draw.scene.name);
			const attached = await attachStyles(draw.scene);
			if (attached === null) return;
			links = attached;
			if (!live()) {
				detach(links);
				return;
			}
			sameSceneOrThrow(module, draw.scene.name);
			// 같은 장면이어도 앞의 것을 destroy 하고 새 청크로 다시 mount 한다
			clear();
			frame = createStageFrame(o.root, o.win, draw.input.canvas, draw.theme);
			const mounted = mountSceneModule(frame.target, module, sceneInputJson(draw.input), o.resolver, (m) =>
				sameSceneOrThrow(m, draw.scene.name)
			);
			const placed: Shown = { mounted, frame, links, place: draw.place };
			mine = placed;
			shown = placed;
			const result = await settleDraw(draw, move, frame, Promise.resolve(mounted.ready), signal);
			if (!live()) return;
			// 준비 약속이 거절되면 이 일이 올린 장면을 거둔다. 더 새 일이 이미 갈아 끼웠거나 닫았으면 할 일이 없다
			answer(result, draw, () => {
				if (shown === placed) clear();
			});
		} catch (error) {
			// 이 일이 올린 것은 거둔다. 더 새 일이 이미 갈아 끼웠거나 닫았으면 둘 다 할 일이 없다
			if (mine === null) {
				frame?.remove();
				detach(links);
			} else if (shown === mine) {
				clear();
			}
			if (live()) reply(draw.failed(errorMessage(error)));
		}
	};

	/**
	 * 올려 둔 장면을 같은 곳의 다른 자리 입력으로 update 하고 그 일의 답을 보낸다. 요소를 다시 만들지 않으므로 걸려 있던 CSS 움직임이
	 * 남고, 답 앞에서 그것을 기준 시각에 맞춘다. update 가 던지거나 거절하면 장면을 거두고 실패로 답한다. 그만둔 일이면 답하지도 거두지도
	 * 않는다. 같은 장면은 더 새 일이 update 하고 있거나(그 일이 같은 장면의 준비 약속과 자기 update 를 다시 기다린다), 다른 구간을 올리며
	 * 갈아 끼울 것이라, 장면을 어떻게 할지는 더 새 일이 정한다
	 */
	const update = async (here: Shown, draw: Draw, signal: AbortSignal): Promise<void> => {
		const move = moves;
		try {
			// 처음 그리기를 기다리던 일은 다음 key 가 그만두게 했을 수 있다. 그 약속과 이번 update 의 약속을 함께 기다린다
			const drawn = Promise.all([here.mounted.ready, here.mounted.update(sceneInputJson(draw.input))]);
			const result = await settleDraw(draw, move, here.frame, drawn, signal);
			if (signal.aborted) return;
			answer(result, draw, () => {
				if (shown === here) clear();
			});
		} catch (error) {
			// update 가 바로 던졌다
			if (signal.aborted) return;
			if (shown === here) clear();
			reply(draw.failed(errorMessage(error)));
		}
	};

	/**
	 * 지금 덱의 정지 자리를 그 자리의 기준 화면으로 그린다. 장면을 찾고, 테마를 걸고(알림은 바로 보낸다), 장면을 그린 뒤 stop 으로 답한다.
	 * 올려 둔 장면이 같은 deck 의 같은 구간이고 건 테마도 같으면 다시 올리지 않고 update 한다. 구간이나 테마가 바뀌었거나 새 deck 이면
	 * 다시 올린다. 어느 길이든 기준 화면은 그 자리의 입력만으로 정해진다. 던지는 것은 showStop 이 받는다.
	 */
	const drawStop = async (current: CurrentDeck, signal: AbortSignal): Promise<void> => {
		const { message, plan, at } = current;
		const stop = stopAt(plan, at);
		if (stop === null) throw new RangeError(`지금 덱 밖의 정지 자리다: ${at.value}`);
		const scene = message.scenes.find(stop.scene);
		if (scene === null) {
			reply(stopFailedJson(message.seq, at, `정지 자리 ${at.value} 의 장면 ${stop.scene.text} 가 deck 메시지의 scenes 에 없다`));
			return;
		}
		const outcome = await themes.apply(current.theme, message.themes, signal);
		if (signal.aborted) return;
		for (const notice of outcome.notices) reply(noticeJson(message.seq, notice));
		const place: Place = { message, segment: stop.segment, theme: outcome.theme };
		const draw: Draw = {
			scene,
			input: referenceInput(plan, stop),
			theme: outcome.theme,
			place,
			done: stopJson(message.seq, at),
			failed: (text) => stopFailedJson(message.seq, at, text)
		};
		const here = shown;
		if (here !== null && here.place !== null && samePlace(here.place, place)) {
			await update(here, draw, signal);
		} else {
			await show(draw, signal);
		}
	};

	/** 정지 자리를 그린다. 그리다 던지면(테마 걸기, 기준 화면의 입력) 그 까닭으로 stop-failed 를 답한다. 그만둔 일이면 답하지 않는다 */
	const showStop = async (current: CurrentDeck, signal: AbortSignal): Promise<void> => {
		try {
			await drawStop(current, signal);
		} catch (error) {
			if (!signal.aborted) reply(stopFailedJson(current.message.seq, current.at, errorMessage(error)));
		}
	};

	/**
	 * 덱을 편다. deck 메시지의 덱과 장면 메타 목록을 JSON 으로 읽어 받은 그대로 넘긴다. 읽지 못하거나, 펴는 함수가 거절하거나 던지면
	 * (장면 메타 목록의 꼴이 틀리다) 그 까닭으로 거절한다
	 */
	const expand = (message: DeckMessage): DeckPlan | PlanRejected => {
		const input = readExpanderInput(message.source.deck, message.source.sceneMetas);
		if (input instanceof PlanRejected) return input;
		try {
			return readPlan(o.expandDeck(input.deck, input.scenes));
		} catch (error) {
			return new PlanRejected(Detail.of(`덱을 펴지 못했다: ${errorMessage(error)}`));
		}
	};

	const onDeck = (message: DeckMessage): void => {
		if (latest !== null && !message.seq.isAfter(latest)) return;
		latest = message.seq;
		const signal = begin();
		deck = null;
		const plan = expand(message);
		if (plan instanceof PlanRejected) {
			reply(deckRejectedJson(message.seq, plan.detail.text));
			return;
		}
		if (stopAt(plan, message.at) === null) {
			const range = plan.stops.length === 0 ? '없다' : `0–${plan.stops.length - 1}`;
			reply(deckRejectedJson(message.seq, `at ${message.at.value} 은 이 덱의 정지 자리(${range}) 밖이다`));
			return;
		}
		deck = { message, plan, at: message.at, theme: plan.theme };
		void showStop(deck, signal);
	};

	/** 번호를 읽었지만 받지 못한 메시지. 더 새 번호면 앞 일을 그만두게 하고 지금 덱을 없앤 뒤 그 번호에 거절로 답한다 */
	const onRejected = (seq: LoadSeq, answer: PlayerReplyJson): void => {
		if (latest !== null && !seq.isAfter(latest)) return;
		latest = seq;
		begin();
		deck = null;
		reply(answer);
	};

	const onLoad = (load: Load): void => {
		if (latest !== null && !load.seq.isAfter(latest)) return;
		latest = load.seq;
		const signal = begin();
		deck = null;
		const target = load.target();
		void show(
			{
				scene: load.scene,
				input: load.input,
				theme: new NoTheme(),
				place: null,
				done: mountedJson(target),
				failed: (text) => failedJson(target, text)
			},
			signal
		);
	};

	/**
	 * 지금 덱에서 그릴 자리나 테마를 바꾸고 다시 그린다. key·theme 에는 번호가 없어 덱의 seq 로 답한다.
	 * 커서와 테마는 메시지마다 바로 바꾸고, 앞 메시지가 아직 그리는 중이면 그 일을 그만두게 한다(그 자리는 답하지 않는다).
	 * 덱이 없으면(아직 안 왔거나, load·거절이 덱을 없앴다) 버린다.
	 */
	const redraw = (change: (current: CurrentDeck) => CurrentDeck): void => {
		if (deck === null) return;
		const signal = begin();
		deck = change(deck);
		void showStop(deck, signal);
	};
	const onMove = (move: StopMove): void => redraw((current) => ({ ...current, at: moveStop(move, current.plan, current.at) }));
	const onTheme = (change: ThemeChange): void => redraw((current) => ({ ...current, theme: change.theme }));

	const onMessage = (event: PlayerMessageEvent): void => {
		if (event.source !== o.win.parent || event.origin !== o.win.location.origin) return;
		const read = readHubMessage(event.data, o.win.location.href);
		if (read instanceof Load) {
			onLoad(read);
		} else if (read instanceof LoadRejected) {
			const target = read.replyTo;
			if (target instanceof ReplyTarget) onRejected(target.seq, failedJson(target, rejectionMessage(read)));
		} else if (read instanceof DeckMessage) {
			onDeck(read);
		} else if (read instanceof DeckRejected) {
			const target = read.replyTo;
			if (target instanceof DeckReplyTarget) onRejected(target.seq, deckRejectedJson(target.seq, deckRejectionMessage(read)));
		} else if (read instanceof ThemeChange) {
			onTheme(read);
		} else if (!(read instanceof OtherMessage)) {
			onMove(read);
		}
	};

	const onResize = (): void => shown?.frame.fit();

	o.win.addEventListener('message', onMessage);
	o.win.addEventListener('resize', onResize);
	return {
		close: () => {
			work.abort();
			readiness.close();
			deck = null;
			o.win.removeEventListener('message', onMessage);
			o.win.removeEventListener('resize', onResize);
			dropStaging();
			clear();
		}
	};
}

/**
 * 문서의 부트 값(<script type="application/json" id="ph-boot">). 없으면 embed 와 글꼴 한도 15초다.
 * 틀린 부트 값은 허브 서버(작업 6)나 시험이 넣은 값의 결함이라 던진다. 기본값으로 가면 present·capture 를 뜻한 문서가
 * embed 로 떠서 결함이 숨기 때문이다. 플레이어는 시작하지 않고, 까닭은 문서의 콘솔에 남는다.
 */
export function documentBoot(doc: Document): Boot {
	const script = doc.querySelector('script#ph-boot[type="application/json"]');
	const read = readBoot(script === null ? null : (script.textContent ?? ''));
	if (read instanceof BootRejected) {
		throw new Error(`부트 값(#ph-boot)의 칸이 맞지 않다: ${read.fields.map((f) => f.text).join(', ')}`);
	}
	return read;
}

/** 문서에 건 스타일이 읽히기를 기다린다 */
function linkLoaded(link: HTMLLinkElement): Promise<void> {
	if (link.sheet !== null) return Promise.resolve();
	return new Promise((resolve, reject) => {
		link.addEventListener('load', () => resolve(), { once: true });
		link.addEventListener('error', () => reject(new Error(`장면 스타일을 불러오지 못했다: ${link.href}`)), {
			once: true
		});
	});
}

/**
 * 플레이어 문서의 진입점이 부른다. 장면 청크는 이 한 곳의 import() 로 불러온다. 부트 값을 읽고(틀리면 던진다), 창과 문서로
 * 효과 묶음(시계, 타이머, 프레임, 가시성, 글꼴 준비)을 만들어 넘긴다. 테마 글꼴은 문서의 글꼴 목록으로 기다린다.
 * ports 는 배선이 넘긴 timeline 의 함수와 매체 해석기(media)다. 8a 에서 행동을 갖는 모드는 embed 하나이고, 모드는 읽어 두기만 한다.
 */
export function startPlayer(root: HTMLElement, win: Window, ports: PlayerPorts & { media: (ref: string) => string }): void {
	const boot = documentBoot(root.ownerDocument);
	createPlayer({
		root,
		win,
		resolver: ports.media,
		expandDeck: ports.expandDeck,
		moveProgress: ports.moveProgress,
		ease: ports.ease,
		importChunk: (url) => import(/* @vite-ignore */ url),
		styleLoaded: linkLoaded,
		fontLoaded: themeFontLoaded,
		dropFonts: dropThemeFonts,
		effects: documentEffects(win, root.ownerDocument),
		fontTimeout: boot.fontTimeout,
		motions: stageMotions
	});
}
