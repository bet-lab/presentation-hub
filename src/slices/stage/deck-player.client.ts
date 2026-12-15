import { holdMotions, type Motions } from './animations.client.ts';
import { Detail, ThemeName, type FontTimeout } from './deck.values.ts';
import { InvalidValue, SceneProps } from './scene-input.values.ts';
import { moveStop, stopAt } from './deck.decide.ts';
import { NoTheme, PlanRejected, type DeckMessage, type DeckPlan, type StopMove, type ThemeChange } from './deck.model.ts';
import { readExpanderInput, readPlan } from './deck-plan.wire.ts';
import type { StageEffects } from './effects.client.ts';
import type { StageInput } from './load.model.ts';
import { readFrame, readMoveProgress } from './frame.wire.ts';
import {
	deckRejectedJson,
	errorMessage,
	noticeJson,
	sceneInputJson,
	stopFailedJson,
	stopJson,
	type PlayerReplyJson
} from './message.wire.ts';
import { migrateSegment } from './migrate.client.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type ViewSource } from './mount.client.ts';
import { answerSettle, detachLinks, discardFrame, prepareScene, removePlaced, sameSceneOrThrow, type Placed, type Prepared } from './place.client.ts';
import type { Readiness } from './ready.client.ts';
import type { ExpandDeck, FrameJson, MoveProgress, TimelineJson } from './ports.ts';
import { frameSegments } from './segment.decide.ts';
import type { Frame, SegmentDraw } from './segment.model.ts';
import { createThemeStyles } from './theme.client.ts';

// 덱 길. deck 을 펴서 지금 덱으로 두고, key 와 theme 이 지금 덱의 정지 자리와 테마를 바꾼다. 정지 자리마다 그 자리의 기준 화면을 그리는
// 프레임(t = 1, 그 자리의 기준 시각, 전환 없음)을 만들어 그린다.
// 프레임 하나는 구간 셋(지금 구간과 그 앞뒤, 전환 중이면 나가는 구간)으로 그린다. 구간마다 무대 틀(.ph-stage > .ph-theme)이 하나이고,
// 보이는 구간은 하나다(segment.decide.ts 의 visibility). 같은 deck 과 같은 테마에서 남는 구간은 다시 올리지 않고 update 하며, 셋 밖의
// 구간은 destroy 한다. 진행도는 timeline 의 진행도 포트로 얻는다. 장면이 deck 메시지에 없는 구간은 장면 id 를 적은 상자로 그린다.
// 구간을 올릴 때 그 구간의 props 를 장면 판으로 한 번 옮기고(migrate.client.ts), 옮기지 못한 구간은 까닭을 적은 상자로 그린다.
// 지금 구간을 불러오는 대로 화면을 바꿔 보이고, 새로 드는 앞뒤 구간은 그 뒤 불러오는 대로 숨겨 올린다 → 구간마다 장면의 약속이 끝나면
// 무대의 CSS 움직임을 그 구간의 시각에 맞춘다 → 그 이동의 준비됨(settle)을 이 프레임의 모든 구간(앞뒤 구간의 불러오기와 올리기, 아직
// 끝나지 않은 남은 구간의 약속 포함)에 걸어 기다린다 → 답한다의 차례다. 어느 구간이든 실패하면 stop-failed 이고 화면은 그 구간만
// 고친다. 장면 청크는 받은 importChunk 로 불러온다(계산한 import() 는 player.client.ts 한 곳에 있다). 일의 번호와 그만두기(begin)와
// 준비됨은 플레이어가 가진다.

/** 일 하나: 그 일을 그만두게 하는 신호와 그 일의 이동 번호 */
export type Job = { readonly signal: AbortSignal; readonly move: number };

export type DeckPlayerOptions = {
	root: HTMLElement;
	view: ViewSource;
	resolver: (ref: string) => string;
	importChunk(url: string): Promise<unknown>;
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	dropFonts(link: HTMLLinkElement, urls: readonly string[]): void;
	effects: StageEffects;
	fontTimeout: FontTimeout;
	motions(root: HTMLElement): Motions;
	expandDeck: ExpandDeck;
	moveProgress: MoveProgress;
	readiness: Readiness;
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일을 돌려준다 */
	begin(): Job;
	reply(message: PlayerReplyJson): void;
	/** load 길이 올린 장면을 거둔다. 덱의 구간을 화면에 올리는 그때 부른다 */
	release(): void;
};

