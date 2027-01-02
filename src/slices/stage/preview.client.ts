// 편집기는 흐르는 재생 시계 대신 한 프레임을 지정한다. 덱 펴기와 구간 준비·전환·그리기는 발표와 공유한다.
import { DeckFileProblem, PlayerFault, type DeckMessage } from './deck.model.ts';
import { Detail, Fraction } from './deck.values.ts';
import { footerWarning } from './page-frame.client.ts';
import { readFrame } from './frame.wire.ts';
import { linkedElements } from './element-place.client.ts';
import { readScreen } from './overlay-find.client.ts';
import { createElementTool, type ElementTool } from './element-tool.client.ts';
import { elementReply, type ElementCommandJson, type ElementStateJson } from './element-tool.wire.ts';
import type { LayoutCommandJson } from './free-layout.wire.ts';
import { objectStage } from './object.client.ts';
import type { ObjectSpot } from './object-picker.client.ts';
import type { ObjectQueryJson } from './object.wire.ts';
import { previewStamp, sceneInputJson, type PreviewLayoutJson, type PreviewReplyJson, type ShownMissingJson, type TransitionJson } from './message.wire.ts';
import type { PreviewPlay, PreviewRequest } from './preview.model.ts';
import { BeatIndex } from './preview.values.ts';
import { stagePlacement, type ViewSource } from './mount.client.ts';
import type { Move, MoveDrawing, Showing } from './move-drawing.client.ts';
import { settleFailureText } from './place.client.ts';
import type { SettleResult } from './ready.model.ts';
import { InvalidValue, Progress } from './scene-input.values.ts';
import { ContinueEnter, MorphEnter, NoSource, Transition, type Frame } from './segment.model.ts';
import { continueSource, fitMismatch } from './transition.decide.ts';

type Selection = { frame: Frame; progress: Progress };
type Drawing = {
	request: PreviewRequest;
	selection: Selection;
	move: Move | null;
	report: TransitionJson | null;
	ready: boolean;
};

type PreviewOptions = {
	drawing: MoveDrawing;
	view: ViewSource;
	expand(message: DeckMessage): Pick<Showing, 'plan' | 'timeline' | 'metas'> | DeckFileProblem | PlayerFault;
	cancel(): void;
	reply(message: PreviewReplyJson): void;
};

/** 정지 자리는 timeline이 낸 값을 그대로 쓴다. 눈금 사이는 두 시각을 잇고, 마지막 눈금 뒤에는 더할 이동 시간이 없다. */
function select({ timeline }: Showing, target: PreviewRequest): Selection | Detail {
	const { stops, segments } = timeline;
	const index = segments.findIndex((segment) => segment.id === target.segment.text);
	const segment = segments[index];
	const first = stops.findIndex((stop) => stop.segment === index);
	if (!segment || first < 0) return Detail.of('선택한 슬라이드가 덱에 없다');
	let at = first;
	const { position } = target;
	if (position instanceof BeatIndex) at += position.value;
	if (position instanceof Progress) {
		if (position.value < segment.range[0] || position.value > segment.range[1]) return Detail.of('선택한 진행도가 슬라이드 밖이다');
		while (stops[at]?.segment === index && stops[at].progress < position.value && stops[at + 1]?.segment === index) at++;
	}
	const stop = stops[at];
	if (stop?.segment !== index) return Detail.of('선택한 멈춤 지점이 슬라이드에 없다');
	const progress = position instanceof Progress ? position : Progress.parse(stop.progress);
	if (progress instanceof InvalidValue) return Detail.of('진행도를 읽지 못했다');
	let time = stop.at;
	const before = stops[at - 1];
	if (before?.segment === index && progress.value < stop.progress) {
		const ratio = (progress.value - before.progress) / (stop.progress - before.progress);
		time = before.at + (stop.at - before.at) * ratio;
	}
	if (position instanceof Fraction && !before) return Detail.of('첫 슬라이드 앞에는 전환이 없다');
	const transition = position instanceof Fraction && before ? { from: before.segment, t: position.value } : null;
	const frame = readFrame({ stop: at, t: 1, time, transition });
	return frame instanceof InvalidValue ? Detail.of('그릴 화면을 읽지 못했다') : { frame, progress };
}

