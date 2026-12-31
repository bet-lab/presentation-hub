/** 요청함에서만, 목록을 읽은 판의 등록 커밋과 해당 사용자가 직접 저장한 덱을 한꺼번에 읽는다. */
import { createHash } from 'node:crypto';
import { editorAccount, type EditorAccount } from '../../platform/editor-account.server.ts';
import { editorOf, forwarded, HUB_EMAIL, HUB_NAME } from '../../platform/editor.server.ts';
import { readBlobs, sizedBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes } from '../../platform/git.server.ts';
import type { Place } from './deck-history.server.ts';
import { DECK_ACTIONS } from './deck-history.wire.ts';
import { deckIdOf } from './deck-names.server.ts';
import { legacyAssignments } from './legacy-requesters.server.ts';
import type { DeckSavePorts, RequestPorts, RequestRow } from './ports.ts';
import { decode } from './write-request.server.ts';

const LOCAL = { id: 'local', name: '로컬 작성' };
const TRAILER = 'Hub-Inbox';
const HISTORY = 2048;
const RECENT = 30 * 86_400_000;
const CLOCK_SKEW = 5 * 60_000;
const SAVES = 32;
const MAX_BYTES = 16 * 1024 * 1024;

/** 실제 등록·본문 수정과 덱 PUT에만 붙인다. 이름만 받은 프록시와 허브가 대신 저장한 파일은 누구의 것으로도 추정하지 않는다. */
export function inboxTrailer(action: 'request' | 'edit' | 'save', headers: Headers, commonDir: string) {
	const id = forwarded(headers) ? editorAccount(headers, commonDir)?.id : 'local';
	// 매체 원본 이름도 본문에 들어간다. 비식별 저장에도 마지막 문단을 직접 써서 파일 이름을 표식으로 읽지 않게 한다.
	return '\n\n' + TRAILER + ': ' + action + ' ' + (id ?? 'unknown');
}

/** 목록을 읽을 때 고정한 판과 해당 저장소의 공용 관리 폴더다. */
type InboxPlace = Place & { commonDir: string };
/** 계정을 대조할 수 없는 옛 이름에만 표시 근거를 붙인다. */
type Requester = EditorAccount & { source?: 'git' | 'assigned' };
/** 같은 파일 이름이 다른 요청에 재사용됐는지 등록 당시의 원문으로 확인한다. */
type Registration = { row: RequestRow; oid: string; person: Requester | null };
type BodyEdit = { row: RequestRow; revision: Revision; before: string; after: string; person: EditorAccount | null };
/** 직접 저장으로 실제로 바뀐 일반 파일의 두 판이다. */
type Save = { deck: string; before: string; after: string };

type Change = { file: string; from?: string; kind: string; oldMode: string; mode: string; before: string; after: string };
/** 옛 이름을 읽을 수 있는 판은 허브가 저자 주소를 적고 표식은 전혀 남기지 않은 판이다. */
type Revision = {
	commit: string; bit: bigint; ancestors: bigint; hub: boolean; time: number; author: string; title: string;
	trailer: string; legacy: boolean; editor: EditorAccount | null; changes: Change[];
};
const regular = (mode: string) => mode === '100644' || mode === '100755';

