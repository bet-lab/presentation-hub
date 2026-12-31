import type { NotePanelApi, NoteRequest, NoteAccepted } from './note-agent.client.ts';
import { appendScreenText } from './note-screen-text.client.ts';
import type { NoteFile } from './notes.wire.ts';
import { button, element } from './parts.client.ts';

/** 문장 선택이 있으면 그 부분만 편집하고 나머지는 원문 그대로 붙인다. */
export function editableRange(item: NoteRequest) {
	const { source, start, end } = item;
	const prefix = end ? source.slice(0, start) : '';
	const suffix = end ? source.slice(end) : '';
	const proposed = item.proposal?.note ?? source;
	return { prefix, suffix, original: end ? source.slice(start, end) : source,
		text: proposed.slice(prefix.length, proposed.length - suffix.length) };
}

/** 원본 표시는 읽기용으로 그리며 반영 값은 입력란의 글을 그대로 쓴다. */
export function studioFields(api: NotePanelApi, item: NoteRequest, host: HTMLElement, update: () => void) {
	const doc = host.ownerDocument;
	const fields = api.fields?.(item.segment);
	const proposed = item.proposal;
	if (!proposed) throw new Error('수정안을 찾지 못했습니다.');
	const group = element(doc, 'div', 'ns-editors');
	const range = editableRange(item);
	const edits: { key: string | null; input: HTMLTextAreaElement; check: HTMLInputElement; initial: string; original: string }[] = [];
	/** 원본과 입력란을 따로 구성해 화면 글의 강조가 초안에 영향을 주지 않게 한다. */
	function field(key: string | null, label: string, original: string, initial: string) {
		const row = element(doc, 'section', 'ns-edit');
		const line = element(doc, 'label', 'ns-check');
		const check = element(doc, 'input', '');
		check.type = 'checkbox';
		check.checked = true;
		check.setAttribute('aria-label', label + ' 반영');
		line.append(check, element(doc, 'strong', '', label));
		const current = element(doc, 'div', 'ns-original');
		const preview = element(doc, 'span', '');
		if (key === null || !original) preview.textContent = original || '내용 없음';
		else appendScreenText(preview, original);
		current.append(element(doc, 'b', '', '원본'), preview);
		const input = element(doc, 'textarea', '');
		input.value = initial;
		input.setAttribute('aria-label', label + ' 수정안');
		input.rows = key === null ? 3 : 1;
		input.placeholder = '비우면 이 내용을 지웁니다.';
		input.addEventListener('input', update);
		check.onchange = () => { input.disabled = !check.checked; update(); };
		row.append(line, current, input);
		edits.push({ key, check, input, initial, original });
		group.append(row);
	}
	if (proposed.note !== undefined) field(null,
		(item.field === 'notes' ? '슬라이드 노트' : '장면 노트') + (item.end ? ' · 선택한 구절' : ''), range.original, range.text);
	for (const [key, text] of Object.entries(proposed.props ?? {})) {
		field(key, fields?.[key] ?? key, item.props[key], text);
	}
	const top = element(doc, 'div', 'ns-line');
	const reset = button(doc, 'ns-quiet', '제안 복원');
	reset.onclick = () => {
		for (const { check, initial, input } of edits) {
			check.checked = true;
			input.disabled = false;
			input.value = initial;
		}
		update();
	};
	top.append(element(doc, 'h3', '', '반영할 내용'), reset);
	host.append(top, group);
	function read() {
		const accepted: NoteAccepted = {};
		const props: Record<string, string> = {};
		let count = 0;
		for (const { key, check, input, original } of edits) {
			const value = input.value;
			if (!check.checked || value === original) continue;
			if (key === null) {
				const full = range.prefix + value + range.suffix;
				accepted.note = full.trim() ? full : '';
			} else props[key] = value;
			count++;
		}
		if (Object.keys(props).length) accepted.props = props;
		const choice = accepted.note === undefined ? 'screen' : accepted.props ? 'both' : 'note';
		const dirty = edits.some(({ check, input, initial }) => input.value !== initial || !check.checked);
		reset.disabled = !dirty;
		return { accepted, choice, count, dirty } as const;
	}
	return read;
}

