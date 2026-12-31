import type { NoteDraft, NotePanelApi, NoteRequest } from './note-agent.client.ts';
import { inSource, readSavedDrafts } from './note-agent.wire.ts';

export type Spot = ReturnType<NotePanelApi['current']>;
type Position = Pick<Spot, 'segment' | 'beat' | 'segmentId' | 'progress'>;
export type Entry = {
	spot: Spot;
	draft: NoteDraft;
	editing?: NoteRequest;
	previous?: NoteRequest;
	needsSelection?: boolean;
};

export const scopes = { both: '노트와 필요한 화면 수정', note: '노트만', screen: '노트에 맞춰 화면만' };
const states = { pending: '대기 중', doing: '작업 중', reply: '답변', applied: '반영됨', deleted: '삭제됨' };

export const location = ({ segment, beat, missing }: Position & { missing?: boolean }, firstPage = 1) =>
	(missing ? '요청 당시 ' : '') + '슬라이드 ' + (segment + firstPage) + (beat ? ' · ' + (beat + 1) + '번째 장면' : '');

export function same(spot: Position, current: Spot) {
	return spot.segment === current.segment && spot.beat === current.beat &&
		(spot.segmentId === undefined || spot.segmentId === current.segmentId) &&
		(spot.progress === undefined || spot.progress === current.progress);
}

/** 구간 번호와 장면 번호는 안정된 식별값이 없는 옛 문서에서 이 창이 열린 동안만 쓴다. */
function position(spot: Position) {
	return spot.segmentId && spot.progress !== undefined ? { segmentId: spot.segmentId, progress: spot.progress }
		: { segmentId: spot.segment, progress: spot.beat };
}

function snapshot({ spot, draft, previous, editing, needsSelection }: Entry) {
	const { prompt, field, start, end, scope } = draft;
	if (!prompt.trim() && !end) return;
	if (previous && prompt === (editing || previous.stale ? previous.prompt : '') && scope === previous.scope &&
		start === (previous.stale ? 0 : previous.start) && end === (previous.stale ? 0 : previous.end)) return;
	return {
		...position(spot), ...(spot.tag && { tag: spot.tag }),
		prompt, field, start, end, scope, needsSelection: !!needsSelection,
		...(previous && { previous: { id: previous.id, revision: previous.revision, edit: !!editing, stale: previous.stale } })
	};
}

export type SavedDraft = NonNullable<ReturnType<typeof snapshot>>;
type Saved = { data: SavedDraft; source?: string };

function matches({ data }: Saved, spot: Position, item?: NoteRequest, edit = false) {
	const { segmentId, progress } = position(spot);
	if (data.segmentId !== segmentId || data.progress !== progress) return false;
	if (data.field === 'beatNotes' && !spot.beat) return false;
	if (!item) return !data.previous;
	return data.previous?.id === item.id && data.previous.revision === item.revision &&
		data.previous.edit === edit && data.field === item.field;
}

/** 열린 창에서는 실제 글을 견준다. 새로고침 뒤에는 원문을 보관하지 않으므로 같은 덱 판일 때만 선택을 믿는다. */
function sameSource({ data, source }: Saved, entry: Entry) {
	const text = entry.spot[data.field];
	return data.previous?.stale === entry.previous?.stale &&
		(source !== undefined ? source === text : !!data.tag && data.tag === entry.spot.tag) &&
		inSource({ ...entry.draft, field: data.field, start: data.start, end: data.end }, text);
}

const storageKey = (path: string) => 'ph-presenter:note-drafts:' + path;

export function sessionDrafts(win: Window, path: string) {
	try {
		return readSavedDrafts(win.sessionStorage.getItem(storageKey(path)));
	} catch {
		return [];
	}
}

