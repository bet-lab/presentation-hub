/** 쓰기 큐에서 확인한 한 덱의 기록을 브라우저나 로컬 명령에 맞춰 읽고 바꾼다. */
import * as v from 'valibot';
import type { EditorAccount } from '../../platform/editor-account.server.ts';
import {
	AcceptedSchema, NoteDraftSchema, NoteIdSchema, NoteRequestSchema, type NoteDraft, type NoteRequest, type NoteRequestCommand
} from './command-note.wire.ts';
import type { NoteQueue, NoteRow } from './note-request-store.server.ts';
import { appliedAt, bindLegacy, noteSignature, noteSource, proposalFor, slideTitle, visible, type NoteDeck } from './note-request-target.server.ts';
import { refused, responseHeaders, stale } from './write-request.server.ts';

const Tag = v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/));
const Update = { id: NoteIdSchema, revision: v.pipe(v.number(), v.safeInteger(), v.minValue(1)) };
export const NoteInput = v.variant('action', [
	v.strictObject({ action: v.literal('send'), id: NoteIdSchema, tag: Tag, draft: NoteDraftSchema }),
	v.strictObject({ action: v.literal('edit'), ...Update, tag: Tag, draft: NoteDraftSchema }),
	v.strictObject({ action: v.literal('delete'), ...Update }),
	v.strictObject({ action: v.literal('release'), ...Update }),
	v.strictObject({ action: v.literal('dismiss'), ...Update }),
	v.strictObject({ action: v.literal('undo'), ...Update }),
	v.strictObject({
		action: v.literal('applied'), ...Update, tag: Tag, applied: v.picklist(['note', 'both', 'screen']), accepted: v.optional(AcceptedSchema)
	})
]);

/** 읽기는 명령 없이 목록만 가져온다. */
export type NoteAction = v.InferOutput<typeof NoteInput>;
/** 타인의 번호를 알더라도 요청의 존재나 상태를 알려 주지 않는다. */
const missing = () => refused(404, '노트 요청을 찾지 못했습니다.');
/** 같은 번호로 다른 요청을 보내거나 해당 판에서 허용하지 않은 상태 변경이다. */
const conflict = (code?: 'note-id-unavailable') => Response.json({
	message: '노트 요청의 상태를 다시 확인해 주세요.', code
}, { status: 409, headers: responseHeaders() });
/** 보관 한도에 닿아도 아직 처리하지 않은 요청은 남긴다. */
const full = () => refused(409, '노트 요청 보관 한도에 도달했습니다. 대기 중인 요청을 정리해 주세요.');

/** 처음 정한 구간과 멈춤점, 선택한 글과 연결한 원 요청은 수정할 수 없다. */
function sameTarget(item: NoteRequest, draft: NoteDraft) {
	return item.segment === draft.segment && item.beat === draft.beat && item.field === draft.field &&
		item.start === draft.start && item.end === draft.end && item.parent === draft.parent;
}

