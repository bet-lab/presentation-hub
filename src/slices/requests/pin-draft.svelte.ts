import { tick } from 'svelte';
import { atPin, insertPin, pinIssue, pinPictureKey, positionOfPin, stopOf, type PinTarget, type PinView, type Region } from './pin.client.ts';
import type { ObjectPick } from './object.client.ts';
import type { MarkJson, ObjectJson, RequestTargetJson } from './request.wire.ts';
import { markName } from './object.values.ts';
import { marksInText } from './point-label.client.ts';
import { withRelated } from './reference-request.client.ts';

type Context = {
	readonly view: PinView;
	readonly ready: boolean;
	readonly stageAllowed: boolean;
	readonly picture: boolean;
	/** 이미 저장된 요청 가운데 현재 정지 자리와 일치하는 것만 받는다. */
	readonly selected: RequestTargetJson | undefined;
};

export type PinDraft = ReturnType<typeof createPinDraft>;

/** 직접 고른 요소, 번호가 붙은 여러 곳, 예전의 한 영역이 같은 글과 취소 동작을 공유한다. */
export function createPinDraft(context: Context) {
	const view = $derived(context.view);
	const stop = $derived(stopOf(view));
	const picture = $derived(context.picture);
	const selected = $derived(context.selected);
	let target = $state.raw<PinTarget | null>(null);
	let selecting = $state(false);
	let text = $state('');
	let composing = $state(false);
	let failure = $state('');
	let sending = $state<'waiting' | 'posting' | null>(null);
	let uncertain = $state(false);
	let dialog = $state(false);
	let entry = $state<HTMLButtonElement | null>(null);
	let trigger = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLTextAreaElement | null>(null);
	let area = $state(false);
	/** 아직 사람이 잡지 않은 처음 사각형을 보이는 중이다 */
	let suggested = $state(false);
	/** 쓰던 요청의 영역을 다시 잡기 전의 값이다. 조정을 취소하면 글을 둔 채 이 영역으로 돌아간다. */
	let before = $state.raw<{ region: Region; object?: ObjectJson } | null>(null);

	let pointEntry = $state<HTMLButtonElement | null>(null);
	let returnTo = $state<HTMLElement | null>(null);
	let pointing = $state(false);
	let picking = $state(false);
	let pointedAt = $state<string>();
	let related = $state<string>();
	let replacing = $state<number>();
	let focused = $state<number>();
	const marks = $derived(target && 'segment' in target ? target.marks ?? [] : []);
	const identity = $derived(pinPictureKey(view));
	const changed = $derived(pointedAt !== undefined && !!marks.length && pointedAt !== identity);
	const caption = $derived(pointing && target && 'segment' in target
		? { segment: target.segment, ...(target.beat !== undefined && { beat: target.beat }) } : target);
	const active = $derived(target !== null);
	const frozen = $derived(!!sending || uncertain || composing || dialog);
	const canPick = $derived(pointing && !!target && atPin(view, target) && !!picture && !changed);
	const outgoing = $derived(related ? withRelated(text, related, view.deck.id) : text);
	const writing = $derived(active && !selecting);
	const draftIssue = $derived(target && pinIssue(view, target));
	const region = $derived.by(() => {
		if (target) return 'segment' in target && !draftIssue && atPin(view, target) ? target.region : null;
		return selected && 'segment' in selected ? selected.region : null;
	});
	/** 지금 보이는 영역이 물체를 눌러 고른 것이면 그 물체다. */
	const object = $derived.by(() => {
		const shown = target ?? selected;
		return shown && 'segment' in shown && region ? shown.object : undefined;
	});
	const pointIssue = $derived(!pointing ? null : changed ? '그림이 바뀌었습니다. 표시를 지우고 다시 골라 주세요.' :
		!canPick ? '선택한 장면이 준비되면 요청을 남길 수 있습니다.' :
		replacing ? markName(replacing) + '에 해당하는 곳을 다시 고르세요.' : null);
	const issue = $derived(pointIssue ?? draftIssue ?? (target && 'segment' in target && target.region && !region ? '선택한 장면으로 돌아가 주세요.' : null));
	const original = $derived(target && 'segment' in target && target.region && !region && !draftIssue ? positionOfPin(view, target) : null);
	const visible = $derived(focused ? marks.filter(({ n }) => n === focused) : marks);

	function begin(next: PinTarget) {
		if (!context.stageAllowed || active) return;
		area = 'segment' in next && !!next.region;
		selecting = area;
		target = next;
		if (!area) focusField();
	}

	/** 새 표시를 받는 동안 다른 편집 도구를 잠근다. 읽기 전용이어도 고른 대상과 글을 복사할 수 있다. */
	function beginPointing(first?: ObjectPick, original?: string) {
		if (!context.ready || !stop || active) return;
		returnTo = first && document.activeElement instanceof HTMLElement ? document.activeElement : pointEntry;
		area = false;
		related = original;
		pointing = true;
		target = { segment: stop.segment, ...(stop.beat !== undefined && { beat: stop.beat }) };
		if (first) addPoint(first);
		else if (matchMedia('(hover: hover)').matches) focusField();
		if (first || !matchMedia('(hover: hover)').matches) showPicture();
	}

	/** 명시적으로 고른 장면 안에서만 표시를 보여 준다. 좁은 화면에서는 글을 가리지 않는 위치로 돌아간다. */
	function showPicture() {
		void tick().then(() => pointEntry?.closest('[data-editor-stage]')?.querySelector('[data-canvas-wrap]')?.scrollIntoView({ block: 'nearest' }));
	}

	/** 빈 배열을 허용하지 않는 파일 형식에 맞춰 마지막 번호가 사라지면 marks 자체를 생략한다. */
	function setPoints(next: MarkJson[]) {
		if (!target || !('segment' in target)) return;
		const { segment, beat } = target;
		target = { segment, ...(beat !== undefined && { beat }), ...(next.length && { marks: next }) };
		if (!next.length) pointedAt = undefined;
		if (!next.some((mark) => mark.n === replacing)) replacing = undefined;
		if (!next.some((mark) => mark.n === focused)) focused = undefined;
	}

	/** 글에서 마지막으로 지운 번호만 그림에서도 내린다. */
	function updateText(value: string) {
		text = value;
		if (!pointing || !marks.length) return;
		const kept = marksInText(value, marks);
		if (kept.length !== marks.length) setPoints(kept);
	}

	/** 번호 교체와 추가는 한 번에 적용한다. 한글 조합이 끝나지 않았으면 입력에 개입하지 않는다. */
	function addPoint(place: Omit<MarkJson, 'n'>) {
		if (frozen || !canPick) return;
		const next = insertPin({ text, marks }, place, field?.selectionStart ?? text.length, field?.selectionEnd ?? text.length, replacing);
		if (!next) {
			failure = '한 요청에는 20곳까지 표시할 수 있습니다. 번호를 지운 뒤 다시 고르세요.';
			return;
		}
		pointedAt = identity;
		text = next.text;
		setPoints(next.marks);
		replacing = focused = undefined;
		failure = '';
		void tick().then(() => {
			if (matchMedia('(hover: hover)').matches) field?.focus({ preventScroll: true });
			field?.setSelectionRange(next.caret, next.caret);
		});
	}

	/** 명시적으로 지울 때는 같은 번호를 거듭 적은 곳까지 지우되, 나머지 글은 남긴다. */
	function removePoints(numbers: number[]) {
		updateText(numbers.reduce((value, n) => value.replaceAll(markName(n), ''), text));
		failure = '';
	}

	function beginArea() {
		if (!picture || !stop) return;
		const previous = selected && 'segment' in selected ? (selected.region ?? null) : null;
		suggested = previous === null;
		const box = previous ?? { x: 314, y: 188, w: 540, h: 254 };
		begin({ segment: stop.segment, ...(stop.beat !== undefined && { beat: stop.beat }), region: box });
	}

	function change(box: Region) {
		if (target && 'segment' in target) {
			suggested = false;
			const { segment, beat } = target;
			target = { segment, ...(beat !== undefined && { beat }), region: box };
		}
	}

	function pick(found: ObjectPick) {
		if (!target || !('segment' in target)) return;
		target = { ...target, ...found };
		endSelection();
	}

	function touchWriting() {
		return pointing && field?.closest('[data-editor-stacked]') && matchMedia('(hover: none)').matches;
	}

	/** 글을 쓸 때만 번호 설명과 남기기까지 보인다. 그림을 고르거나 한글을 조합하는 동안에는 화면을 옮기지 않는다. */
	function revealWriting() {
		if (!touchWriting()) return;
		void tick().then(() => {
			if (field && document.activeElement === field && !frozen && !picking && pointing) {
				field.form?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
			}
		});
	}

	function focusField() {
		void tick().then(() => {
			if (touchWriting()) {
				if (field === document.activeElement) revealWriting();
				else field?.focus({ preventScroll: true });
				return;
			}
			const panel = field?.closest('[data-editor-details]');
			if (panel) panel.scrollTop = 0;
			field?.focus();
		});
	}

	function adjustArea() {
		before = region ? { region, ...(object && { object }) } : null;
		selecting = true;
	}

	function endSelection() {
		selecting = false;
		before = null;
		focusField();
	}

	function complete() {
		if (region && picture && selecting) endSelection();
	}

	/** 글과 표시를 함께 닫고 요청을 열었던 단추에 초점을 돌린다. */
	function clear() {
		const opener = returnTo;
		returnTo = null;
		pointing = picking = false;
		pointedAt = related = undefined;
		focused = replacing = undefined;
		dialog = false;
		text = failure = '';
		uncertain = composing = selecting = false;
		before = null;
		sending = null;
		target = null;
		void tick().then(() => {
			const origin = opener?.isConnected && !opener.closest('[hidden], :disabled') ? opener :
				opener ? pointEntry : area && entry && !entry.disabled ? entry : trigger;
			origin?.focus({ preventScroll: true });
		});
	}

	/** 번호를 다시 고르던 중이면 먼저 그 변경만 취소한다. */
	function cancel() {
		if (sending === 'posting') return;
		if (replacing) {
			replacing = focused = undefined;
			return;
		}
		sending = null;
		if (selecting && before) {
			if (target && 'segment' in target) target = { ...target, ...before };
			endSelection();
		} else if (text) dialog = true;
		else clear();
	}

	/** 번호를 고르면 다른 표시는 잠시 감춘다. 교체는 다음 누름이 들어올 때까지 원래 값을 유지한다. */
	function locate(n: number) {
		focused = focused === n ? undefined : n;
		showPicture();
	}

	function replace(n: number) {
		replacing = replacing === n ? undefined : n;
		focused = replacing;
		showPicture();
	}

	return {
		begin, beginPointing, beginArea, adjustArea, complete, pick, change, cancel, clear,
		focusField, revealWriting, showPicture, updateText, addPoint, removePoints, locate, replace,
		get target() { return target; },
		get text() { return text; },
		get active() { return active; },
		get writing() { return writing; },
		get pointing() { return pointing; },
		get selecting() { return selecting; },
		get suggested() { return suggested; },
		get area() { return area; },
		get region() { return region; },
		get object() { return object; },
		get issue() { return issue; },
		get original() { return original; },
		get marks() { return marks; },
		get visible() { return visible; },
		get caption() { return caption; },
		get related() { return related; },
		get changed() { return changed; },
		get frozen() { return frozen; },
		get canPick() { return canPick; },
		get replacing() { return replacing; },
		get focused() { return focused; },
		get outgoing() { return outgoing; },
		get field() { return field; },
		set field(value) { field = value; },
		get entry() { return entry; },
		set entry(value) { entry = value; },
		get pointEntry() { return pointEntry; },
		set pointEntry(value) { pointEntry = value; },
		get trigger() { return trigger; },
		set trigger(value) { trigger = value; },
		get dialog() { return dialog; },
		set dialog(value) { dialog = value; },
		get composing() { return composing; },
		set composing(value) { composing = value; },
		get picking() { return picking; },
		set picking(value) { picking = value; },
		get failure() { return failure; },
		set failure(value) { failure = value; },
		get sending() { return sending; },
		set sending(value) { sending = value; },
		get uncertain() { return uncertain; },
		set uncertain(value) { uncertain = value; },
	};
}