/** 꺼내 쓴 초안도 전송·폐기 전에는 탭에 남긴다. 노트 원문과 요청·답변 객체는 저장하지 않는다. */
export function draftStore(win?: Window | null, path?: string) {
	let saved: Saved[] = win && path ? sessionDrafts(win, path).map(data => ({ data })) : [];
	let atRisk = false;
	function persist(active?: Entry) {
		const rows = saved.map(row => row.data);
		const current = active && snapshot(active);
		if (current) rows.push(current);
		atRisk = rows.some(row => row.prompt.trim());
		if (!win || !path) return;
		try {
			const stable = rows.filter(row => typeof row.segmentId === 'string');
			if (stable.length) win.sessionStorage.setItem(storageKey(path), JSON.stringify(stable));
			else win.sessionStorage.removeItem(storageKey(path));
			atRisk = rows.some(row => typeof row.segmentId !== 'string' && row.prompt.trim());
		} catch {
			// 할당량을 넘겨도 창 안의 초안은 그대로 두고 떠나기 전에 경고한다.
		}
	}
	return {
		persist,
		atRisk: () => atRisk,
		has(spot: Spot) {
			return saved.some(row => matches(row, spot));
		},
		/** 원래 자리나 이전 요청을 확인할 수 없는 글은 새 요청에 붙이지 않고 읽기 전용으로 꺼낸다. */
		detached(api: NotePanelApi) {
			return saved.filter(row => {
				const { segmentId, progress, previous, prompt } = row.data;
				if (!prompt.trim()) return false;
				if (typeof segmentId === 'string' && api.hasStop?.(segmentId, progress) === false) return true;
				if (!previous) return false;
				const item = api.list().find(item => item.id === previous.id);
				if (!api.ready() || api.error() || !item || item.unconfirmed || missingTarget(item) ||
					!matches(row, item, item, previous.edit)) return true;
				if (previous.edit) return item.state !== 'pending' || item.stale;
				return item.state !== 'reply' || !item.proposal ||
					(item.stale && !!item.end && same(item, api.current()) && !api.current()[item.field].trim());
			}).map(row => row.data);
		},
		discard(data: SavedDraft) {
			saved = saved.filter(row => row.data !== data);
			persist();
		},
		keep(entry: Entry) {
			const data = snapshot(entry);
			if (data) {
				saved = saved.filter(row => row.data.prompt.trim() || !matches(row, entry.spot, entry.previous, !!entry.editing));
				saved.push({ data, source: entry.spot[data.field] });
			}
			persist();
		},
		take(entry: Entry) {
			const { spot, previous, draft } = entry;
			const index = saved.findLastIndex(row => matches(row, spot, previous, !!entry.editing) &&
				(!!previous || !draft.end || (row.data.field === draft.field && row.data.start === draft.start &&
					row.data.end === draft.end && sameSource(row, entry))));
			const last = saved[index];
			if (!last) return entry;
			saved.splice(index, 1);
			const { data } = last;
			// 수정은 현재 대기 요청의 고정된 구절만 허용한다.
			if (entry.editing) return { ...entry, draft: { ...draft, prompt: data.prompt, scope: data.scope } };
			const changed = !sameSource(last, entry);
			return {
				...entry, needsSelection: !!entry.needsSelection || !!(data.end && changed) || data.needsSelection,
				draft: {
					...draft, field: data.field, scope: data.scope, prompt: data.prompt,
					start: changed ? 0 : data.start, end: changed ? 0 : data.end
				}
			};
		}
	};
}

/** 원본이 바뀌면 옛 장 번호만으로는 후속 요청을 이어 갈 수 없다. */
export function missingTarget(item: NoteRequest) {
	return item.missing || (item.stale && (!item.segmentId || item.progress === undefined));
}

/** 장면을 옮긴 뒤에는 이미 마친 이동 안내를 거둔다. */
export function reviewIssue(item: NoteRequest, current: Spot) {
	if (item.unconfirmed || item.state === 'deleted') return '';
	if (missingTarget(item)) return '요청한 장면을 찾을 수 없습니다. 현재 장면에서 새 요청을 작성하세요.';
	if (!item.stale || item.state === 'applied') return '';
	if (item.state !== 'reply') return '요청 후 원본이 바뀌어 작업을 이어갈 수 없습니다. 현재 장면에서 새 요청을 작성하세요.';
	if (!same(item, current)) return '요청 후 원본이 바뀌었습니다. 이 장면 보기로 이동해 현재 노트를 먼저 확인하세요.';
	return '요청 후 원본이 바뀌었습니다. 현재 노트를 확인하고 다시 요청하세요.';
}

/** 저장 확인을 잃은 답, 원문을 다시 봐야 하는 답을 새 답변 수에 섞지 않는다. */
export function status(item: NoteRequest) {
	if (item.unconfirmed) return '반영 확인 중';
	if (item.state === 'applied' || item.state === 'deleted') return states[item.state];
	if (missingTarget(item)) return '장면 없음';
	if (item.stale) return '원문 확인 필요';
	if (item.proposal?.outcome === 'question') return '확인 질문';
	if (item.proposal?.outcome === 'unchanged') return '변경 없이 답변';
	return states[item.state];
}

const available = (item: NoteRequest) => item.state === 'reply' && !item.stale && !item.missing && !item.unconfirmed;

export function inboxStatus(items: readonly NoteRequest[]) {
	const answers = items.filter(available).length;
	const single = items.length === 1 && items[0];
	const label = answers ? '답변 ' + answers : single ? status(single) :
		items.some(item => item.unconfirmed) ? '반영 확인 중' : '요청 ' + items.length + '건';
	return { label, ready: answers > 0 };
}

/** 확인할 답은 현재 장부터, 같은 우선순위에서는 서버 순서를 유지한다. */
export function ordered(items: readonly NoteRequest[], current: Spot) {
	const rank = (item: NoteRequest) => {
		if (item.unconfirmed) return 0;
		if (item.state === 'applied' || item.state === 'deleted') return 6;
		if (item.stale || item.missing) return 5;
		const here = same(item, current);
		return (available(item) ? 1 : 3) + (here ? 0 : 1);
	};
	return items.toSorted((a, b) => rank(a) - rank(b));
}

/** 원문이 그대로여도 다른 장의 저장으로 위치와 판이 달라질 수 있다. */
export function changed(item: NoteRequest, old?: NoteRequest) {
	return item.id !== old?.id || item.revision !== old.revision || item.stale !== old.stale ||
		item.unconfirmed !== old.unconfirmed || item.missing !== old.missing || item.state !== old.state ||
		item.segment !== old.segment || item.beat !== old.beat || item.tag !== old.tag;
}
