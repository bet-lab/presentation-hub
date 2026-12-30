import type { NotePanelApi, NoteRequest } from './note-agent.client.ts';
import { appendScreenText } from './note-screen-text.client.ts';
import { element } from './parts.client.ts';

type Spot = ReturnType<NotePanelApi['current']>;

/** 모든 범위는 원문 UTF-16 기준이다. 문단을 표시할 때 생략한 공백도 센다. */
export function selection(box: HTMLElement, spot: Spot) {
	const sel = box.ownerDocument.getSelection();
	if (!sel?.rangeCount || sel.isCollapsed) return;
	const range = sel.getRangeAt(0);
	for (const field of ['beatNotes', 'notes'] as const) {
		const text = spot[field];
		const paragraphs = box.querySelectorAll(field === 'notes' ? '.ph-presenter-note' : '.ph-presenter-beat-note');
		let cursor = 0;
		let left: number | undefined;
		for (const p of paragraphs) {
			const displayed = p.textContent;
			if (!displayed) continue;
			const pos = text.indexOf(displayed, cursor);
			if (pos < 0) break;
			cursor = pos + displayed.length;
			const offset = (node: Node, index: number) => {
				const prefix = range.cloneRange();
				prefix.selectNodeContents(p);
				prefix.setEnd(node, index);
				return pos + prefix.toString().length;
			};
			if (p.contains(range.startContainer)) left = offset(range.startContainer, range.startOffset);
			if (left !== undefined && p.contains(range.endContainer)) {
				const slice = text.slice(left, offset(range.endContainer, range.endOffset));
				if (!slice.trim() || !slice.isWellFormed()) return;
				const start = left + slice.length - slice.trimStart().length;
				return { field, start, end: start + slice.trim().length };
			}
		}
	}
}

export function splitSentences(text: string) {
	const result = [];
	for (const { segment, index } of new Intl.Segmenter('ko', { granularity: 'sentence' }).segment(text)) {
		const trimmed = segment.trim();
		if (!trimmed) continue;
		const start = index + segment.indexOf(trimmed);
		result.push({ start, end: start + trimmed.length, text: trimmed });
	}
	return result;
}

/** 긴 노트에서도 공통 앞뒤 어절만 비교한다. 원문을 지우거나 취소선으로 가리지 않는다. */
export function diffText(before: string, after: string) {
	const old = before.split(/(\s+)/u);
	const next = after.split(/(\s+)/u);
	const min = Math.min(old.length, next.length);
	let head = 0;
	let tail = 0;
	while (head < min && old[head] === next[head]) head++;
	while (head + tail < min && old.at(-tail - 1) === next.at(-tail - 1)) tail++;
	const parts = (tokens: string[]) => [
		{ text: tokens.slice(0, head).join(''), changed: false },
		{ text: tokens.slice(head, tokens.length - tail).join(''), changed: true },
		{ text: tokens.slice(tokens.length - tail).join(''), changed: false }
	].filter((part) => part.text);
	return { beforeParts: parts(old), afterParts: parts(next) };
}

const labels = new Map(Object.entries({
	title: '제목', subtitle: '부제', caption: '설명', body: '본문', label: '이름', heading: '제목',
	description: '설명', question: '질문', answer: '답변', eyebrow: '머리말', lead: '도입', summary: '요약'
}));

export function compare(doc: Document, host: HTMLElement, item: NoteRequest, fields?: Record<string, string>) {
	const proposal = item.proposal;
	if (!proposal) return;
	function field(label: string, original: string, revised: string, screen = false) {
		const group = element(doc, 'section', 'nr-change');
		const heading = element(doc, 'h3', 'nr-diff-field', label);
		const now = element(doc, 'p', 'nr-original');
		if (screen && original) appendScreenText(now, original);
		else now.textContent = original || '내용 없음';
		const next = element(doc, 'p', 'nr-revised');
		const { afterParts } = diffText(original, revised);
		let start = 0;
		for (const part of afterParts) {
			const end = start + part.text.length;
			const target = part.changed ? element(doc, 'ins', '') : next;
			if (screen) appendScreenText(target, revised, start, end);
			else target.append(part.text);
			if (part.changed && target.hasChildNodes()) next.append(target);
			start = end;
		}
		if (!revised) next.textContent = '내용 삭제';
		group.append(heading, element(doc, 'span', '', '원본'), now, element(doc, 'strong', '', '수정안'), next);
		host.append(group);
	}
	if (proposal.note !== undefined) {
		field(item.field === 'notes' ? '슬라이드 노트' : '장면 노트', item.source, proposal.note);
	}
	for (const [key, value] of Object.entries(proposal.props ?? {})) {
		field('화면 · ' + (fields?.[key] ?? labels.get(key) ?? key), item.props[key] ?? '', value, true);
	}
	host.append(element(doc, 'p', 'nr-why', proposal.reason));
}