/** 덱 전체의 정적 진단과 지금 직접 합성한 전환의 결과를 구간별로 모은다. */
function warnings(showing: Showing, report: TransitionJson | null): { segment: string; message: string }[] {
	const issues = showing.timeline.segments.flatMap(({ id, warnings }, index) => {
		const segment = showing.plan.segments[index];
		// 이을 두 구간을 화면에 맞춘 방식이 다르면 짝을 볼 것 없이 교차다
		const enter = segment?.entrance.enter;
		const from = enter instanceof MorphEnter ? showing.plan.segments[index - 1]?.index : segment?.entrance.continueFrom;
		const refit = segment && from && !(from instanceof NoSource) ? fitMismatch(showing.plan, from, segment) : null;
		if (refit) return [{ segment: id, message: refit.text }];
		if (!warnings.length && segment?.entrance.enter instanceof ContinueEnter && continueSource(showing.plan, segment) instanceof NoSource) {
			return [{ segment: id, message: '이어 갈 원본과 씨앗이 맞지 않는다' }];
		}
		return warnings.map((message) => ({ segment: id, message }));
	});
	if (report) {
		const segment = report.segment;
		if (report.reason && !issues.some((issue) => issue.segment === segment)) issues.push({ segment, message: report.reason });
		for (const { name, reason } of report.excluded) issues.push({ segment, message: name + ' · ' + reason });
	}
	return issues;
}

