/** 덱을 바꾼 커밋의 목록을 사람이 읽는 판으로 묶는다. 커밋 제목은 저장하는 쪽과 여기서 같은 말을 쓴다. */

export type VersionKind =
	'save' | 'restore' | 'files' | 'create' | 'copy' | 'move' | 'unmove' | 'rename' | 'delete' | 'undelete' | 'merge' | 'other';
/** takes는 changed 가운데 버전이 달라진 구간이고, look은 화면에 보이는 모습도 달라졌는지다. 버전이 달라지지 않았으면 두지 않는다. */
export type DeckDifference = {
	added: string[]; removed: string[]; changed: string[]; moved: string[]; settings: string[]; takes?: { id: string; look: boolean }[];
};
export type DeckVersionJson = {
	/** 묶음의 마지막 커밋과 그 판의 태그다. 덱이 없는 판의 태그는 빈 글이다. */
	commit: string; tag: string;
	/** 마지막과 처음 저장의 때(ms)와 저장 횟수다. */
	at: number; from: number; count: number;
	/** 저장한 사람이다. 허브가 스스로 했거나 누구인지 남지 않은 저장이면 null이다. */
	by: string | null;
	kind: VersionKind;
	/** 묶음이 시작하기 전의 판과 견준 것이다. 어느 쪽이든 덱으로 읽을 수 없으면 null이다. */
	difference: DeckDifference | null;
};
export type DeckHistoryJson = { versions: DeckVersionJson[]; more: string | null };

/** 제목의 「덱 <id>」 뒤에 오는 말이다. 이동은 그 앞에 구간의 수를 적는다. */
export const DECK_ACTIONS = {
	save: '저장', create: '생성', copy: '복제', move: '이동', unmove: '이동 되돌리기', rename: '이름 바꾸기',
	delete: '삭제', undelete: '삭제 되돌리기'
} as const;
/** 저장의 괄호 안에 적힌 연산 가운데 지난 판으로 되돌린 것이다. */
const RESTORES = new Set(['restoreDeck', 'restoreSegment']);
export const FILES_TITLE = '실험 작업 사본 저장';
/** 매체를 더하거나 버리는 실험을 보관할 때도 저장하지 않은 덱의 편집을 함께 담는다. */
export const MEDIA_TITLE = '매체 추가';
export const KEPT_TITLE = '실험 작업 사본 보관';
const FILE_TITLES = new Set([FILES_TITLE, MEDIA_TITLE, KEPT_TITLE]);

/**
 * 덱 파일을 바꾼 커밋 하나다. parent는 이 덱을 바꾼 바로 앞 커밋이고, 처음 커밋과 합치기에서는 어느 커밋의 이름도 아니다. before와
 * after는 앞 판과 이 커밋의 원문 이름이고, 덱이 없으면 null이다. 합치기의 앞 판은 버린 쪽이고, 양쪽 모두와 다르면 첫 부모다.
 * former는 그때 덱이 쓰던 이름이고, 지금 이름과 같으면 두지 않는다.
 */
export type DeckSave = {
	commit: string; parent: string; at: number; by: string | null; title: string; merge: boolean; before: string | null; after: string | null;
	former?: string;
};
type Text = { tag: string; text: string | null };

const PAGE = 30;
const GAP = 10 * 60_000;
const ALONE = new Set<VersionKind>(['restore', 'move', 'unmove', 'rename', 'delete', 'undelete', 'merge']);

export function saveKind({ title, merge }: Pick<DeckSave, 'title' | 'merge'>): VersionKind {
	if (merge) return 'merge';
	if (FILE_TITLES.has(title)) return 'files';
	const [, action, note = ''] = /^덱 [a-z0-9-]+ (?:구간 \d+개 )?(.+?)(?: \((.*)\))?$/.exec(title) ?? [];
	// 되돌린 것과 그 앞에 고친 것을 한 묶음으로 만들면, 되돌려 없앤 내용이 목록에서 사라진다.
	if (action === DECK_ACTIONS.save && note.split(', ').some((op) => RESTORES.has(op.replace(/ ×\d+$/, '')))) return 'restore';
	for (const kind of ['save', 'create', 'copy', 'move', 'unmove', 'rename', 'delete', 'undelete'] as const) {
		if (DECK_ACTIONS[kind] === action) return kind;
	}
	return 'other';
}

/**
 * 새것부터 받아 그대로 묶는다. 두 사람이 이어서 저장하면 나누어 저마다의 이름을 보인다. 나란히 간 브랜치의 저장은 원문이 같아도 바로 앞
 * 커밋이 아니므로 묶지 않는다.
 */
function grouped(saves: readonly DeckSave[]) {
	const groups: { kind: VersionKind; saves: DeckSave[] }[] = [];
	for (const save of saves) {
		const kind = saveKind(save);
		const group = groups.at(-1);
		const next = group?.saves.at(-1);
		// 기기의 시계를 되돌리면 뒤 저장의 때가 앞설 수 있다.
		if (group && next && group.kind === kind && next.by === save.by && !ALONE.has(kind) && Math.abs(next.at - save.at) <= GAP &&
			next.after !== null && save.after !== null && next.parent === save.commit) group.saves.push(save);
		else groups.push({ kind, saves: [save] });
	}
	return groups;
}

/** before까지 보인 뒤의 판을 한 번에 보일 만큼 준다. before가 이 목록에 없으면 null이다. 원문은 보일 묶음의 것만 읽는다. */
export async function versionPage(
	saves: readonly DeckSave[], before: string | undefined,
	read: (names: readonly string[]) => Promise<ReadonlyMap<string, Text>>,
	difference: (before: string | null, after: string) => DeckDifference | null
): Promise<DeckHistoryJson | null> {
	const shown = before === undefined ? -1 : saves.findIndex(({ commit }) => commit === before);
	if (before !== undefined && shown < 0) return null;
	const groups = grouped(saves.slice(shown + 1));
	const versions: DeckVersionJson[] = [];
	let more = '';
	for (let start = 0; start < groups.length; start += PAGE + 1) {
		const batch = groups.slice(start, start + PAGE + 1).map(({ kind, saves }) => ({ kind, saves, last: saves[0], first: saves[saves.length - 1] }));
		const names = batch.flatMap(({ last, first }) => [last.after, first.before]).filter((name) => name !== null);
		const texts = await read([...new Set(names)]);
		const textOf = (name: string | null) => name === null ? null : texts.get(name)?.text ?? null;
		for (const { kind, saves, last, first } of batch) {
			const now = textOf(last.after);
			const old = textOf(first.before);
			const found = now === null || (first.before !== null && old === null) ? null : difference(old, now);
			// 고쳤다가 곧 되돌린 묶음은 그 앞의 판이 곧 이 판이다. 견줌이 보지 않는 칸만 달라진 판은 남긴다.
			if (first.before !== null && first.before === last.after) continue;
			if (versions.length === PAGE) return { versions, more };
			more = first.commit;
			versions.push({
				commit: last.commit, tag: last.after === null ? '' : texts.get(last.after)?.tag ?? '',
				at: last.at, from: Math.min(first.at, last.at), count: saves.length, by: last.by, kind, difference: found
			});
		}
	}
	return { versions, more: null };
}
