import type { StopNotes } from './boot.model.ts';
import type { NoteWriter } from './notes-store.client.ts';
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

	const update = () => { edit.hidden = !ready || !current || !linked; };
	const stopWriting = writer.start((writable) => { ready = writable; update(); });
	let leave = (): void => {};
	edit.addEventListener('click', () => {
		const target = read(current);
		if (!target || !ready || !linked || box.hasAttribute('data-editing')) return;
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
			if (change.notes !== undefined) segmentNotes.set(target.segment.value, change.notes);
			if (change.beatNotes !== undefined) beatNotes.set(key(target), change.beatNotes);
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
		read,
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
			leave();
			stopWriting();
		}
	};
}
