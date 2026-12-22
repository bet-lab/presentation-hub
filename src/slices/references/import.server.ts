/** 고정한 라이브러리 한 판에서 단방향 가져오기를 준비한다. 적용·커밋과 중단 복구는 수집 명령이 맡는다. */
import { createHash } from 'node:crypto';
import { originalFolders, projectMarks, readSourceRows } from './import-files.server.ts';
import { importMedia, type ImportedMedia, type PrepareImportMedia } from './import-media.server.ts';
import { firstMarks, selectImports, type BoardMarks, type ImportedRow } from './import.wire.ts';
import { readItems, type LibraryItemJson } from './item.wire.ts';
import { reasonBook, type ReasonsJson } from './reasons.wire.ts';

/** repo와 state는 작업 사본 기준으로 풀어 준다. localOrigin은 합성 시험에서만 주입한다. */
export type ReferenceImportOptions = { repo: string; state: string; set?: string; item?: string; localOrigin?: string };
/** 이미 검증된 같은 판의 항목과 묶음만 교체할 수 있다. */
type PriorSet = {
	id: string; created: { at: string; how: string }; members: { item: string; note?: string; piece?: string }[];
};
type Library = { items: LibraryItemJson[]; sets: PriorSet[]; reasons: ReasonsJson };

/** 표시 이름이나 선택 범위가 바뀌어도 같은 프로젝트와 키에 같은 이름을 쓴다. 합성할 때 경계가 사라지지 않는다. */
function slug(project: string, key: string) {
	const hash = createHash('sha256').update(JSON.stringify([project, key])).digest('hex');
	const label = (project + '-' + key).slice(0, 128).replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
	return 'refs-' + label + '-' + hash.slice(0, 16);
}

/** 원본의 markKey가 같은 이름의 효과와 사이트를 구별한다. */
function itemId(row: ImportedRow) {
	return row.entry.kind + '-' + slug(row.project, row.markKey);
}

/** 제목과 캡처 설명을 판정 메모에서 분리하고 원본의 노트 차례를 보존한다. */
function notesOf({ entry }: ImportedRow) {
	const lines = entry.kind === 'effect' ? [entry.title, entry.what, entry.use] : [
		entry.code, ...Object.entries(entry.notes).map(([name, text]) => name + ' · ' + text), entry.aside
	];
	return [...lines, entry.media.clipCaption, ...(entry.media.stills ?? []).map((s) => s.caption)].filter(Boolean).join('\n');
}

/** 기존 사람 판정은 빈 칸도 그대로 둔다. 출처·수집 시각·태그·이용 조건은 최초 수집 때 정한다. */
function makeItem(
	row: ImportedRow, media: ImportedMedia, previous: LibraryItemJson | undefined,
	marks: LibraryItemJson['marks'], at: string
) {
	const { project, entry, source, markKey } = row;
	const origin = '웹페이지 제작 허브 ' + project + '/' + markKey + ' · ';
	if (previous && (!previous.collected.how.startsWith(origin) || previous.kind !== entry.kind)) {
		throw new Error('같은 이름으로 저장된 다른 항목을 덮어쓸 수 없습니다.');
	}
	const rights = /^https?:\/\//i.test(entry.media.dir)
		? '외부 서버에서 받은 매체입니다. 이용 조건 모름. 재사용 전 제공처의 조건을 확인하세요.'
		: '원본 녹화와 캡처의 이용 조건 모름. 재사용 전 확인하세요.';
	const how = [origin + entry.name, source.id, source.date, row.original && '원래 항목 ' + row.original].filter(Boolean).join(' · ');
	const base = previous ?? {
		v: 1, id: itemId(row), kind: entry.kind, tags: [project],
		collected: { at, how },
		rights: { note: rights }, ...(marks && { marks })
	};
	const detail = previous?.kind === 'site' || previous?.kind === 'effect' ? previous.detail : undefined;
	const other = { ...detail };
	delete other.recording;
	delete other.captures;
	const content = entry.kind === 'site' ? {
		...(entry.fonts && { fonts: entry.fonts }), ...(entry.palette && { colors: entry.palette })
	} : { action: entry.what, use: entry.use };
	return {
		...base, title: entry.name, url: entry.url, notes: notesOf(row),
		media: [...media.captures, ...(media.recording ? [media.recording] : [])],
		detail: { ...(previous ? other : content), ...media }
	};
}

/** 원본에서 한 항목은 한 구역에만 속한다. */
function sourceMember(row: ImportedRow) {
	const heading = row.set.sections?.[row.heading];
	const note = heading && [heading.name, heading.note].filter(Boolean).join(' · ');
	return { item: itemId(row), ...(note && { note }) };
}