/** 한 덱에서 훑는 동안 이미 준비한 구간과 모핑 그림을 유지한다. 다른 선택은 이전 이동과 그 준비를 취소한다. */
export function createPreviewDrawing(o: PreviewOptions) {
	let showing: Showing | null = null;
	let active: Drawing | null = null;
	let layout: PreviewLayoutJson | null = null;
	let batch = 0;
	let serial = 0;
	let restore: (() => void) | null = null;
	/** 지금 그림에 붙인 요소 도구와 그 명령의 번호 */
	let element: ElementTool | null = null;
	let elementSerial = 0;
	/** 편집기에 마지막으로 알린, 걸지 못한 덧씌운 값. 처음에는 빈 것으로 친다 */
	let told = '[]';

	/** 그림을 낸 뒤에 걸지 못한 값이 앞에 알린 것과 다르면 알린다 */
	function tell(): void {
		if (!active?.ready) return;
		const segments = showing?.timeline.segments;
		const missing: ShownMissingJson[] = o.drawing.missing().map((item) =>
			({ ...item, segment: item.segment === null ? null : segments?.[item.segment]?.id ?? null }));
		const { frame } = active.selection;
		const index = showing?.timeline.stops[frame.stop.value]?.segment;
		if (showing && index !== undefined && !(frame.transition instanceof Transition)) {
			const segment = showing.timeline.segments[index];
			const links = segment?.links;
			const placed = links?.length && o.drawing.placed(showing, index)?.placed.frame;
			if (links && placed && placed.overlay.props) {
				const found = new Set(linkedElements(links, placed.overlay.props, readScreen(placed.target)).map(item => item.index));
				links.forEach((_, link) => {
					if (!found.has(link)) missing.push({ segment: segment.id, link, item: null, font: null });
				});
			}
		}
		const text = JSON.stringify(missing);
		if (text === told) return;
		told = text;
		o.reply({ type: 'values-missing', ...previewStamp(active.request), missing });
	}

	/** 명령이 지금 화면에 다 그린 그림의 것이면 그 구간. 낡은 표식, 준비 전, 전환 중, 배치가 바뀐 뒤의 명령이면 null 이다 */
	function addressed(command: LayoutCommandJson | ElementCommandJson) {
		if (!active?.ready || !showing || !layout) return null;
		const { request, selection } = active;
		const stamp = previewStamp(request);
		if (command.seq !== stamp.seq || command.document !== stamp.document || command.load !== stamp.load ||
			command.generation !== stamp.generation || command.segment !== request.segment.text || command.batch !== layout.batch ||
			selection.frame.transition instanceof Transition || o.view.innerWidth !== layout.width ||
			o.view.innerHeight !== layout.height || o.view.devicePixelRatio !== layout.dpr) return null;
		const index = showing.timeline.stops[selection.frame.stop.value]?.segment;
		const segment = index === undefined ? null : o.drawing.placed(showing, index);
		if (index === undefined || !segment || segment.input.phase.name !== 'active' || segment.input.mode.name !== 'edit') return null;
		return { request, layout, segment, links: showing.timeline.segments[index]?.links, isFreeLayout: showing.timeline.segments[index]?.scene === 'free-layout' };
	}

	/** 무대가 가진 원래 입력을 보존하고, 한 프레임에서 상자와 손잡이를 같은 기하로 그린다. */
	async function layoutTool(command: LayoutCommandJson): Promise<boolean> {
		const drawn = addressed(command);
		if (!drawn?.isFreeLayout || command.serial <= serial) return false;
		const { request, layout, segment } = drawn;
		const input = sceneInputJson(segment.input.withProps(segment.props), segment.marks);
		const boxes = input.props.boxes;
		const { picks, rects, grid, handles, area, guides } = command;
		if (!Array.isArray(boxes)) return false;
		for (const pick of picks) {
			const box: unknown = boxes[pick];
			if (!box || typeof box !== 'object' || !('appear' in box) || typeof box.appear !== 'number' || input.progress < box.appear) return false;
		}
		const put = new Map(rects?.map((rect, at) => [picks[at], rect]));
		const props = !picks.length && !grid && !area ? input.props : {
			...input.props, boxes: rects ? boxes.map((box, i) => put.has(i) ? { ...box, ...put.get(i) } : box) : boxes,
			[Symbol.for('presentation-hub.free-layout-tool')]: { picks, grid, handles, area, guides, scale: layout.s * segment.placed.frame.within.scale.value, serial: command.serial }
		};
		// 자유 배치의 update는 기하 변경에 매체를 다시 열지 않고 Svelte DOM을 동기로 맞춘다.
		const { mounted } = segment.placed;
		async function paint(next: typeof input.props) {
			try {
				await mounted.update({ ...input, props: next });
				return true;
			} catch {
				return false;
			}
		}
		serial = command.serial;
		restore = props === input.props ? null : () => { void paint(input.props); };
		return await paint(props) && active?.request === request && command.serial === serial;
	}

	/** 요소를 고르고 잰다. 처음 부를 때 도구를 붙이고, 다른 그림을 그리거나 배치가 바뀌면 걷는다 */
	async function elementTool(command: ElementCommandJson): Promise<ElementStateJson | null> {
		const drawn = addressed(command);
		if (!drawn || command.serial <= elementSerial) return null;
		// 자유 배치의 상자는 상자 도구가 고른다
		if (drawn.isFreeLayout && command.act !== 'look' && command.act !== 'try') return null;
		elementSerial = command.serial;
		element ??= createElementTool(drawn.segment.placed.frame, drawn.links);
		const answer = await element.run(command);
		return answer && elementReply(command, answer);
	}

	function clearTool() {
		restore?.();
		restore = null;
		serial = 0;
		element?.close();
		element = null;
		elementSerial = 0;
	}

	/** 실제 무대와 같은 기기 픽셀 보정을 적용한다. 같은 배치 안의 그림은 번호를 공유한다. */
	function placement(current: Showing): PreviewLayoutJson | null {
		const placed = stagePlacement(o.view, current.plan.canvas);
		if (!placed) return null;
		const { width, height, dpr, s, ox, oy } = placed;
		if (!layout || layout.s !== s || layout.ox !== ox || layout.oy !== oy ||
			layout.width !== width || layout.height !== height || layout.dpr !== dpr) layout = { batch: ++batch, ...placed };
		return layout;
	}

	/** 실패한 선택을 뒤의 응답이 되살리지 않게 한다. 다음 요청은 같은 덱을 다시 쓸 수 있다. */
	function fail(request: PreviewRequest, message: string): void {
		active = null;
		o.cancel();
		o.reply({ type: 'preview-failed', ...previewStamp(request), message });
	}

	/** 모핑 그림을 재사용해도 현재 요청에 맞는 그림 번호로 답한다. */
	function answer(current: Showing, item: Drawing): void {
		const { request, selection: { frame, progress }, report } = item;
		const layout = placement(current);
		if (!layout) return fail(request, '화면 크기를 읽지 못했다');
		const transition = report && { ...report, seq: request.seq.value };
		const issues = warnings(current, report);
		const stop = current.timeline.stops[frame.stop.value];
		if (stop?.pageFrame?.footer && !(frame.transition instanceof Transition)) {
			const stage = o.drawing.placed(current, stop.segment)?.placed.frame.stage;
			const message = stage && footerWarning(stage);
			if (message) issues.push({ segment: request.segment.text, message });
		}
		item.ready = true;
		o.reply({
			type: 'preview-drawn', ...previewStamp(request), segment: request.segment.text,
			at: frame.stop.value, progress: progress.value, time: frame.time.seconds,
			warnings: issues, transition, layout
		});
		tell();
	}

	/** 새 판은 한 번만 펴고, 그 판을 지정한 후속 요청에만 응한다. */
	function draw(request: PreviewRequest): void {
		clearTool();
		if (request.input) {
			const expanded = o.expand(request.input);
			if (expanded instanceof DeckFileProblem || expanded instanceof PlayerFault) {
				showing = null;
				return fail(request, expanded.detail.text);
			}
			showing = { ...expanded, message: request.input, chosen: expanded.plan.theme, verdict: null };
		}
		if (!showing || showing.message.seq.value !== request.load.value) return;
		const selection = select(showing, request);
		if (selection instanceof Detail) return fail(request, selection.text);
		const { frame, progress } = selection;
		if (active?.move?.morphing && active.request.load.value === request.load.value &&
			frame.transition instanceof Transition && active.selection.frame.stop.value === frame.stop.value) {
			active.request = request;
			active.selection = selection;
			active.move.draw(frame, undefined, progress);
			if (active.ready) answer(showing, active);
			return;
		}
		const item: Drawing = { request, selection, move: null, report: null, ready: false };
		active = item;
		const move = o.drawing.begin(showing, request.seq.value, 'still', frame);
		item.move = move;
		move.draw(frame, undefined, progress);
		// 모핑은 두 기준 화면의 준비가 끝난 뒤 transition에서 마저 확인한다.
		if (!move.morphing) move.settle();
	}

	/** 이어서 보일 덱을 내주고 정지 화면의 도구와 답을 거둔다. 지금 덱을 가리키지 않는 요청이면 null 이다 */
	function hand(request: PreviewPlay): Showing | null {
		if (!showing || showing.message.seq.value !== request.load.value) return null;
		clearTool();
		active = null;
		return showing;
	}

	/** 물음이 가리키는 정지 화면과 그 안의 점. 그림이 바뀌었거나 전환 중이면 없는 것으로 답한다 */
	function objectSpot(query: ObjectQueryJson): ObjectSpot | null {
		if (!active?.ready || !showing || !layout) return null;
		const { request, selection: { frame } } = active;
		const stamp = previewStamp(request);
		if (query.seq !== stamp.seq || query.document !== stamp.document || query.generation !== stamp.generation ||
			query.segment !== request.segment.text || frame.transition instanceof Transition) return null;
		const on = objectStage(o.drawing, showing, frame.stop.value);
		const { s, ox, oy } = layout;
		return on && { on, x: ox + query.x * s, y: oy + query.y * s };
	}

	return {
		draw,
		source: (load: number) => showing?.message.seq.value === load ? showing : null,
		hand,
		layoutTool,
		elementTool,
		objectSpot,
		valuesChanged: tell,
		reset() { clearTool(); showing = null; active = null; layout = null; told = '[]'; },
		fit() {
			if (!showing || !active) return;
			const last = layout;
			const next = placement(showing);
			if (next && next !== last) {
				clearTool();
				o.reply({ type: 'preview-layout', ...previewStamp(active.request), layout: next });
			}
		},
		transition(report: TransitionJson) {
			if (!active || active.request.load.value !== report.seq) return;
			active.report = report;
			if (report.requested === 'morph') active.move?.settle();
		},
		settled(current: Showing, move: number, result: SettleResult) {
			if (!active || current !== showing || active.move?.number !== move) return;
			const error = settleFailureText(result);
			if (error !== null) fail(active.request, error);
			else answer(showing, active);
		}
	};
}
