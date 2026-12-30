/** 허브가 읽은 덱의 한 구간을 요청과 대조한다. 명령에는 덱을 저장하는 경로나 권한이 없다. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Accepted, NoteDraft, NoteProposal, NoteRequest, NoteTarget } from './command-note.wire.ts';
import type { NoteScenes, ReviewDeck } from './ports.ts';
import type { NoteRow } from './note-request-store.server.ts';

/** 같은 커밋의 파일에서 얻은 태그와 판독 결과다. */
export type NoteDeck = {
	tag: string; deck: ReviewDeck; scenes?: NoteScenes; screens?: ReturnType<typeof screenAt>[];
};

/** 장면 제목을 적지 않은 덱은 덱 제목으로 부른다. */
export function slideTitle(deck: ReviewDeck, index: number) {
	const title = deck.segments[index]?.props.title;
	const text = typeof title === 'string' && title.trim() ? title : deck.title;
	return text.length > 256 ? text.slice(0, 256).toWellFormed() : text;
}

/** 글 칸과 화면의 나머지 속성은 따로 대조한다. 파일을 다시 쓰며 키 순서만 바뀌어도 같은 화면이다. */
export function noteSignature(value: unknown) {
	const text = JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
		? Object.fromEntries(Object.keys(entry).sort().map((key) => [key, entry[key]])) : entry);
	return createHash('sha256').update(text).digest('hex');
}

/** 장면이 선언한 기존 글자 칸만 꺼낸다. 목록과 상자의 주소를 사용자 입력으로 해석하지 않는다. */
export function screenAt(row: ReviewDeck['segments'][number], scenes?: NoteScenes) {
	const fields = scenes?.scenes.find((meta) => meta.id === row.scene && meta.version === row.sceneVersion)?.fields;
	const props: Record<string, string> = {};
	const labels: Record<string, string> = {};
	const fixed = { ...row.props };
	const text = (key: string, value: unknown, label: string, nested = false) => {
		if (typeof value !== 'string' || value.startsWith('media:') || (nested && Object.hasOwn(row.props, key))) return false;
		props[key] = value;
		labels[key] = label;
		return true;
	};
	for (const [key, value] of Object.entries(row.props)) {
		if (!fields || !Object.hasOwn(fields, key) || ['__proto__', 'prototype', 'constructor'].includes(key)) continue;
		const field = fields[key];
		if (field.kind === 'text' && !/^[A-Za-z_$][A-Za-z0-9_$]*\[(0|[1-9]\d*)\](\.text)?$/.test(key) &&
			text(key, value, field.label ?? key)) fixed[key] = null;
		if (field.kind !== 'list' || !Array.isArray(value) || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) continue;
		const item = field.item;
		if (item?.kind === 'text') {
			fixed[key] = value.map((line, i) => text(key + '[' + i + ']', line, (item.label ?? key) + ' ' + (i + 1), true) ? null : line);
		} else if (key === 'boxes' && row.scene === 'free-layout' && item?.kind === 'variant' &&
			item.tag === 'kind' && item.cases?.text?.text?.kind === 'text') {
			fixed[key] = value.map((box, i) => {
				if (box && typeof box === 'object' && 'kind' in box && box.kind === 'text' &&
					text('boxes[' + i + '].text', box.text, '글 상자 ' + (i + 1), true)) return { ...box, text: null };
				return box;
			});
		}
	}
	const take = row.takes?.find((item) => item.use)?.id ?? row.take ?? row.id;
	return { props, labels, screen: noteSignature([row.scene, row.sceneVersion, row.seed, take, fixed]) };
}

/** 도착은 나눈 구간의 첫 진행도이고, 첫 멈춤점은 1이다. 저장 때와 똑같이 활성 버전만 읽는다. */
function sourceAt({ deck, scenes, screens }: NoteDeck, { segment, beat, field }: NoteTarget) {
	const row = deck.segments[segment];
	if (!row || beat > row.beats.length || (!beat && field === 'beatNotes')) return null;
	const progress = beat ? row.beats[beat - 1].at : row.range?.[0] ?? 0;
	const source = (field === 'notes' ? row.notes : row.beats[beat - 1].notes) ?? '';
	const { props, screen } = screens?.[segment] ?? screenAt(row, scenes);
	return { source, props, segmentId: row.id, anchor: { progress, screen } };
}

/** 글자 한가운데를 자르는 UTF-16 범위, 없는 정지 자리, 고칠 수 있는 칸이 없는 화면 요청을 거절한다. */
export function noteSource(current: NoteDeck, draft: NoteDraft) {
	const found = sourceAt(current, draft);
	if (!found || draft.end > found.source.length || !found.source.slice(draft.start, draft.end).isWellFormed() ||
		(draft.scope === 'screen' && !Object.keys(found.props).length)) return null;
	return { ...found, title: slideTitle(current.deck, draft.segment) };
}

/** 옛 기록에는 멈춤점 진행도가 없어 같은 파일에서만 번호를 믿을 수 있다. */
function locate(current: NoteDeck, { item, segmentId, anchor, saved }: NoteRow) {
	if (!anchor && (saved ?? item.tag) !== current.tag) return null;
	const segment = current.deck.segments.findIndex((row) => row.id === segmentId);
	const row = current.deck.segments[segment];
	if (!row || (!anchor && segment !== item.segment)) return null;
	const beat = anchor && item.beat ? row.beats.findIndex(({ at }) => at === anchor.progress) + 1 : item.beat;
	if (item.beat && !beat) return null;
	const found = sourceAt(current, { ...item, segment, beat });
	if (!found || anchor && anchor.progress !== found.anchor.progress) return null;
	return { segment, beat, ...found };
}