export type DeckPlayer = {
	/** 새 deck. 번호는 플레이어가 이미 보았다 */
	open(message: DeckMessage): void;
	move(move: StopMove): void;
	theme(change: ThemeChange): void;
	/** 지금 덱을 없앤다(load 나 거절이 왔다). 화면은 그대로 둔다 */
	forget(): void;
	/** 올린 구간을 모두 거둔다(load 가 장면을 올린다, 닫는다) */
	clear(): void;
	fit(): void;
};

/** 지금 덱: 가장 큰 seq 의 deck. 편 덱과 그 JSON(진행도 포트에 넘긴다), 그리는 정지 자리와 거는 테마를 함께 둔다 */
type CurrentDeck = {
	readonly message: DeckMessage;
	readonly plan: DeckPlan;
	readonly timeline: TimelineJson;
	readonly at: DeckMessage['at'];
	readonly theme: ThemeName;
};
/**
 * 띄운 구간 하나. input 은 마지막으로 그린 편 덱의 입력이고(다시 그릴지 가를 때 견준다), props 는 장면 판으로 옮긴 props 다(올릴 때
 * 한 번 옮기고, 장면에 넘기는 입력은 늘 이 props 를 쓴다). drawn 은 마지막으로 그린 일(mount 나 update)의 약속이고, held 는 그 약속
 * 뒤에 살아 있는 일이 움직임을 맞췄는지다. 맞추지 못한 채 남은 구간(그 일이 그만둬졌다)은 다음 이동이 그 약속을 다시 기다려 맞춘다
 */
type Segment = { readonly placed: Placed; input: StageInput; readonly props: SceneProps; drawn: Promise<unknown>; held: boolean };
/** 화면에 띄운 구간들과 그것이 선 곳(deck, 건 테마). 구간 번호마다 하나다 */
type Screen = { readonly message: DeckMessage; readonly theme: ThemeName | NoTheme; readonly segments: Map<number, Segment> };
/**
 * 구간을 올릴 거리: 불러온 장면, 장면이 deck 메시지에 없음, 불러오지 못함, 그만둠. 불러온 장면의 스타일은 그 일을 그만두면 바로 뗀다.
 * 올리거나 버릴 때 claim 으로 그 떼기를 거둔다
 */
type Fresh = { readonly prepared: Prepared; claim(): void } | { readonly missing: string } | { readonly error: unknown } | null;

const sameTheme = (a: ThemeName | NoTheme, b: ThemeName | NoTheme): boolean =>
	a instanceof ThemeName ? b instanceof ThemeName && a.is(b) : !(b instanceof ThemeName);
const sameInput = (a: StageInput, b: StageInput): boolean => JSON.stringify(sceneInputJson(a)) === JSON.stringify(sceneInputJson(b));

/**
 * 장면을 그리지 못한 구간에 장면 대신 놓는 상자. 제목 줄과, 있으면 그 아래 작은 글의 까닭 줄을 적는다. 상자의 종류는 attribute
 * (data-*)에 장면 id 로 단다. update 할 것이 없고, destroy 하면 상자를 뗀다
 */
const sceneBox = (target: HTMLElement, attribute: string, id: string, heading: string, detail: string | null): MountedSceneModule => {
	const doc = target.ownerDocument;
	const box = doc.createElement('div');
	const line = (text: string, font: string): void => {
		const p = doc.createElement('p');
		p.style.margin = '0';
		p.style.font = font;
		p.textContent = text;
		box.append(p);
	};
	box.setAttribute(attribute, id);
	box.style.position = 'absolute';
	box.style.inset = '48px';
	box.style.display = 'flex';
	box.style.flexDirection = 'column';
	box.style.alignItems = 'center';
	box.style.justifyContent = 'center';
	box.style.gap = '12px';
	box.style.padding = '48px';
	box.style.boxSizing = 'border-box';
	box.style.border = '2px dashed #9ca3af';
	box.style.color = '#4b5563';
	box.style.background = '#f9fafb';
	box.style.textAlign = 'center';
	line(heading, '600 32px/1.4 system-ui, sans-serif');
	if (detail !== null) line(detail, '400 22px/1.5 system-ui, sans-serif');
	target.append(box);
	return { update: () => {}, destroy: () => box.remove() };
};