/** 부모부터 읽는다. 합치기는 두 갈래를 잇는 데만 쓰고 어느 한 사람의 등록이나 저장으로 세지 않는다. */
async function history({ root, head }: Place) {
	const output = await gitBytes(root, [
		'log', '--max-count=' + HISTORY, '--date-order', '--reverse', '--no-diff-merges', '--raw', '--no-abbrev', '-M', '--no-ext-diff', '-z',
		'--no-show-signature', '--no-textconv', '--no-notes', '--no-color',
		'--format=%H%x00%P%x00%ct%x00%an%x00%ae%x00%cn%x00%ce%x00%s%x00%b%x00%(trailers:key=' + TRAILER + ',valueonly,separator=%x2C)', head, '--'
	]);
	if (output.length > MAX_BYTES) throw new Error('이력이 너무 큽니다.');
	const fields = new TextDecoder().decode(output).split('\0');
	const revisions: Revision[] = [];
	const seen = new Map<string, bigint>();
	for (let i = 0; i < fields.length - 1;) {
		const [commit, parents, time, author, address, committer, email, title, body, trailer] = fields.slice(i, i + 10);
		if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error('커밋을 읽지 못했습니다.');
		i += 10;
		// 커밋마다 한 비트다. 조회 범위 안에서 이 판까지 합쳐진 커밋을 Git에 다시 묻지 않고 가린다.
		const bit = 1n << BigInt(revisions.length);
		const ancestors = parents.split(' ').reduce((mask, parent) => mask | (seen.get(parent) ?? 0n), 0n);
		seen.set(commit, ancestors | bit);
		const hub = committer === HUB_NAME && email === HUB_EMAIL;
		// 빈 값이나 문단이 깨진 표식은 Git의 trailers 출력에서 빠질 수 있다.
		const legacy = hub && address === HUB_EMAIL && !trailer && !/Hub-Inbox/i.test(body);
		const changes: Change[] = [];
		while (fields[i]?.startsWith('\n:') || fields[i]?.startsWith(':')) {
			const [oldMode, mode, before, after, kind] = fields[i++].trimStart().slice(1).split(' ');
			const from = kind.startsWith('R') ? fields[i++] : undefined;
			const file = fields[i++];
			changes.push({ file, from, kind, oldMode, mode, before, after });
		}
		const editor = hub && address === HUB_EMAIL && body.trim() === TRAILER + ': ' + trailer
			? accountOf(author, trailer, 'edit') : null;
		revisions.push({ commit, bit, ancestors, hub, time: Number(time) * 1000, author, title, trailer, legacy, editor, changes });
	}
	return revisions;
}

/** 한 이름이 새 덱에 붙거나, 다른 이름으로 옮겨 가거나, 지워진 자리다. */
type Boundary = { revision: Revision; origin: string | null; deleted?: string };

/** deck-names와 같이 deck.json의 실제 이동만 잇는다. 이름이 같은 두 갈래가 서로 다른 덱을 들였으면 추정하지 않는다. */
function deckNamesAt(revisions: Revision[], rows: RequestRow[]) {
	const names = new Map<string, Boundary[]>();
	function record(deck: string, boundary: Boundary) {
		const changes = names.get(deck) ?? [];
		changes.push(boundary);
		names.set(deck, changes);
	}
	function latest(deck: string, ancestors: bigint): Pick<Boundary, 'origin' | 'deleted'> | null {
		const changes = names.get(deck) ?? [];
		let found: Boundary | undefined;
		for (let i = changes.length - 1; i >= 0; i--) {
			const change = changes[i];
			if (!(ancestors & change.revision.bit)) continue;
			if (!found) found = change;
			else if (!(found.revision.ancestors & change.revision.bit)) return null;
		}
		// 조회 범위 앞에서부터 쓰던 이름이다.
		return found ?? { origin: deck };
	}
	function originOf(deck: string, ancestors: bigint) {
		const last = latest(deck, ancestors);
		return last && !last.deleted ? last.origin : null;
	}
	for (const revision of revisions) {
		const { commit, ancestors, hub, title } = revision;
		for (const { file, from, kind, oldMode, mode, before, after } of revision.changes) {
			if (kind === 'M') continue;
			const old = from && deckIdOf(from);
			if (old) record(old, { revision, origin: null });
			const deck = deckIdOf(file);
			if (!deck) continue;
			if (kind === 'D' && regular(oldMode)) {
				record(deck, { revision, origin: originOf(deck, ancestors), deleted: before });
				continue;
			}
			// 새로 만든 덱은 같은 이름과 요청 파일까지 그대로 써도 앞 덱과 구별한다.
			let origin: string | null = commit + ':' + deck;
			if (!regular(mode)) origin = null;
			else if (old && regular(oldMode)) origin = originOf(old, ancestors);
			else if (kind === 'A' && hub && title === '덱 ' + deck + ' ' + DECK_ACTIONS.undelete) {
				const previous = latest(deck, ancestors);
				if (previous?.deleted === after) origin = previous.origin;
			}
			record(deck, { revision, origin });
		}
	}
	const tip = revisions.at(-1);
	const head = tip ? tip.ancestors | tip.bit : 0n;
	const current = new Map<string, string | null>();
	const decks = new Set(names.keys());
	for (const { deck } of rows) if (deck) decks.add(deck);
	for (const deck of decks) {
		const origin = originOf(deck, head);
		if (origin) current.set(origin, current.has(origin) ? null : deck);
	}
	return (deck: string, revision: Revision) => {
		const origin = originOf(deck, revision.ancestors | revision.bit);
		return origin && current.get(origin);
	};
}