/** 목록에 보이는 행과 수정할 수 있는 행을 같은 필터로 고른다. */
export function presenterNotes(queue: NoteQueue, current: NoteDeck, viewer: EditorAccount, input: NoteAction | null, now: number) {
	const own = (row: NoteRow) => row.owner === viewer.id && !current.deck.excludedIds?.includes(row.segmentId);
	const list = () => Response.json({
		items: queue.rows.filter(own).map((row) => visible(row, current)),
		fields: current.screens?.map(({ labels }) => labels),
		titles: current.deck.segments.map((_, index) => slideTitle(current.deck, index))
	}, { headers: responseHeaders() });
	if (!input) return list();
	const { id } = input;
	const row = queue.rows.find((row) => own(row) && row.item.id === id &&
		(input.action !== 'send' || row.item.state !== 'deleted'));
	if (input.action === 'send') {
		if (row) return row.item.tag === input.tag && sameTarget(row.item, input.draft) &&
			row.item.scope === input.draft.scope && row.item.prompt === input.draft.prompt ? list() : conflict();
	} else {
		if (!row) return missing();
		if (input.action === 'applied' && row.item.state === 'applied' && row.item.revision === input.revision + 1 &&
			row.item.applied === input.applied && input.tag === row.saved &&
			row.receipt?.accepted === (input.accepted && noteSignature(input.accepted))) return list();
		if (row.item.revision !== input.revision) return stale();
	}
	if (input.action === 'send' || input.action === 'edit') {
		const { draft, tag } = input;
		if (current.tag !== tag) return stale();
		if (row) {
			const target = visible(row, current);
			if (target.stale) return stale();
			if (target.state !== 'pending' || !sameTarget(target, draft)) return conflict();
		} else if (draft.parent) {
			const parent = queue.rows.find((other) => own(other) && other.item.id === draft.parent);
			if (!parent || (parent.item.state !== 'reply' && parent.item.state !== 'applied')) return missing();
			const target = visible(parent, current);
			if (target.missing || target.segment !== draft.segment || target.beat !== draft.beat ||
				target.field !== draft.field || (target.end && !draft.end)) return conflict();
		}
		const found = noteSource(current, draft);
		if (!found) return refused(422, '슬라이드와 멈춤점, 선택한 글을 다시 확인해 주세요.');
		if (row) {
			bindLegacy(row, current);
			row.item.prompt = draft.prompt;
			row.item.scope = draft.scope;
			row.item.revision++;
		} else {
			const { segmentId, anchor, ...source } = found;
			const item: NoteRequest = { ...draft, ...source, id, tag, revision: 1, state: 'pending', author: viewer.name, stale: false };
			if (!v.is(NoteRequestSchema, item)) return refused(422, '노트의 글자와 선택 범위를 확인해 주세요.');
			// 삭제·만료와 타인의 번호를 구분하지 않는다. 다른 입력 오류도 번호 교체 사유가 아니다.
			if (queue.retired.includes(id) || queue.rows.some((row) => row.item.id === id)) return conflict('note-id-unavailable');
			queue.rows.push({ item, segmentId, anchor, owner: viewer.id, updated: now });
		}
	} else {
		if (!row) return missing();
		const { item } = row;
		if (input.action === 'applied') {
			if (item.state !== 'reply') return conflict();
			if (input.tag !== current.tag) return stale();
			const receipt = appliedAt(current, row, input.applied, input.accepted);
			if (!receipt) return stale();
			row.receipt = receipt;
			row.saved = input.tag;
			item.applied = input.applied;
			item.state = 'applied';
		} else if (input.action === 'dismiss') {
			if (item.state !== 'reply') return conflict();
			if (queue.rows.some((other) => other.item.parent === id)) return refused(409, '이어진 요청이 있어 이 답변을 닫을 수 없습니다.');
			return queue.save(id, true) ? list() : full();
		} else if (input.action === 'release') {
			if (item.state !== 'doing') return conflict();
			item.state = 'pending';
		} else if (input.action === 'undo') {
			if (item.state !== 'deleted') return conflict();
			delete row.until;
			item.state = 'pending';
		} else {
			if (item.state !== 'pending' && item.state !== 'doing') return conflict();
			row.until = now + 30_000;
			item.state = 'deleted';
		}
		item.revision++;
	}
	return queue.save(id) ? list() : full();
}

/** 로컬 에이전트는 대기 건 하나만 가져오고, 받은 판에 한 번만 제안한다. 덱은 변경하지 않는다. */
export function agentNote(queue: NoteQueue, current: NoteDeck, command: NoteRequestCommand) {
	const show = (item: NoteRequest | null) => Response.json({ item }, { headers: responseHeaders() });
	const row = queue.rows.find((one) => command.id ? one.item.id === command.id :
		one.item.state === 'pending' && !visible(one, current).stale);
	if (!row || current.deck.excludedIds?.includes(row.segmentId) || row.item.state === 'deleted') return command.id ? missing() : show(null);
	const { item } = row;
	const target = visible(row, current);
	if (command.action === 'show') return show(target);
	if (target.stale) return stale();
	if (command.action === 'reply') {
		if (command.revision !== item.revision) return stale();
		if (item.state !== 'doing') return conflict();
		const proposal = proposalFor(item, command.proposal);
		if (!proposal) return refused(422, '허용한 범위에서 실제로 바뀌는 노트나 화면 글을 제안해 주세요.');
		item.proposal = proposal;
		item.state = 'reply';
	} else {
		if (item.state !== 'pending') return conflict();
		if (command.action === 'peek') return show(target);
		item.state = 'doing';
	}
	bindLegacy(row, current);
	item.revision++;
	return queue.save(item.id) ? show(visible(row, current)) : full();
}
