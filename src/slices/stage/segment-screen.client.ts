import { drawProps } from './draw-props.wire.ts';
import { holdMotions, noteMotions, resumeMotions, type Motion, type Motions } from './animations.client.ts';
import type { ThemeName } from './deck.values.ts';
import { InvalidValue, SceneProps, type Phase } from './scene-input.values.ts';
import type { DeckMessage, DeckPlan, NoTheme } from './deck.model.ts';
import type { StageInput } from './load.model.ts';
import type { RecordTime } from './frame-timing.client.ts';
import { errorMessage, sceneInputJson } from './message.wire.ts';
import { sceneMedia, type MediaResolver } from './media.client.ts';
import { migrateSegment } from './migrate.client.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type StageFrame, type ViewSource } from './mount.client.ts';
import { SegmentOverlay } from './overlay.model.ts';
import { detachLinks, discardFrame, prepareScene, removePlaced, sameSceneOrThrow, type Placed, type Prepared } from './place.client.ts';
import { segmentMedia } from './deck-plan.wire.ts';
import type { SceneMetaListJson, TimelineJson } from './ports.ts';
import { createPreloads } from './preload.client.ts';
import { missingBox, unmigratedBox } from './scene-box.client.ts';
import { Hidden, type SegmentDraw } from './segment.model.ts';

// 덱 길이 화면에 띄운 구간들. 구간마다 무대 틀(.ph-stage > .ph-theme)이 하나다. 구간을 불러오고(장면 청크와 장면 스타일) 올리고
// 거두며, 구간의 CSS 움직임을 그 구간의 시각에 멈추거나 흐르게 한다. 어느 구간을 언제 올리고 무엇을 기다릴지는 이동 그리기
// (move-drawing.client.ts)가 정하고, 이 파일은 그 일의 손이다.
// 구간을 올릴 때 그 구간의 props 를 장면 판으로 한 번 옮기고(migrate.client.ts), 옮기지 못한 구간은 까닭을 적은 상자로 그린다. 장면이
// deck 메시지에 없는 구간은 장면 id 를 적은 상자로 그린다(scene-box.client.ts).
// 장면이 돌려준 약속 가운데 mount 의 ready 에는 올릴 때 한 번만 처리를 건다. 그 결과는 구간에 적어 두고, 그 구간을 맡은 이동이 둔
// 듣는 쪽으로 알린다(Segment, Watcher). 같은 ready 에 프레임마다 처리를 더 걸지 않는다.

/** 그리기 하나(mount 의 첫 그리기, update 하나)의 결과: 기다리는 중, 끝남, 거절됨 */
export type DrawState = 'pending' | 'done' | { readonly error: unknown };
/**
 * 구간을 맡은 이동이 그 구간에 둔 듣는 쪽. 그 구간의 첫 그리기나 update 가 끝나면 changed 를, 거절되면 failed 를 부른다. failed 는 그
 * 이동의 실패로 다루고 그 까닭을 돌려준다. 구간마다 하나이고, 더 새 이동이 그 구간을 맡으면 그 이동의 것으로 바뀐다. owner 는 듣는
 * 쪽을 둔 이동의 일이고, 같은 일인지만 견준다
 */