/** 가장 최근 저장부터 덱마다 한 건씩 뽑는다. 같은 덱을 여러 번 자동 저장해도 다른 덱의 차례가 남는다. */
function recentSaves(saves: Save[]) {
	const rounds: Save[][] = [];
	const counts = new Map<string, number>();
	for (const save of saves) {
		const round = counts.get(save.deck) ?? 0;
		if (round >= SAVES) continue;
		(rounds[round] ??= []).push(save);
		counts.set(save.deck, round + 1);
	}
	return rounds.flat().slice(0, SAVES);
}

function accountOf(author: string, trailer: string, action: 'request' | 'edit'): EditorAccount | null {
	const match = /^(request|edit) (local|[0-9a-f]{64})$/.exec(trailer);
	if (!match || match[1] !== action) return null;
	const id = match[2];
	if (id === LOCAL.id) return LOCAL;
	const name = author === HUB_NAME ? HUB_NAME : editorOf(author);
	return name ? { id, name } : null;
}

/** 표식이 있으면 그 계정만 쓴다. 옛 이름은 두 출처를 통틀어 하나로 묶되 계정 식별값과 별개로 둔다. */
function requesterOf({ author, trailer, legacy, commit }: Revision, requestId: string, assigned: ReturnType<typeof legacyAssignments>): Requester | null {
	if (!legacy) return accountOf(author, trailer, 'request');
	const source = author === HUB_NAME ? 'assigned' : 'git';
	const raw = source === 'assigned' ? assigned(commit, requestId) : author;
	const name = raw && editorOf(raw)?.normalize('NFC');
	if (!name || name === HUB_NAME) return null;
	const id = 'legacy:' + createHash('sha256').update(name).digest('hex');
	return { id, name, source };
}

/** 등록 당시의 경로와 제목을 대조한다. 공용 저자의 옛 요청을 만난 경우에만 기기 지정을 읽는다. */
async function events(place: InboxPlace, rows: RequestRow[], viewer: EditorAccount | null) {
	const revisions = await history(place);
	const currentName = deckNamesAt(revisions, rows);
	const wanted = new Map(rows.filter((row) => row.request && row.id === row.request.id).map((row) => [row.file, row]));
	const active = new Set(rows.filter((row) => row.request && !row.issues.length).map((row) => row.deck));
	const registrations: Registration[] = [];
	const edits = new Map<string, BodyEdit | null>();
	const assigned = legacyAssignments(place.commonDir);
	const saves: Save[] = [];
	const now = Date.now();
	for (const revision of revisions.reverse()) {
		const { hub, time, title, trailer, changes } = revision;
		if (!hub) continue;
		const age = now - time;
		for (const { file, kind, oldMode, mode, before, after } of changes) {
			if (!regular(mode)) continue;
			if ((kind === 'A' || kind === 'M') && title.startsWith('요청 ')) {
				const match = /^decks\/([^/]+)(\/requests\/[^/]+\.json)$/.exec(file);
				const deck = match && currentName(match[1], revision);
				if (match && !deck) continue;
				const row = wanted.get(match ? 'decks/' + deck + match[2] : file);
				if (row?.id && kind === 'A' && (title === '요청 등록 ' + row.id || /^요청 [1-9]\d*개 등록$/.test(title))) {
					registrations.push({ row, oid: after, person: requesterOf(revision, row.id, assigned) });
				}
				if (row?.id && kind === 'M' && regular(oldMode) && title === '요청 글 수정 ' + row.id) {
					// 익명 수정도 앞 기록을 가린다. 두 갈래의 수정에 선후가 없으면 누구의 글인지 정하지 않는다.
					const latest = edits.get(row.file);
					if (latest === undefined) edits.set(row.file, { row, revision, before, after, person: revision.editor });
					else if (latest && !(latest.revision.ancestors & revision.bit)) edits.set(row.file, null);
				}
			}
			const then = deckIdOf(file);
			if (viewer && trailer === 'save ' + viewer.id && then && kind === 'M' && regular(oldMode) && before !== after &&
				age >= -CLOCK_SKEW && age <= RECENT && title.startsWith('덱 ' + then + ' ' + DECK_ACTIONS.save)) {
				const deck = currentName(then, revision);
				if (deck && active.has(deck)) saves.push({ deck, before, after });
			}
		}
	}
	const bodies = [...edits.values()].filter((edit): edit is BodyEdit => edit !== null && edit.person !== null);
	return { registrations, bodies, saves: recentSaves(saves) };
}