/** 옛 기록은 최초 판의 원문·기존 글 칸이 일치할 때만 진행도를 보충한다. 조회로 기록을 고치지 않는다. */
function legacyMatch({ item }: NoteRow, found: NonNullable<ReturnType<typeof locate>>) {
	return item.source === found.source && Object.entries(item.props).every(([key, value]) =>
		Object.hasOwn(found.props, key) && found.props[key] === value);
}

export function bindLegacy(row: NoteRow, current: NoteDeck) {
	if (row.anchor || row.saved || row.item.tag !== current.tag) return;
	const found = locate(current, row);
	if (found && legacyMatch(row, found)) {
		row.anchor = found.anchor;
		row.item.props = found.props;
	}
}

/** 순서와 덱 태그는 응답에만 갱신한다. 다른 구간의 편집은 이 요청의 판이나 답변 권한을 바꾸지 않는다. */
export function visible(row: NoteRow, current: NoteDeck): NoteRequest {
	const { item, segmentId, anchor, receipt } = row;
	const found = locate(current, row);
	if (!found) return { ...item, segmentId, progress: anchor?.progress, missing: true, stale: true };
	const { segment, beat, source, props } = found;
	// 진행도 기록이 없는 옛 답은 저장 뒤 확인할 수 없다. 같은 자리에서 새로 요청할 수만 있게 둔다.
	const stale = anchor ? anchor.screen !== found.anchor.screen || (receipt
		? receipt.target !== noteSignature([source, props]) : source !== item.source || !isDeepStrictEqual(props, item.props))
		: item.state === 'reply' || (item.state !== 'applied' && !legacyMatch(row, found));
	return { ...item, segmentId, progress: found.anchor.progress, segment, beat, stale, ...(!stale && { tag: current.tag }) };
}

/** 노트 전체가 공백이면 발표자 보기의 저장과 같이 그 칸을 지운다. */
const written = (text: string) => text.trim() ? text : '';

/** 선택이 있으면 그 부분만 치환한다. 허용한 기존 글 칸만 받으며 바뀐 값만 남긴다. */
export function proposalFor(item: NoteRequest, proposal: NoteProposal): NoteProposal | null {
	if (proposal.outcome) return proposal;
	if ((item.scope === 'screen' && proposal.note !== undefined) || (item.scope === 'note' && proposal.props !== undefined)) return null;
	const { source, start, end } = item;
	const keys = Object.entries(proposal.props ?? {});
	if (keys.some(([key, text]) => !Object.hasOwn(item.props, key) || text.startsWith('media:'))) return null;
	const props = keys.filter(([key, value]) => item.props[key] !== value);
	const note = proposal.note === undefined ? source :
		written(start === end ? proposal.note : source.slice(0, start) + proposal.note + source.slice(end));
	if (note === source && !props.length) return null;
	return {
		reason: proposal.reason, ...(proposal.context && { context: proposal.context }),
		...(note !== source && { note }), ...(props.length && { props: Object.fromEntries(props) })
	};
}

/** 승인한 전문은 교체 부분 밖을 그대로 두고, 화면에서는 제안받은 칸만 골라 고칠 수 있다. */
function acceptedFor(item: NoteRequest, choice: NoteDraft['scope'], accepted?: Accepted) {
	const { proposal, source, start, end } = item;
	if (!proposal || proposal.outcome) return null;
	const note = accepted ? accepted.note : choice === 'screen' ? undefined : proposal.note;
	const props = accepted ? accepted.props : choice === 'note' ? undefined : proposal.props;
	if ((choice !== 'screen') !== (note !== undefined) || (choice !== 'note') !== (props !== undefined)) return null;
	if (note !== undefined) {
		if (proposal.note === undefined || note === source || note !== written(note)) return null;
		const prefix = source.slice(0, start);
		const suffix = end ? source.slice(end) : '';
		if (note === '' ? !!(prefix + suffix).trim() :
			note.length < prefix.length + suffix.length || !note.startsWith(prefix) || !note.endsWith(suffix)) return null;
	}
	if (props && (!Object.keys(props).length || Object.entries(props).some(([key, value]) =>
		!Object.hasOwn(proposal.props ?? {}, key) || value === item.props[key] || value.startsWith('media:')))) return null;
	return { source: note ?? source, props: { ...item.props, ...props } };
}

/** 덱에 실제로 저장한 노트와 모든 화면 칸을 확인한 다음 재시도를 대조할 서명만 남긴다. */
export function appliedAt(current: NoteDeck, row: NoteRow, choice: NoteDraft['scope'], accepted?: Accepted) {
	const found = locate(current, row);
	const expected = acceptedFor(row.item, choice, accepted);
	if (!expected || !found || row.anchor?.screen !== found.anchor.screen ||
		found.source !== expected.source || !isDeepStrictEqual(found.props, expected.props)) return null;
	return { target: noteSignature([found.source, found.props]), ...(accepted && { accepted: noteSignature(accepted) }) };
}