export type Watcher = { readonly owner: object; changed(): void; prepared(): void; failed(error: unknown): Error };
/**
 * 띄운 구간 하나. input 은 마지막으로 그린 편 덱의 입력이고(다시 그릴지 가를 때 견준다), props 는 장면 판으로 옮긴 props 다(올릴 때
 * 한 번 옮기고, 장면에 넘기는 입력은 늘 이 props 를 쓴다).
 * - first: 올릴 때의 첫 그리기(mount 의 ready)의 결과. 그 약속에는 올릴 때 한 번만 처리를 건다.
 * - preload: 선언한 매체의 준비 결과. 시계를 맞출 때는 기다리지 않고 이동의 준비됨에는 포함한다.
 * - serial·latest: 가장 새 update 의 번호와 그 결과. update 한 적이 없으면 끝난 것으로 둔다. 프레임 하나가 그려졌다는 것은 첫
 *   그리기가 끝났고 그 프레임의 update 도 끝났다는 것이다.
 * - drawing: 지금 입력(input)을 그린 update 가운데 아직 끝나지 않은 것의 수(pending). 같은 입력으로 다시 update 하면 같은 객체에
 *   더하고(장면은 입력이 같으면 새 약속을 내지 않을 수 있어, 앞 update 가 화면을 마저 그리고 있을 수 있다), 입력을 바꿔 update 하면
 *   새 객체로 바꾼다. update 는 시작할 때의 객체에서 끝날 때(거절도) 하나를 빼므로, 앞 입력의 update 가 늦게 끝나도 지금 입력의 수는
 *   줄지 않는다. 올릴 때의 첫 그리기는 first 가 따로 본다.
 * - drawn: 지금 phase 로 그리기를 마친 가장 새 입력과 그 update 의 번호. 아직 하나도 끝나지 않았으면 input 이 null 이다. phase 가 바뀌면 새
 *   객체로 바꾼다. 앞 phase 의 그리기가 늦게 끝나도 지금 phase 를 그린 것으로 세지 않는다. 첫 그리기와 매체 준비는 first·preload 가 따로 본다.
 * - spoiled: 이 무대를 더 그리지 못한다(되돌리려고 다시 그린 것마저 실패했다). 다른 그림이 나올 때까지 남은 그림만 쓰고, 다시 이 구간이
 *   필요하면 새로 올린다.
 * - watcher: 이 구간을 맡은 이동이 둔 듣는 쪽. 그리기를 시작한 이동이 그만둬져도, 그 뒤에 맡은 이동이 그 결과를 받는다.
 * - held: 가장 새 그리기 뒤에 살아 있는 일이 움직임을 기준 시각에 멈췄는지다. 멈추지 못한 채 남은 구간(그 일이 그만둬졌다)은 다음
 *   이동이 그 그리기를 이어 기다려 멈춘다. heldAt 은 엔진이 움직임을 멈춰 둔 시각(초)이고, 흐르고 있으면 null 이다.
 * - aligned: 움직임이 마지막으로 맞춘 시각에서 이어 흐르고 있는지다. 올린 그대로면 거짓이다(CSS 움직임이 올린 때부터 흐른다). 멈추려는
 *   일(건너뛰기, 앞뒤 구간)이 그 구간을 맡으면 거짓으로 두고 멈춘 뒤 참으로 둔다. 그 일이 그만둬져 멈추지 못했으면 거짓으로 남는다.
 *   앞으로 가는 이동이 흐르게 하는 동안에는 바꾸지 않는다(잇단 앞으로 가는 이동에서 다시 맞추지 않는다)
 * - seen: 이 구간이 본 @keyframes 애니메이션. 올릴 때와 update 할 때마다 그때의 움직임 목록을 더한다. 끝나서 목록에서 빠진 유한
 *   애니메이션도 기준 화면에서 맞추려는 것이다(animations.client.ts). 구간을 내리면 버린다
 * - copy: 같은 장면을 지금 입력(input)으로 하나 더 올릴 숨은 틀을 만든다. 캔버스에 그린 물체를 찾을 때만 쓰고(object-picker.client.ts),
 *   부른 쪽이 거둔다. 상자로 그린 구간에는 없다
 */
export type Segment = {
	readonly placed: Placed;
	readonly copy: (() => {
		readonly frame: StageFrame;
		mount(signal: AbortSignal): MountedSceneModule;
		/** 처음 입력으로 올린 것을 지금 입력으로 고쳐 그린다. 첫 그리기가 끝난 뒤에 부른다 */
		update(mounted: MountedSceneModule, signal: AbortSignal): Promise<void>;
	}) | null;
	/** 처음 그린 입력과, 그 뒤로 진행도가 거기서 가장 멀리 간 입력 */
	readonly path: { readonly first: StageInput; far: StageInput };
	readonly media: AbortController;
	input: StageInput;
	readonly props: SceneProps;
	readonly marks?: TimelineJson['segments'][number]['marks'];
	first: DrawState;
	preload: DrawState;
	serial: number;
	latest: DrawState;
	drawing: { pending: number };
	drawn: { readonly phase: Phase; input: StageInput | null; serial: number };
	spoiled: boolean;
	watcher: Watcher | null;
	held: boolean;
	heldAt: number | null;
	aligned: boolean;
	readonly seen: Set<Motion>;
};
/**
 * 화면에 띄운 구간들과 그것이 선 곳(deck, 건 테마, 고른 테마). 구간 번호마다 하나다. 같은 구간을 새로 올리는 동안 남긴 옛 무대만 음수
 * 번호로 함께 든다(move-drawing.client.ts)
 */
