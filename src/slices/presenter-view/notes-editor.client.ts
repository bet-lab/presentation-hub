import type { StopNotes } from './boot.model.ts';
import type { NoteGuard, NoteWriter } from './notes-store.client.ts';
import { withNotes, type NoteChange } from './notes.wire.ts';
import { button, element, slideNumber } from './parts.client.ts';

type Panel = {
	box: HTMLElement;
	body: HTMLElement;
	label: HTMLElement;
	sizes: HTMLElement;
	resized(): void;
	updated(): void;
};

function field(doc: Document, name: string, text: string) {
	const label = element(doc, 'label', 'ph-note-field', name);
	const area = element(doc, 'textarea', '');
	area.rows = 3;
	area.defaultValue = text;
	label.append(area);
	return { label, area, initial: area.value };
}

/** 편집 대상은 단추를 누른 때의 자리다. 그 뒤 발표가 넘어가도 이 자리와 입력칸을 바꾸지 않는다. */
export function editNotes(panel: Panel, writer: NoteWriter) {
	const { box, body, label, sizes } = panel;
	const doc = box.ownerDocument;
	const edit = button(doc, 'ph-note-edit', '편집');
	edit.setAttribute('aria-label', '노트 편집');
	edit.hidden = true;
	sizes.append(edit);
	let current: StopNotes | undefined;
	let ready = false;
	let linked = false;
	let closed = false;
	const segmentNotes = new Map<number, string>();
	const beatNotes = new Map<string, string>();
	const key = (stop: StopNotes) => stop.segment.value + '/' + stop.beat.value;
	const read = (stop: StopNotes | undefined) => {
		if (!stop) return;
		const notes = segmentNotes.get(stop.segment.value);
		const beat = beatNotes.get(key(stop));
		if (notes === undefined && beat === undefined) return stop;
		return withNotes(stop, {
			...(notes !== undefined && { notes }), ...(beat !== undefined && { beatNotes: beat })
		});
	};

	let adding = false;
	let available = false;
	const listeners = new Set<(enabled: boolean) => void>();
	const update = () => {
		const next = ready && linked && !adding;
		edit.hidden = !current || !next;
		if (available === next) return;
		available = next;
		listeners.forEach((listener) => listener(available));
	};
	const remember = (target: StopNotes, change: NoteChange) => {
		if (change.notes !== undefined) segmentNotes.set(target.segment.value, change.notes);
		if (change.beatNotes !== undefined) beatNotes.set(key(target), change.beatNotes);
	};
	/** 표시와 에이전트 제안도 같은 한 번의 저장을 거쳐 현재 장면과 다음 대사의 노트를 함께 갱신한다. */
	const apply = async (target: StopNotes, change: NoteChange, guard: NoteGuard) => {
		if (closed || !available || box.hasAttribute('data-editing')) return '노트 편집 상태를 확인하세요.';
		adding = true;
		update();
		try {
			const problem = await writer.save(target, change, guard);
			if (!problem && !closed) {
				remember(target, change);
				panel.updated();
			}
			return problem;
		} finally {
			adding = false;
			update();
		}
	};
	// 미리 본 칸 하나만 저장한다. 기존 편집기가 열려 있으면 그 초안이 먼저다.
	const preview = (stop: StopNotes, memo: string) => {
		const target = read(stop);
		if (box.hasAttribute('data-editing')) return '작성 중인 노트를 먼저 저장하거나 취소하세요.';
		if (!target || !available) return '발표 화면 연결과 덱의 쓰기 권한을 확인하세요.';
		const beat = target.beat.value;
		const original = (beat ? target.beatNotes : target.notes)?.text ?? '';
		const text = original ? original + '\n\n' + memo : memo;
		const change = beat ? { beatNotes: text } : { notes: text };
		return {
			label: beat ? (beat + 1) + '번째 장면 노트' : '슬라이드 노트',
			original, text,
			save: (guard: NoteGuard) => apply(target, change, guard)
		};
	};
	const stopWriting = writer.start((writable) => { ready = writable; update(); });
	let leave = (): void => {};
	edit.addEventListener('click', () => {
		const target = read(current);
		if (!target || !ready || !linked || adding || box.hasAttribute('data-editing')) return;
		box.dataset.editing = '';
		const at = target.beat.value;
		label.textContent = '슬라이드 ' + slideNumber(target) + ' 노트';
		const original = [...sizes.childNodes];
		const cancel = button(doc, '', '취소');
		const save = button(doc, 'ph-note-save', '저장');
		save.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
		save.title = '저장 (Ctrl 또는 ⌘ + Enter)';
		sizes.replaceChildren(cancel, save);
		const form = element(doc, 'div', 'ph-note-editor');
		const issue = element(doc, 'p', 'ph-note-error');
		issue.setAttribute('role', 'alert');
		const segment = field(doc, '슬라이드 노트', target.notes?.text ?? '');
		const beat = at > 0 ? field(doc, (at + 1) + '번째 장면 노트', target.beatNotes?.text ?? '') : null;
		const inputs = beat ? [beat, segment] : [segment];
		form.append(issue, ...inputs.map(({ label }) => label));
		body.hidden = true;
		box.append(form);
		panel.resized();
		let saving = false;
		const changes = (): NoteChange => {
			const change: NoteChange = {};
			if (segment.area.value !== segment.initial) change.notes = segment.area.value;
			if (beat && beat.area.value !== beat.initial) change.beatNotes = beat.area.value;
			return change;
		};
		const dirty = () => Object.keys(changes()).length > 0;
		const warn = (event: BeforeUnloadEvent) => {
			if (dirty() || saving) event.preventDefault();
		};
		doc.defaultView?.addEventListener('beforeunload', warn);
		leave = () => doc.defaultView?.removeEventListener('beforeunload', warn);
		const done = () => {
			leave();
			form.remove();
			delete box.dataset.editing;
			label.textContent = '노트';
			sizes.replaceChildren(...original);
			body.hidden = false;
			panel.resized();
			panel.updated();
		};
		const state = () => {
			save.disabled = saving || !dirty();
			save.textContent = saving ? '저장 중' : '저장';
			cancel.disabled = saving;
			for (const { area } of inputs) area.readOnly = saving;
		};
		const submit = async () => {
			if (saving || !dirty()) return;
			saving = true;
			issue.textContent = '';
			state();
			const change = changes();
			const problem = await writer.save(target, change);
			if (closed) return;
			if (problem) {
				saving = false;
				state();
				issue.textContent = problem;
				form.scrollTop = 0;
				return;
			}
			remember(target, change);
			done();
		};
		cancel.addEventListener('click', done);
		save.addEventListener('click', () => void submit());
		form.addEventListener('input', state);
		form.addEventListener('keydown', (event) => {
			if (event.isComposing || event.keyCode === 229 || event.repeat || saving) return;
			if (event.key === 'Escape') {
				event.preventDefault();
				done();
			} else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
				event.preventDefault();
				void submit();
			}
		});
		state();
		(beat ?? segment).area.focus({ preventScroll: true });
	});
	return {
		read, preview, apply,
		watchWrite(listener: (enabled: boolean) => void) {
			listeners.add(listener);
			listener(available);
			return () => { listeners.delete(listener); };
		},
		draw(stop: StopNotes | undefined) {
			current = stop;
			update();
		},
		linked(value: boolean) {
			linked = value;
			if (value) writer.linked?.();
			update();
		},
		stop() {
			closed = true;
			listeners.clear();
			leave();
			stopWriting();
		}
	};
}