/** --item은 원본 한 줄을 고른다. 같은 항목이 이미 여러 자리에 있으면 어느 자리의 메모인지 특정할 수 없다. */
function partialMembers(group: ImportedRow[], index: number, previous: PriorSet['members']) {
	const selected = sourceMember(group[index]);
	const others = previous.filter((member) => member.item !== selected.item);
	if (previous.length - others.length > 1) return previous;

	// 각 항목의 첫 자리로 원본 순서를 맞추되, 이미 순서에 맞으면 사이에 낀 다른 자리도 옮기지 않는다.
	const order = new Map(group.map((row, i) => [itemId(row), i]));
	let slot = previous.findIndex((member) => member.item === selected.item);
	if (slot < 0) slot = others.length;
	for (const [i, member] of others.entries()) {
		const rank = order.get(member.item);
		if (rank === undefined) continue;
		if (rank > index) {
			slot = Math.min(slot, i);
			break;
		}
		slot = Math.max(slot, i + 1);
		order.delete(member.item);
	}
	others.splice(slot, 0, selected);
	return others;
}

/** 묶음을 통째로 고른 때에만 지금 원본의 모든 자리로 교체한다. */
function makeSets(rows: ImportedRow[], selection: ImportedRow[], existing: PriorSet[], at: string, partial: boolean) {
	const chosen = new Set(selection);
	const groups = new Map<string, ImportedRow[]>();
	for (const row of rows) {
		const id = slug(row.project, row.set.id);
		const group = groups.get(id) ?? [];
		group.push(row);
		groups.set(id, group);
	}
	const files = [];
	for (const [id, group] of groups) {
		const index = group.findIndex((row) => chosen.has(row));
		if (index < 0) continue;
		const { set, project } = group[0];
		const how = '웹페이지 제작 허브 ' + project + '/' + set.id;
		const previous = existing.find((s) => s.id === id);
		if (previous && previous.created.how !== how) throw new Error('다른 묶음을 덮어쓸 수 없습니다.');
		// 묶음 독자가 돌려준 자리도 첫 수집과 같은 열쇠 순서로 쓴다.
		const members = partial
			? partialMembers(group, index, previous?.members ?? []).map(({ item, piece, note }) => ({ item, piece, note }))
			: group.map(sourceMember);
		const value = { v: 1, id, name: set.name, about: set.about ?? [], members, created: previous?.created ?? { at, how } };
		files.push(planned('library/sets/' + id + '.json', value, !!previous));
	}
	return files;
}

/** 원본이 이미 있을 때만 수집 명령에 교체를 요청한다. */
function planned(path: string, value: unknown, replace: boolean) {
	return { path, text: JSON.stringify(value, null, '\t') + '\n', ...(replace && { replace: true }) };
}

/** 실패하면 부분 파일을 돌려주지 않는다. 프로젝트마다 한 번 읽은 판정은 새 항목에만 쓴다. */
export async function planReferenceImport(options: ReferenceImportOptions, library: Library, prepare: PrepareImportMedia) {
	const { app, boards, library: source } = originalFolders(options.repo, options.state);
	const rows = readSourceRows(source);
	const selection = selectImports(rows, options);
	const previous = new Map(library.items.map((item) => [item.id, item]));
	const at = new Date().toISOString();
	const sets = makeSets(rows, selection, library.sets, at, options.item !== undefined);
	const states = new Map<string, BoardMarks>();
	for (const row of selection) {
		if (!previous.has(itemId(row)) && !states.has(row.project)) states.set(row.project, projectMarks(boards, row.project, app));
	}
	const { byRow, media } = await importMedia(app, selection, options, prepare);
	const items = selection.map((row) => {
		const id = itemId(row);
		const old = previous.get(id);
		const marks = old ? undefined : firstMarks(states.get(row.project)?.[row.markKey], library.reasons);
		const sources = byRow.get(row);
		if (!sources) throw new Error('참고의 매체가 빠졌습니다.');
		const raw = makeItem(row, sources, old, marks, at);
		return { file: 'library/items/' + id + '.json', raw };
	});
	const parsed = readItems(items, reasonBook(library.reasons));
	if (!parsed.ok) throw new Error('가져올 참고 항목의 형식을 확인하세요. ' + parsed.issues[0].path);
	const files = parsed.value.map((item, i) => planned(items[i].file, item, previous.has(item.id)));
	return { files: [...files, ...sets], media };
}
