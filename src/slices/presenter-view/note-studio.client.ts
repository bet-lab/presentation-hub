import { reviewAppearance } from './appearance.client.ts';
import { previewNoteChange, type NotePanelApi, type NoteRequest } from './note-agent.client.ts';
import { studioContext, studioFields } from './note-studio-fields.client.ts';
import { openStudioSource, studioFrame, type ScreenMeasure } from './note-studio-frame.client.ts';
import { button, element } from './parts.client.ts';

/** 제안 원문을 보존하고, 이 창에서 직접 확인한 항목만 기존 노트 저장 경로에 보낸다. */
export function mountStudio(api: NotePanelApi, item: NoteRequest, onReturn: () => void) {
	const doc = api.box.ownerDocument;
	const win = doc.defaultView;
	if (!win || !api.path || !item.proposal || item.stale || doc.getElementById('note-studio')) return;
	const life = new AbortController();
	const { signal } = life;
	const dialog = element(doc, 'dialog', '');
	dialog.id = 'note-studio';
	dialog.setAttribute('aria-labelledby', 'ns-heading');
	const head = element(doc, 'header', 'ns-top');
	const heading = element(doc, 'h2', '', '화면과 흐름 검토');
	heading.id = 'ns-heading';
	heading.tabIndex = -1;
	heading.autofocus = true;
	const close = button(doc, 'ns-quiet', '닫기');
	const place = element(doc, 'span', 'ns-place', '슬라이드 ' + (item.segment + (api.firstPage ?? 1)) + (item.beat ? ' · 장면 ' + (item.beat + 1) : ''));
	const appearance = reviewAppearance(doc);
	head.append(heading, place);
	if (appearance) head.append(appearance);
	head.append(close);
	const grid = element(doc, 'div', 'ns-grid');
	const left = element(doc, 'div', 'ns-left');
	const fields = element(doc, 'div', 'ns-fields');
	const tabs = element(doc, 'div', 'ns-tabs');
	const previewTab = button(doc, '', '화면과 흐름');
	const editTab = button(doc, '', '항목 편집');
	tabs.append(previewTab, editTab);
	function selectTab(editing: boolean) {
		grid.dataset.view = editing ? 'edit' : 'preview';
		previewTab.setAttribute('aria-pressed', String(!editing));
		editTab.setAttribute('aria-pressed', String(editing));
	}
	previewTab.onclick = () => selectTab(false);
	editTab.onclick = () => selectTab(true);
	selectTab(false);
	const actions = element(doc, 'footer', 'ns-actions');
	const message = element(doc, 'p', 'ns-message', '현재 덱을 확인하고 있습니다.');
	message.setAttribute('role', 'status');
	const apply = button(doc, 'ns-apply', '선택 반영');
	apply.id = 'ns-apply';
	apply.disabled = true;
	const discard = button(doc, 'ns-quiet', '편집 버리고 닫기');
	discard.hidden = true;
	actions.append(message, discard, apply);
	grid.append(left, fields);
	dialog.append(head, tabs, grid, actions);
	doc.body.append(dialog);
	const controls = new Set<HTMLButtonElement | HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement>();
	let writing = false;
	let dirty = false;
	let refresh = () => {};
	function busy(value: boolean) {
		writing = value;
		dialog.setAttribute('aria-busy', String(value));
		if (value) {
			for (const node of dialog.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement>(
				'button:enabled, input:enabled, textarea:enabled, select:enabled')) {
				node.disabled = true;
				controls.add(node);
			}
		} else {
			for (const node of controls) node.disabled = false;
			controls.clear();
			refresh();
		}
	}
	const current = () => api.list().some(row => row.id === item.id && row.revision === item.revision &&
		row.state === 'reply' && !row.stale && row.tag === item.tag && !row.unconfirmed);
	const unsubscribe = api.subscribe(() => { if (!writing) refresh(); });
	function leave(changed = false) {
		if (signal.aborted) return;
		life.abort();
		unsubscribe();
		dialog.close();
		dialog.remove();
		if (changed || !current()) onReturn();
		else doc.getElementById('nr-studio')?.focus({ preventScroll: true });
	}
	function cancel() {
		if (writing) return;
		if (!dirty) return leave();
		discard.hidden = false;
		message.textContent = '직접 다듬은 내용이 있습니다.';
		discard.focus();
	}
	close.onclick = cancel;
	discard.onclick = () => leave();
	dialog.oncancel = event => { event.preventDefault(); cancel(); };
	dialog.addEventListener('keydown', event => event.stopPropagation());
	win.addEventListener('pagehide', () => leave(), { signal, once: true });
	dialog.showModal();
	const path = api.path;
	void openStudioSource(path, item.tag, signal).then(source => {
		if (signal.aborted) return;
		const { file } = source;
		const target = file.segments[item.segment];
		if (!target || !current() || item.segmentId && target.id !== item.segmentId) throw new Error('슬라이드가 바뀌었습니다. 다시 열어 확인하세요.');
		const modes = element(doc, 'div', 'ns-modes');
		const line = element(doc, 'div', 'ns-line');
		line.append(element(doc, 'h3', '', '슬라이드 화면'), modes);
		const previews = element(doc, 'div', 'ns-previews');
		const check = element(doc, 'p', 'ns-check-result');
		check.setAttribute('role', 'status');
		const context = element(doc, 'div', 'ns-context');
		const instruction = element(doc, 'p', 'ns-intent', item.prompt);
		left.append(line, previews, check, instruction, context);
		const updateTitle = studioContext(api, item, file, context, signal, busy);
		let original: ScreenMeasure | null = null;
		let revised: ScreenMeasure | null = null;
		let last = '';
		let note = '';
		let saving = false;
		function compare() {
			if (!original || !revised) {
				check.textContent = previews.querySelector('[data-status=error]') ? '두 화면을 확인하지 못했습니다.' : '화면 비교 중';
				return;
			}
			const lines: string[] = [];
			for (const [name, count] of revised.lines) {
				const before = original.lines.get(name);
				if (before && before !== count) lines.push((api.fields?.(item.segment)?.[name] ?? name) + ' · ' + before + '줄에서 ' + count + '줄');
			}
			check.toggleAttribute('data-warning', revised.overflow);
			if (revised.overflow) lines.push('수정안에서 글이 잘릴 수 있습니다.');
			check.textContent = lines.length ? '화면 변화　' + lines.join(' · ') :
				'표시된 글에서 새 줄바꿈이나 넘침이 감지되지 않았습니다.';
		}
		function makeFrame(label: string, after: boolean) {
			const figure = element(doc, 'figure', '');
			const box = element(doc, 'div', 'ns-canvas');
			box.setAttribute('aria-label', label);
			figure.append(box, element(doc, 'figcaption', '', label));
			previews.append(figure);
			return studioFrame(box, source, item.beat, item.segment, signal, result => {
				if (after) revised = result;
				else original = result;
				compare();
				refresh();
			});
		}
		const drawOriginal = makeFrame('원본', false);
		const drawRevised = makeFrame('수정안', true);
		function mode(index: number) {
			previews.dataset.mode = String(index);
			[...modes.children].forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
		}
		for (const [i, name] of ['나란히', '원본', '수정안'].entries()) {
			const option = button(doc, '', name);
			option.onclick = () => mode(i);
			modes.append(option);
		}
		mode(0);
		if (previews.clientWidth < 640) mode(2);
		const read = studioFields(api, item, fields, () => {
			discard.hidden = true;
			note = '';
			refresh();
		});
		refresh = () => {
			if (signal.aborted || writing) return;
			const { choice, accepted, count, dirty: edited } = read();
			dirty = edited;
			updateTitle(accepted.props?.title);
			editTab.textContent = '항목 편집 · ' + count;
			const valid = api.ready() && current();
			const next = count && valid ? previewNoteChange(file, item, choice, accepted) : null;
			const drawing = JSON.stringify(next ? accepted.props ?? {} : {});
			if (drawing !== last) {
				revised = null;
				last = drawing;
				compare();
				drawRevised(next ?? file, next ? { ...item.props, ...accepted.props } : item.props, 140);
			}
			apply.disabled = !next || !valid || !!accepted.props && (!original || !revised);
			apply.textContent = count ? count + '개 반영' : '선택 반영';
			const notice = !valid ? '원문이나 요청이 바뀌었습니다. 닫고 다시 확인하세요.' :
				!count ? '반영할 변경을 선택하세요.' : !next ? '수정할 글과 범위를 확인하세요.' :
				choice === 'note' ? '노트만 변경합니다.' : choice === 'screen' ? '화면 글만 변경합니다.' : '노트와 선택한 화면 글을 변경합니다.';
			const warning = accepted.props && revised?.overflow && next ? '글이 잘릴 수 있습니다. 화면을 확인하세요.' : '';
			message.textContent = note || warning || notice;
		};
		apply.onclick = async () => {
			if (writing || apply.disabled || !current()) return;
			const { choice, accepted, dirty: edited } = read();
			busy(true);
			saving = true;
			message.textContent = '저장 중';
			try {
				await api.change(item, choice, edited ? accepted : undefined);
				leave(true);
			} catch (error) {
				// 덱을 이미 썼다면 편집을 버리거나 저장을 반복하지 않고 확인 상태로 돌아간다.
				if (api.list().some(row => row.id === item.id && (row.unconfirmed || row.state === 'applied'))) {
					leave(true);
					return;
				}
				note = error instanceof Error ? error.message : '반영하지 못했습니다.';
				saving = false;
				busy(false);
			}
		};
		win.addEventListener('beforeunload', event => { if (dirty && !saving) event.preventDefault(); }, { signal });
		drawOriginal(file, item.props);
		refresh();
	}).catch(error => {
		if (!signal.aborted) message.textContent = error instanceof Error ? error.message : '덱을 불러오지 못했습니다.';
	});
}