/** 앞뒤 장은 독립된 새 요청으로만 보낸다. 현재 제안이나 다른 장을 자동으로 반영하지 않는다. */
export function studioContext(api: NotePanelApi, item: NoteRequest, file: NoteFile, host: HTMLElement,
	signal: AbortSignal, busy: (value: boolean) => void) {
	const doc = host.ownerDocument;
	const { segment, proposal } = item;
	const title = element(doc, 'h3', '', '발표 흐름');
	host.append(title);
	let updateTitle: (title?: string) => void = () => {};
	for (const index of [segment - 1, segment, segment + 1]) {
		const row = file.segments[index];
		const page = index + (api.firstPage ?? 1);
		if (!row) continue;
		const here = index === segment;
		const before = index < segment;
		const line = element(doc, 'div', 'ns-neighbour');
		if (here) line.dataset.current = '';
		const number = element(doc, 'span', 'ns-number', String(page));
		const content = element(doc, 'div', 'ns-idea');
		const name = typeof row.props === 'object' && row.props && 'title' in row.props && typeof row.props.title === 'string'
			? row.props.title : '슬라이드 ' + page;
		const summary = here ? proposal?.reason : before ? proposal?.context?.before : proposal?.context?.after;
		const heading = element(doc, 'strong', '', name);
		if (here) updateTitle = title => { heading.textContent = title ?? name; };
		content.append(heading);
		const notes = typeof row.notes === 'string' && row.notes.trim() ? row.notes : '';
		if (summary) content.append(element(doc, 'p', 'ns-reason', summary));
		if (!here && notes) {
			const details = element(doc, 'details', '');
			details.append(element(doc, 'summary', '', '노트 읽기'), element(doc, 'p', '', notes));
			content.append(details);
		}
		line.append(number, content);
		host.append(line);
		if (here) continue;
		const ask = button(doc, 'ns-quiet', '수정 요청');
		ask.setAttribute('aria-label', page + '장 수정 요청');
		ask.setAttribute('aria-expanded', 'false');
		const form = element(doc, 'div', 'ns-follow');
		form.hidden = true;
		const prompt = element(doc, 'textarea', '');
		prompt.setAttribute('aria-label', page + '장 수정 방향');
		prompt.rows = 3;
		prompt.value = (before ? '다음 장으로 자연스럽게 이어지도록 마무리를 다듬어 줘.' : '앞 장에서 이어지도록 도입부를 다듬어 줘.') +
			(summary ? '\n' + summary : '');
		const send = button(doc, '', '별도 요청 보내기');
		const scope = element(doc, 'select', '');
		scope.setAttribute('aria-label', page + '장 수정 범위');
		for (const [value, label] of [['both', '노트와 필요한 화면 수정'], ['note', '노트만'], ['screen', '화면만']]) {
			const option = element(doc, 'option', '', label);
			option.value = value;
			scope.append(option);
		}
		const status = element(doc, 'p', 'ns-message');
		status.setAttribute('role', 'status');
		ask.onclick = () => {
			form.hidden = !form.hidden;
			ask.setAttribute('aria-expanded', String(!form.hidden));
			ask.textContent = form.hidden ? '수정 요청' : '접기';
			if (!form.hidden) prompt.focus();
		};
		send.onclick = async () => {
			if (!prompt.value.trim()) return prompt.focus();
			busy(true);
			try {
				await api.send({ segment: index, beat: 0, start: 0, end: 0, field: 'notes', tag: item.tag,
					scope: scope.value === 'both' || scope.value === 'screen' ? scope.value : 'note', prompt: prompt.value });
				if (signal.aborted) return;
				ask.remove();
				form.replaceChildren(status);
				status.textContent = '요청을 보냈습니다. 요청함에서 확인할 수 있습니다.';
			} catch (error) {
				status.textContent = error instanceof Error ? error.message : '요청을 보내지 못했습니다.';
			} finally { busy(false); }
		};
		form.append(prompt, scope, send, status);
		line.append(ask, form);
	}
	return updateTitle;
}