export type Screen = { readonly message: DeckMessage; readonly theme: ThemeName | NoTheme; chosen: ThemeName; readonly segments: Map<number, Segment> };
/**
 * 구간을 올릴 거리: 불러온 장면, 장면이 deck 메시지에 없음, 불러오지 못함, 그만둠. 불러온 장면의 스타일은 그 일을 그만두면 바로 뗀다.
 * 올리거나 버릴 때 claim 으로 그 떼기를 거둔다
 */
export type Fresh = { readonly prepared: Prepared; claim(): void } | { readonly missing: string } | { readonly error: unknown } | null;

export type SegmentScreenOptions = {
	root: HTMLElement;
	view: ViewSource;
	resolver: MediaResolver;
	importChunk(url: string): Promise<unknown>;
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	motions(root: HTMLElement): Motions;
	/** 장면이 스스로 화면을 바꿔 걸지 못한 덧씌운 값이 달라졌다 */
	valuesChanged(): void;
};

export type SegmentScreen = {
	/** 지금 화면. 띄운 것이 없으면 null 이다 */
	current(): Screen | null;
	/** 앞 화면의 구간을 모두 거두고, 그 deck 과 테마로 선 빈 화면을 세운다 */
	replace(message: DeckMessage, theme: ThemeName | NoTheme, chosen: ThemeName): Screen;
	/** 그 구간이 지금 화면의 그 번호에 있는지 */
	shows(index: number, segment: Segment): boolean;
	/** 구간 하나를 거둔다. 그 구간이 아직 화면에 있을 때만이다 */
	remove(index: number, segment: Segment): void;
	/** 올린 구간을 모두 거둔다 */
	clear(): void;
	/** 창 크기가 바뀌어 구간마다의 무대 틀을 다시 맞춘다 */
	fit(): void;
	/** 구간을 올릴 거리를 마련한다. 던지는 것은 받아 Fresh 로 돌려준다 */
	load(message: DeckMessage, draw: SegmentDraw, signal: AbortSignal): Promise<Fresh>;
	/** 올리지 않을 거리의 스타일을 뗀다 */
	drop(fresh: Fresh): void;
	/**
	 * 이 구간을 이 프레임에 올린다. 장면을 올리기 전에 그 구간의 props 를 장면 판으로 옮기고, 옮긴 props 로 mount 한다. 옮기지 못하면
	 * 장면을 올리지 않고(스타일도 뗀다) 까닭을 적은 상자를 놓는다. mount 가 던지면 무대 틀과 스타일을 거두고 던진다. 덧씌운 값은 장면을
	 * 처음 그린 그 차례에 걸고, 첫 그리기는 그 값이 부른 글꼴까지 읽어야 끝난다. 장면 대신 놓은 상자에는 요소의 값을 걸지 않는다
	 */
	mount(draw: SegmentDraw, fresh: Prepared | string, theme: ThemeName | NoTheme, plan: DeckPlan, timeline: TimelineJson, metas: SceneMetaListJson, record?: RecordTime): Segment;
	/** 같은 청크의 다른 구간과 구분해 장면을 갱신하고, 바뀐 화면에 덧씌운 값을 다시 건다 */
	update(segment: Segment, input: StageInput): void | Promise<void>;
	/** 구간이 지금 건 @keyframes 애니메이션을 그 구간의 기억에 더한다. 구간을 올리거나 update 할 때마다 부른다 */
	note(segment: Segment): void;
	/** 구간의 움직임을 그 구간의 가장 새 입력의 시각에 멈춘다(기준 화면) */
	hold(segment: Segment): void;
	/**
	 * 구간의 움직임을 흐르게 한다. 맞춘 시각에서 이어 흐르는 중이면 건드리지 않는다. 맞춘 시각에서 흐르고 있지 않거나(새로 올렸다,
	 * 멈추려던 일이 그만둬졌다) 엔진이 멈춰 둔 시각이 가장 새 입력의 시각과 다르면(그리기의 약속이 늦게 끝나는 사이 프레임이 더
	 * 그려졌다) 먼저 가장 새 입력의 시각에 맞춘다. 멈춰 둔 시각이 그 시각과 같으면 다시 맞추지 않아, 그 이동의 update 가 시작한
	 * 전환을 끝 상태로 넘기지 않는다
	 */
	flow(segment: Segment): void;
};

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(errorMessage(error)));