/** Git 출력과 비교에 쓸 원문을 제한한다. 모든 요청과 덱이 같은 크기 조회와 묶음 읽기를 쓴다. */
async function texts(root: string, names: string[]) {
	const blobs = await sizedBlobs(root, [...new Set(names)]);
	const texts = new Map<string, string>();
	let budget = MAX_BYTES;
	const allowed = blobs.filter(({ size }) => {
		if (size > 512 * 1024 || size > budget) return false;
		budget -= size;
		return true;
	});
	for await (const batch of readBlobs(root, allowed)) {
		for (const [{ oid }, bytes] of batch) {
			const text = decode(bytes);
			if (text !== null) texts.set(oid, text);
		}
	}
	return texts;
}

/** 글을 고치며 가리킨 번호를 일부 지울 수 있다. 대상의 나머지는 발급 당시와 같아야 한다. */
function original({ file, request }: RequestRow, sameRequest: RequestPorts['sameRequest'], text?: string) {
	if (!text || !request) return false;
	try {
		return sameRequest(file, JSON.parse(text), request);
	} catch {
		return false;
	}
}

/** 편집기와 같은 구간 차이만 사용한다. 설정이나 삭제만 바꿨으면 덱 수준에서만 일치한다. */
function recentEdits(saves: Save[], versions: Map<string, string>, difference?: DeckSavePorts['difference']) {
	const edits = new Map<string, Set<string>>();
	if (!difference) return edits;
	for (const { deck, before, after } of saves) {
		const old = versions.get(before);
		const next = versions.get(after);
		const delta = old && next && difference(old, next);
		if (!delta) continue;
		const ids = [...delta.added, ...delta.changed, ...delta.moved];
		if (!ids.length && !delta.settings.length && !delta.removed.length) continue;
		const known = edits.get(deck) ?? new Set<string>();
		for (const id of ids) known.add(id);
		edits.set(deck, known);
	}
	return edits;
}

/** 큐를 나온 뒤에만 읽는다. 이력이나 키가 없어도 저장한 요청의 목록과 진단은 그대로 제공한다. */
export async function requestInbox(
	place: InboxPlace | null, rows: RequestRow[], viewer: EditorAccount | null,
	{ sameRequest, matchesEdit }: Pick<RequestPorts, 'sameRequest' | 'matchesEdit'>, difference?: DeckSavePorts['difference']
) {
	const people = new Map<string, Requester | null>();
	const editors = new Map<string, EditorAccount>();
	let edits = new Map<string, Set<string>>();
	if (place && rows.length) {
		try {
			const { registrations, bodies, saves } = await events(place, rows, viewer);
			const versions = await texts(place.root, [
				...registrations.map(({ oid }) => oid), ...saves.flatMap((s) => [s.before, s.after]), ...bodies.flatMap((s) => [s.before, s.after])
			]);
			for (const { row, oid, person } of registrations) {
				if (!original(row, sameRequest, versions.get(oid))) continue;
				// 같은 원문을 재등록했거나 갈래마다 등록했다면 익명인 기록을 포함해 모두 일치해야 한다.
				const other = people.get(row.file);
				people.set(row.file, other === undefined || other?.id === person?.id ? person : null);
			}
			edits = recentEdits(saves, versions, difference);
			for (const { row, before, after, person } of bodies) {
				const old = versions.get(before), next = versions.get(after);
				const author = people.get(row.file);
				// 옛 요청의 작성자는 이름으로만 안다. 이름이 같으면 「내 요청」을 고를 때처럼 같은 사람으로 본다.
				if (!person || !row.request || person.id === author?.id ||
					(author?.source && author.name === person.name.normalize('NFC')) || !old || !next) continue;
				try {
					if (matchesEdit(row.file, JSON.parse(old), JSON.parse(next), row.request)) editors.set(row.file, person);
				} catch {
					// 과거 원문이 깨졌어도 다른 요청의 수정자는 확인한다.
				}
			}
		} catch {
			// 이력은 정렬 보조 정보다. 원문을 읽을 수 있을 때 이력 오류를 목록 오류로 바꾸지 않는다.
		}
	}
	return rows.map(({ file, request, deck, issues }) => {
		const lastEditor = editors.get(file);
		const details = { requester: people.get(file) ?? null, ...(lastEditor && { lastEditor }) };
		const known = deck && !issues.length && edits.get(deck);
		if (!known || !request) return details;
		const { target } = request;
		const slide = target && typeof target === 'object' && 'segment' in target && typeof target.segment === 'string' && known.has(target.segment);
		return { ...details, recentEdit: slide ? 'slide' : 'deck' };
	});
}