/** 장면이 deck 메시지에 없는 구간의 상자. 장면 id 를 적는다 */
const missingBox = (target: HTMLElement, id: string): MountedSceneModule =>
	sceneBox(target, 'data-missing-scene', id, `장면 ${id} 가 없습니다`, null);

/** 장면 판으로 props 를 옮기지 못한 구간의 상자. 장면 id 와 옮기지 못한 까닭을 적는다 */
const unmigratedBox = (target: HTMLElement, id: string, reason: string): MountedSceneModule =>
	sceneBox(target, 'data-unmigrated-scene', id, `장면 ${id} 를 그리지 못했습니다`, reason);

export function createDeckPlayer(o: DeckPlayerOptions): DeckPlayer {
	const doc = o.root.ownerDocument;
	let deck: CurrentDeck | null = null;
	let screen: Screen | null = null;
	const themes = createThemeStyles({
		doc,
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		after: (ms, done) => o.effects.after(ms, done),
		fontTimeout: o.fontTimeout
	});
	const place = { doc, importChunk: (url: string) => o.importChunk(url), styleLoaded: (link: HTMLLinkElement) => o.styleLoaded(link) };

	/** 구간 하나를 거둔다. 그 구간이 아직 화면에 있을 때만이다 */
	const removeSegment = (index: number, segment: Segment): void => {
		if (screen === null || screen.segments.get(index) !== segment) return;
		screen.segments.delete(index);
		removePlaced(segment.placed);
	};

	const clear = (): void => {
		if (screen === null) return;
		const last = screen;
		screen = null;
		for (const segment of last.segments.values()) removePlaced(segment.placed);
	};

	/** 정지 자리의 기준 화면을 그리는 프레임: 그 자리에 닿았고(t = 1), 그 자리의 기준 시각이며, 전환이 없다 */
	const referenceFrame = (current: CurrentDeck, job: Job): Frame => {
		const stop = stopAt(current.plan, current.at);
		if (stop === null) throw new RangeError(`지금 덱 밖의 정지 자리다: ${current.at.value}`);
		const json: FrameJson = { move: job.move, stop: current.at.value, t: 1, time: stop.time.seconds, transition: null };
		const frame = readFrame(json);
		if (frame instanceof InvalidValue) throw new RangeError(`그릴 프레임의 값이 맞지 않다: ${JSON.stringify(json)}`);
		return frame;
	};

	/** 구간을 올릴 거리를 마련한다. 던지는 것은 받아 Fresh 로 돌려준다 */
	const load = async (message: DeckMessage, draw: SegmentDraw, signal: AbortSignal): Promise<Fresh> => {
		const scene = message.scenes.find(draw.segment.scene);
		if (scene === null) return { missing: draw.segment.scene.text };
		try {
			const prepared = await prepareScene(place, scene, signal);
			if (prepared === null) return null;
			// 다른 구간을 기다리는 사이 그 일을 그만두면 이 스타일은 바로 뗀다
			const drop = (): void => detachLinks(prepared.links);
			signal.addEventListener('abort', drop, { once: true });
			return { prepared, claim: () => signal.removeEventListener('abort', drop) };
		} catch (error) {
			return { error };
		}
	};

	/** 올리지 않을 거리의 스타일을 뗀다 */
	const dropFresh = (fresh: Fresh): void => {
		if (fresh === null || !('prepared' in fresh)) return;
		fresh.claim();
		detachLinks(fresh.prepared.links);
	};

	/** 장면 모듈의 판으로 구간의 props 를 옮긴다. 편 덱(timeline)의 그 구간을 받은 그대로 넘긴다. 옮기지 못하면 그 까닭을 돌려준다 */
	const migrated = (module: Prepared['module'], draw: SegmentDraw, timeline: TimelineJson): SceneProps | { error: string } => {
		const planned = timeline.segments[draw.segment.index.value];
		if (planned === undefined) return { error: `편 덱에 구간 ${draw.segment.index.value} 이 없다` };
		const result = migrateSegment(module, planned);
		if ('error' in result) return result;
		const props = SceneProps.parse(result.props);
		return props instanceof InvalidValue ? { error: '옮긴 props 가 객체가 아니다' } : props;
	};

	/**
	 * 이 구간을 이 프레임에 올린다. 장면을 올리기 전에 그 구간의 props 를 장면 판으로 옮기고, 옮긴 props 로 mount 한다. 옮기지 못하면
	 * 장면을 올리지 않고(스타일도 뗀다) 까닭을 적은 상자를 놓는다. mount 가 던지면 무대 틀과 스타일을 거두고 던진다
	 */
	const mount = (draw: SegmentDraw, fresh: Prepared | string, theme: ThemeName | NoTheme, timeline: TimelineJson): Segment => {
		const props = typeof fresh === 'string' ? draw.input.props : migrated(fresh.module, draw, timeline);
		const frame = createStageFrame(o.root, o.view, draw.input.canvas, theme);
		frame.setVisibility(draw.visibility);
		const boxed = (mounted: MountedSceneModule): Segment => ({
			placed: { mounted, frame, links: [] },
			input: draw.input,
			props: draw.input.props,
			drawn: Promise.resolve(),
			held: false
		});
		if (typeof fresh === 'string') return boxed(missingBox(frame.target, fresh));
		if (!(props instanceof SceneProps)) {
			detachLinks(fresh.links);
			return boxed(unmigratedBox(frame.target, draw.segment.scene.text, props.error));
		}
		try {
			const mounted = mountSceneModule(frame.target, fresh.module, sceneInputJson(draw.input.withProps(props)), o.resolver, (m) =>
				sameSceneOrThrow(m, draw.segment.scene)
			);
			return { placed: { mounted, frame, links: fresh.links }, input: draw.input, props, drawn: Promise.resolve(mounted.ready), held: false };
		} catch (error) {
			discardFrame(frame, fresh.links);
			throw error;
		}
	};

	/** 구간이 마지막으로 그린 일의 약속을 기다리고, 그 일이 살아 있으면 움직임을 그 구간의 시각에 맞춘다 */
	const settleSegment = (segment: Segment, signal: AbortSignal): Promise<void> => {
		const { drawn, input } = segment;
		return drawn.then(() => {
			if (signal.aborted) return;
			holdMotions(o.motions(segment.placed.frame.target), input.time);
			if (segment.drawn === drawn) segment.held = true;
		});
	};

	/**
	 * 남겨 둔 구간을 이 프레임에 맞춘다. 보일지를 맞추고, 지금 구간이거나 입력이 바뀌었으면 update 한다. 기다릴 약속(장면의 준비 약속과
	 * 이번 update 의 약속, 그 뒤의 움직임 맞추기)을 돌려준다. 입력이 같고 이미 움직임을 맞춘 구간이면 null 이다. update 가 던지면 던진다
	 */
	const redrawSegment = (segment: Segment, draw: SegmentDraw, signal: AbortSignal, force: boolean): Promise<void> | null => {
		segment.placed.frame.setVisibility(draw.visibility);
		if (force || !sameInput(segment.input, draw.input)) {
			// 처음 그리기를 기다리던 일은 다음 key 가 그만두게 했을 수 있다. 그 약속과 이번 update 의 약속을 함께 기다린다
			// 견주는 것은 편 덱의 입력이고, 장면에 넘기는 것은 올릴 때 옮긴 props 다
			const drawn = Promise.all([
				segment.placed.mounted.ready,
				segment.placed.mounted.update(sceneInputJson(draw.input.withProps(segment.props)))
			]);
			segment.input = draw.input;
			segment.drawn = drawn;
			segment.held = false;
		}
		return segment.held ? null : settleSegment(segment, signal);
	};

	/** 앞뒤 구간의 실패. 까닭에 그 구간과 장면, 원래 까닭을 싣는다 */
	const neighborError = (draw: SegmentDraw, error: unknown): Error =>
		new Error(`앞뒤 구간 ${draw.segment.index.value}(장면 ${draw.segment.scene.text})이 준비되지 못했다: ${errorMessage(error)}`);

	/**
	 * 새로 드는 앞뒤 구간을 불러오는 대로 숨겨 올리고 그 준비를 기다린다. 이 약속 전체를 그 이동의 settle 이 기다린다. 불러오지 못하거나,
	 * 올리다 던지거나, 준비 약속이 거절되면 그 구간을 거두고 그 구간의 까닭으로 거절한다. 그만둔 일이면 올리지 않고 스타일도 남기지 않는다
	 */
	const loadNeighbor = async (
		target: Screen,
		draw: SegmentDraw,
		loading: Promise<Fresh>,
		theme: ThemeName | NoTheme,
		timeline: TimelineJson,
		signal: AbortSignal
	): Promise<void> => {
		const index = draw.segment.index.value;
		const fresh = await loading;
		if (fresh === null || signal.aborted || screen !== target || target.segments.has(index)) {
			dropFresh(fresh);
			return;
		}
		if ('error' in fresh) throw neighborError(draw, fresh.error);
		if ('prepared' in fresh) fresh.claim();
		let segment: Segment;
		try {
			segment = mount(draw, 'prepared' in fresh ? fresh.prepared : fresh.missing, theme, timeline);
		} catch (error) {
			throw neighborError(draw, error);
		}
		target.segments.set(index, segment);
		try {
			await settleSegment(segment, signal);
		} catch (error) {
			if (!signal.aborted) removeSegment(index, segment);
			throw neighborError(draw, error);
		}
	};

	/** 남겨 둔 앞뒤 구간을 이 프레임에 맞추고 그 준비를 기다린다. 실패하면 그 구간을 거두고 그 구간의 까닭으로 거절한다 */
	const redrawNeighbor = async (segment: Segment, draw: SegmentDraw, signal: AbortSignal): Promise<void> => {
		try {
			await redrawSegment(segment, draw, signal, false);
		} catch (error) {
			if (!signal.aborted) removeSegment(draw.segment.index.value, segment);
			throw neighborError(draw, error);
		}
	};

	/**
	 * 지금 덱의 정지 자리를 그 자리의 기준 화면으로 그린다. 프레임을 만들고, 진행도 포트로 진행도를 얻고, 띄울 구간을 정하고, 테마를
	 * 걸고(알림은 바로 보낸다), 지금 구간을 불러오는 대로 화면을 바꿔 보인다. 새로 드는 앞뒤 구간은 그 뒤에 불러오는 대로 숨겨 올린다.
	 * 그 이동의 준비됨(settle)은 이 프레임의 모든 구간(앞뒤 구간의 불러오기와 올리기 포함)을 기다린다. 어느 구간이든 실패하면 준비됨은
	 * 실패이고 stop-failed 로 답한다. 화면은 그 자리만 고친다: 실패한 앞뒤 구간은 거두고 지금 구간은 그린 대로 두며, 지금 구간 제 실패면
	 * 지금 구간을 거둔다. 지금 구간을 불러오지 못하면 화면을 바꾸지 않는다. 그만둔 일은 화면을 바꾸지 않고 답하지 않는다.
	 * 던지는 것은 drawStop 이 받는다.
	 */
	const drawFrame = async (current: CurrentDeck, job: Job): Promise<void> => {
		const { message, plan, at } = current;
		const { signal } = job;
		const done = stopJson(message.seq, at);
		const failed = (text: string): PlayerReplyJson => stopFailedJson(message.seq, at, text);
		const frame = referenceFrame(current, job);
		const raw = o.moveProgress(current.timeline, frame.stop.value, frame.t.value);
		const progress = readMoveProgress(raw);
		if (progress instanceof InvalidValue) throw new RangeError(`진행도 포트가 0–1 밖의 진행도를 돌려주었다: ${raw}`);
		const draws = frameSegments(plan, frame, progress);
		const currentIndex = stopAt(plan, frame.stop)?.segment.value ?? -1;
		const currentDraw = draws.find((draw) => draw.segment.index.value === currentIndex);
		if (currentDraw === undefined) throw new RangeError(`정지 자리 ${at.value} 의 구간이 구간 셋에 없다`);
		const outcome = await themes.apply(current.theme, message.themes, signal);
		if (signal.aborted) return;
		for (const notice of outcome.notices) o.reply(noticeJson(message.seq, notice));
		const theme = outcome.theme;
		const kept = screen !== null && screen.message === message && sameTheme(screen.theme, theme) ? screen : null;
		// 새로 드는 구간을 함께 불러오기 시작한다. 화면은 지금 구간만 기다려 바꾼다
		const loads = new Map<number, Promise<Fresh>>();
		for (const draw of draws) {
			const index = draw.segment.index.value;
			if (kept?.segments.has(index) !== true) loads.set(index, load(message, draw, signal));
		}
		const dropLoads = (): void => {
			for (const [index, loading] of loads) if (index !== currentIndex) void loading.then(dropFresh);
		};
		const currentLoad = loads.get(currentIndex);
		const currentFresh = currentLoad === undefined ? null : await currentLoad;
		if (signal.aborted) {
			dropFresh(currentFresh);
			return;
		}
		// 지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다(그리던 화면이 남는다)
		if (currentFresh !== null && 'error' in currentFresh) {
			dropLoads();
			o.reply(failed(errorMessage(currentFresh.error)));
			return;
		}
		// 여기부터 기다림 없이 화면을 바꾼다. 다른 deck 이나 다른 테마면 앞 화면(load 의 장면도)을 거두고 새로 올린다
		let target: Screen;
		if (kept === null) {
			o.release();
			clear();
			target = { message, theme, segments: new Map() };
			screen = target;
		} else {
			target = kept;
			const wanted = new Set(draws.map((draw) => draw.segment.index.value));
			for (const [index, segment] of [...target.segments]) if (!wanted.has(index)) removeSegment(index, segment);
			// 남겨 둔 구간의 보일지를 먼저 이 프레임에 맞춘다. 지금 구간의 update 가 바로 던져 아래에서 돌아가도, 약속의 거절로 실패한
			// 때처럼 앞 프레임에서 보이던 구간이 보인 채 남지 않는다
			for (const draw of draws) target.segments.get(draw.segment.index.value)?.placed.frame.setVisibility(draw.visibility);
		}
		let shown: Segment;
		let currentReady: Promise<void> | null;
		try {
			const old = target.segments.get(currentIndex);
			if (old !== undefined) {
				shown = old;
			} else {
				if (currentFresh === null) throw new RangeError(`정지 자리 ${at.value} 의 구간을 불러오지 못했다`);
				if ('prepared' in currentFresh) currentFresh.claim();
				shown = mount(currentDraw, 'prepared' in currentFresh ? currentFresh.prepared : currentFresh.missing, theme, current.timeline);
				target.segments.set(currentIndex, shown);
			}
			currentReady = old === undefined ? settleSegment(shown, signal) : redrawSegment(old, currentDraw, signal, true);
		} catch (error) {
			// mount 나 update 가 바로 던졌다. 올려 둔 구간이면 거둔다
			const old = target.segments.get(currentIndex);
			if (old !== undefined) removeSegment(currentIndex, old);
			dropLoads();
			o.reply(failed(errorMessage(error)));
			return;
		}
		// 지금 구간 제 실패만 지금 구간을 거둔다
		let currentFailed = false;
		const pendings: Promise<unknown>[] = [];
		if (currentReady !== null) {
			pendings.push(
				currentReady.catch((error: unknown) => {
					currentFailed = true;
					throw error;
				})
			);
		}
		for (const draw of draws) {
			const index = draw.segment.index.value;
			if (index === currentIndex) continue;
			const old = target.segments.get(index);
			const loading = loads.get(index);
			if (old !== undefined) pendings.push(redrawNeighbor(old, draw, signal));
			else if (loading !== undefined) pendings.push(loadNeighbor(target, draw, loading, theme, current.timeline, signal));
		}
		const placed = shown;
		const result = await o.readiness.settle(job.move, pendings);
		if (signal.aborted) return;
		answerSettle(result, o.reply, done, failed, () => {
			if (currentFailed) removeSegment(currentIndex, placed);
		});
	};

	/** 정지 자리를 그린다. 그리다 던지면(프레임, 진행도, 테마 걸기) 그 까닭으로 stop-failed 를 답한다. 그만둔 일이면 답하지 않는다 */
	const drawStop = async (current: CurrentDeck, job: Job): Promise<void> => {
		try {
			await drawFrame(current, job);
		} catch (error) {
			if (!job.signal.aborted) o.reply(stopFailedJson(current.message.seq, current.at, errorMessage(error)));
		}
	};

	/**
	 * 덱을 편다. deck 메시지의 덱과 장면 메타 목록을 JSON 으로 읽어 받은 그대로 넘긴다. 읽지 못하거나, 펴는 함수가 거절하거나 던지면
	 * (장면 메타 목록의 꼴이 틀리다) 그 까닭으로 거절한다
	 */
	const expand = (message: DeckMessage): { plan: DeckPlan; timeline: TimelineJson } | PlanRejected => {
		const input = readExpanderInput(message.source.deck, message.source.sceneMetas);
		if (input instanceof PlanRejected) return input;
		try {
			const result = o.expandDeck(input.deck, input.scenes);
			const plan = readPlan(result);
			if (plan instanceof PlanRejected) return plan;
			// 거절이 아니면 readPlan 이 읽은 편 덱이다. 진행도 포트에는 받은 JSON 을 그대로 넘긴다
			if ('errors' in result) return new PlanRejected(Detail.of('덱을 펴지 못했다'));
			return { plan, timeline: result };
		} catch (error) {
			return new PlanRejected(Detail.of(`덱을 펴지 못했다: ${errorMessage(error)}`));
		}
	};

	const open = (message: DeckMessage): void => {
		const job = o.begin();
		deck = null;
		const expanded = expand(message);
		if (expanded instanceof PlanRejected) {
			o.reply(deckRejectedJson(message.seq, expanded.detail.text));
			return;
		}
		const { plan, timeline } = expanded;
		if (stopAt(plan, message.at) === null) {
			const range = plan.stops.length === 0 ? '없다' : `0–${plan.stops.length - 1}`;
			o.reply(deckRejectedJson(message.seq, `at ${message.at.value} 은 이 덱의 정지 자리(${range}) 밖이다`));
			return;
		}
		deck = { message, plan, timeline, at: message.at, theme: plan.theme };
		void drawStop(deck, job);
	};

	/**
	 * 지금 덱에서 그릴 자리나 테마를 바꾸고 다시 그린다. key·theme 에는 번호가 없어 덱의 seq 로 답한다.
	 * 커서와 테마는 메시지마다 바로 바꾸고, 앞 메시지가 아직 그리는 중이면 그 일을 그만두게 한다(그 자리는 답하지 않는다).
	 * 덱이 없으면(아직 안 왔거나, load·거절이 덱을 없앴다) 버린다.
	 */
	const redraw = (change: (current: CurrentDeck) => CurrentDeck): void => {
		if (deck === null) return;
		const job = o.begin();
		deck = change(deck);
		void drawStop(deck, job);
	};

	return {
		open,
		move: (move) => redraw((current) => ({ ...current, at: moveStop(move, current.plan, current.at) })),
		theme: (change) => redraw((current) => ({ ...current, theme: change.theme })),
		forget: () => {
			deck = null;
		},
		clear,
		fit: () => {
			for (const segment of screen?.segments.values() ?? []) segment.placed.frame.fit();
		}
	};
}