/** 구간의 첫 그리기와 매체 준비를 함께 기다리고, 내린 구간은 계측에서 제외한다. */
export function createSegmentScreen(o: SegmentScreenOptions): SegmentScreen {
	const doc = o.root.ownerDocument;
	let screen: Screen | null = null;
	const preload = createPreloads(doc, o.resolver);
	const media = sceneMedia(preload.resolve);
	const dispose = (segment: Segment): void => {
		segment.watcher = null;
		segment.seen.clear();
		media.using(segment.media.signal, () => removePlaced(segment.placed));
		segment.media.abort();
	};
	/** 엔진이 멈춘 @keyframes 애니메이션. 앞으로 가는 이동은 이것만 다시 흐르게 한다(animations.client.ts) */
	const enginePaused = new WeakSet<Motion>();
	const place = { doc, importChunk: (url: string) => o.importChunk(url), styleLoaded: (link: HTMLLinkElement) => o.styleLoaded(link) };

	const remove = (index: number, segment: Segment): void => {
		if (screen === null || screen.segments.get(index) !== segment) return;
		screen.segments.delete(index);
		dispose(segment);
	};

	const clear = (): void => {
		if (screen === null) return;
		const last = screen;
		screen = null;
		for (const segment of last.segments.values()) dispose(segment);
	};

	const note = (segment: Segment): void => noteMotions(o.motions(segment.placed.frame.target), segment.seen);

	const load = async (message: DeckMessage, draw: SegmentDraw, signal: AbortSignal): Promise<Fresh> => {
		const scene = message.scenes.find(draw.segment.scene);
		if (scene === null) return { missing: draw.segment.scene.text };
		try {
			const prepared = await prepareScene(place, scene, signal);
			if (prepared === null) return null;
			// 불러오기가 끝난 차례와 이 차례 사이에 그 일을 그만뒀을 수 있다. 이미 그만둔 신호에 건 처리는 불리지 않으므로 여기서 뗀다
			if (signal.aborted) {
				detachLinks(prepared.links);
				return null;
			}
			// 다른 구간을 기다리는 사이 그 일을 그만두면 이 스타일은 바로 뗀다
			const drop = (): void => detachLinks(prepared.links);
			signal.addEventListener('abort', drop, { once: true });
			return { prepared, claim: () => signal.removeEventListener('abort', drop) };
		} catch (error) {
			return { error };
		}
	};

	const drop = (fresh: Fresh): void => {
		if (fresh === null || !('prepared' in fresh)) return;
		fresh.claim();
		detachLinks(fresh.prepared.links);
	};

	/** 구간의 판을 옮긴 뒤 이 구간의 도착과 멈춤점만으로 번호를 진행도로 푼다. 옮기지 못하면 그 까닭을 돌려준다 */
	const migrated = (module: Prepared['module'], draw: SegmentDraw, timeline: TimelineJson): SceneProps | { error: string } => {
		const planned = timeline.segments[draw.segment.index.value];
		if (planned === undefined) return { error: `편 덱에 구간 ${draw.segment.index.value} 이 없다` };
		const result = migrateSegment(module, planned);
		if ('error' in result) return result;
		const props = SceneProps.parse(result.props);
		if (props instanceof InvalidValue) return { error: '옮긴 props 가 객체가 아니다' };
		const mapped = drawProps(module.scene, props.entries, () =>
			timeline.stops.filter((stop) => stop.segment === draw.segment.index.value).map((stop) => stop.progress)
		);
		if ('error' in mapped) return mapped;
		if (mapped.props === props.entries) return props;
		const resolved = SceneProps.parse(mapped.props);
		return resolved instanceof InvalidValue ? { error: '그릴 props 가 객체가 아니다' } : resolved;
	};

	/** 장면 판을 옮겨 올린다. mount가 던지면 틀을 거둔다. */
	const mount = (draw: SegmentDraw, fresh: Prepared | string, theme: ThemeName | NoTheme, plan: DeckPlan, timeline: TimelineJson, metas: SceneMetaListJson, record?: RecordTime): Segment => {
		const marks = timeline.segments[draw.segment.index.value]?.marks;
		const props = typeof fresh === 'string' ? draw.input.props : migrated(fresh.module, draw, timeline);
		const adjust = typeof fresh !== 'string' && props instanceof SceneProps ? draw.segment.adjust : [];
		const look = {
			root: o.root, view: o.view, canvas: plan.canvas, scene: draw.input.canvas, theme,
			overlay: new SegmentOverlay(draw.segment.index, plan.typography, adjust, typeof fresh !== 'string' && props instanceof SceneProps ? props : null)
		};
		const frame = createStageFrame({ ...look, changed: () => o.valuesChanged() });
		frame.setVisibility(draw.visibility);
		const owner = new AbortController();
		const meta = metas.scenes.find((item) => item.id === draw.segment.scene.text);
		const refs = meta && typeof fresh !== 'string' && props instanceof SceneProps ? segmentMedia(meta.fields, props) : [];
		const placed = (mounted: MountedSceneModule, links: readonly HTMLLinkElement[], shown: SceneProps, copy: Segment['copy'] = null): Segment => {
			// 쪽 틀은 장면(또는 장면 대신 놓은 상자)을 올린 뒤에 그 위로 얹는다
			frame.setPageFrame(draw.pageFrame);
			const segment: Segment = {
				placed: { mounted, frame, links },
				copy,
				media: owner,
				path: { first: draw.input, far: draw.input },
				input: draw.input,
				props: shown, marks,
				first: 'pending',
				preload: 'done',
				serial: 0,
				latest: 'done',
				drawing: { pending: 0 },
				drawn: { phase: draw.input.phase, input: draw.input, serial: 0 },
				spoiled: false,
				watcher: null,
				held: false,
				heldAt: null,
				aligned: false,
				seen: new Set()
			};
			// 첫 그리기의 약속에는 여기서 한 번만 처리를 건다. 그 결과는 구간에 적고, 그때 이 구간을 맡은 이동에 알린다. 장면이 이미
			// 올라와 있으므로, 그 약속을 읽다 던지는 것도 거절로 받아 그 구간의 실패로 보낸다(구간을 거두는 길이 장면과 틀과 스타일을 거둔다)
			// 시계는 첫 그리기에 맞춘다. 비동기 준비 시간은 첫 그리기와 매체가 모두 준비됐을 때 한 번만 센다.
			let hasPreparation = false;
			const watch = (kind: 'first' | 'preload', start: () => Promise<void> | undefined): void => {
				segment[kind] = 'pending';
				let pending: Promise<void>;
				try {
					const result = start();
					if (result !== undefined) hasPreparation = true;
					pending = Promise.resolve(result);
				} catch (error) {
					pending = Promise.reject(asError(error));
				}
				void pending.then(
					() => {
						segment[kind] = 'done';
						if (hasPreparation && segment.first === 'done' && segment.preload === 'done' && !owner.signal.aborted) {
							record?.('readyMs');
						}
						if (kind === 'first') segment.watcher?.changed();
						else segment.watcher?.prepared();
					},
					(error: unknown) => {
						segment[kind] = { error };
						segment.watcher?.failed(error);
					}
				);
			};
			watch('first', () => {
				frame.sync();
				const { ready } = mounted;
				// 비율만 다른 구간도 장면이 준비를 마치며 칠한 바탕을 여백에 옮긴다
				const plain = adjust.length === 0 && plan.typography === null && draw.input.canvas.is(plan.canvas);
				return plain ? ready : Promise.resolve(ready).then(() => frame.settled());
			});
			if (refs.length > 0) {
				// 이웃과 함께 올라올 수 있는 구간의 선언만 본다. 그 구간을 불러오거나 매체를 받지 않는다.
				// 이웃의 판을 옮겨야 하면 실제 주소는 아직 모르므로 공유할 수 있게 둔다.
				const shared = (url: string): boolean => url.startsWith('/media/') && timeline.segments.some((other, index) => {
					const distance = Math.abs(index - draw.segment.index.value);
					if (distance === 0 || distance > 2) return false;
					const declaration = metas.scenes.find((item) => item.id === other.scene);
					if (!declaration) return false;
					if (other.sceneVersion !== declaration.version) return true;
					const input = SceneProps.parse(other.props);
					return input instanceof SceneProps && segmentMedia(declaration.fields, input).some((ref) => o.resolver(ref) === url);
				});
				watch('preload', () => preload(frame.target, refs, draw.input.mode, segment.media.signal, shared));
			}
			return segment;
		};
		if (typeof fresh === 'string') return placed(missingBox(frame.target, fresh), [], draw.input.props);
		if (!(props instanceof SceneProps)) {
			detachLinks(fresh.links);
			return placed(unmigratedBox(frame.target, draw.segment.scene.text, props.error, timeline.segments[draw.segment.index.value]?.id), [], draw.input.props);
		}
		const start = (target: HTMLElement, signal: AbortSignal, input: StageInput): MountedSceneModule => media.using(signal, () =>
			mountSceneModule(target, fresh.module, sceneInputJson(input.withProps(props), marks), media.resolve, (m) => sameSceneOrThrow(m, draw.segment.scene))
		);
		let mounted: MountedSceneModule;
		try {
			const first = () => start(frame.target, owner.signal, draw.input);
			mounted = refs.length > 0 ? preload.draw(frame.target, draw.input.phase, first, true) : first();
		} catch (error) {
			owner.abort();
			discardFrame(frame, fresh.links);
			throw error;
		}
		const segment = placed(mounted, fresh.links, props, () => {
			const hidden = createStageFrame(look);
			hidden.setVisibility(new Hidden());
			// 보이는 구간이 지나온 길을 밟는다. 덧씌운 값은 그린 다음에 걸리므로, 지금 입력으로 바로 올리면 장면이 다른 폭과 글자 크기를 읽는다.
			// 장면은 값이 달라질 때만 다시 그리므로, 처음 자리로 돌아온 구간은 가장 멀리 간 입력을 거쳐야 다시 그린다
			return {
				frame: hidden,
				mount: (signal) => {
					const again = start(hidden.target, signal, draw.input);
					hidden.sync();
					return again;
				},
				update: async (again, signal) => {
					for (const input of new Set([segment.path.far, segment.input])) {
						if (signal.aborted || input === draw.input) continue;
						const drawn = media.using(signal, () => again.update(sceneInputJson(input.withProps(props), marks)));
						hidden.sync();
						await drawn;
					}
				}
			};
		});
		return segment;
	};

	const hold = (segment: Segment): void => {
		const time = segment.input.time;
		holdMotions(o.motions(segment.placed.frame.target), time, enginePaused, segment.seen);
		segment.aligned = true;
		segment.held = true;
		segment.heldAt = time.seconds;
	};

	const flow = (segment: Segment): void => {
		const motions = o.motions(segment.placed.frame.target);
		const time = segment.input.time;
		if (!segment.aligned || (segment.heldAt !== null && segment.heldAt !== time.seconds)) {
			holdMotions(motions, time, enginePaused, segment.seen);
			segment.aligned = true;
		}
		// 흐르는 구간은 다음 이동이 다시 멈출 때까지 멈춰 둔 것(held)이 아니다. 맞춘 시각에서 이어 흐르므로 aligned 는 그대로 둔다
		resumeMotions(motions, enginePaused, segment.seen);
		segment.held = false;
		segment.heldAt = null;
	};

	return {
		current: () => screen,
		replace: (message, theme, chosen) => {
			clear();
			const next: Screen = { message, theme, chosen, segments: new Map() };
			screen = next;
			return next;
		},
		shows: (index, segment) => screen?.segments.get(index) === segment,
		remove,
		clear,
		fit: () => {
			for (const segment of screen?.segments.values() ?? []) segment.placed.frame.fit();
		},
		load,
		drop,
		mount,
		update: (segment, input) => {
			const { frame, mounted } = segment.placed;
			const drawn = preload.draw(frame.target, input.phase, () => media.using(segment.media.signal, () =>
				mounted.update(sceneInputJson(input.withProps(segment.props), segment.marks))
			));
			frame.sync();
			const { path } = segment;
			const away = (other: StageInput): number => Math.abs(other.progress.value - path.first.progress.value);
			if (away(input) > away(path.far)) path.far = input;
			return drawn;
		},
		note,
		hold,
		flow
	};
}
