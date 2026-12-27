/** 덱 하나의 이력을 커밋에서 읽는다. 작업 트리와 인덱스는 보지 않는다. */
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { readBlobs, sizedBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { versionPage, type DeckSave } from './deck-history.wire.ts';
import { bytesWithDeckId, deckNames, madeAfter, renamedDeck } from './deck-names.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { inHistory } from './objects.server.ts';
import type { DeckSavePorts } from './ports.ts';
import { unavailable, type ResourceAccess } from './resource-access.server.ts';
import { decode, fileTag, refused, responseHeaders } from './write-request.server.ts';
import { ObjectName } from './write.values.ts';

/** 작업 공간의 폴더와 그때의 HEAD다. 커밋은 바뀌지 않으므로 이 뒤의 읽기는 저장과 겹쳐도 된다. */
export type Place = { root: string; head: string };

const LOG = [
	'log', '--raw', '--no-abbrev', '--no-renames', '-z', '--format=%H%x00%P%x00%ct%x00%s',
	// 합치기는 덱이 달라진 부모마다 한 번씩 나온다.
	'--diff-merges=separate'
];
/**
 * 양쪽의 저장을 모두 보인다. 합치기는 양쪽이 저마다 고친 덱을 합친 것만 남는다. 그래서 충돌에서 한쪽을 버린 합치기도 보이고, 맨 위의
 * 판이 늘 지금의 덱이다. 같은 초에 저장해도 부모가 자식보다 먼저 오지 않는다.
 */
const WHOLE = ['--simplify-merges', '--date-order'];

/** 일반 파일이 아닌 deck.json은 덱이 아니다. */
const fileOf = (mode: string, oid: string) => mode === '100644' || mode === '100755' ? oid : null;

/** 이 덱 파일을 바꾼 커밋을 새것부터 준다. 합치기는 덱이 다른 부모마다 하나씩이다. */
async function deckRows(root: string, from: string, id: string, walk: readonly string[]): Promise<Omit<DeckSave, 'merge'>[]> {
	const file = 'decks/' + id + '/deck.json';
	const output = await gitBytes(root, [...LOG, ...walk, from, '--', file]);
	// 커밋 제목은 허브 밖에서 온 글이라 UTF-8이 아닐 수 있다.
	const rows = new TextDecoder().decode(output)
		.matchAll(/([0-9a-f]{40,64})\0([0-9a-f ]*)\0(\d+)\0([^\0]*)\0((?:[\0\n]*:[^\0]+\0[^\0]+\0)*)/g);
	return [...rows].flatMap(([, commit, parent, time, title, files]) => {
		// deck.json이 폴더이면 그 안의 파일이 온다. 덱 파일의 줄만 읽는다.
		const [raw] = [...files.matchAll(/:([^\0]+)\0([^\0]+)\0/g)].filter(([, , path]) => path === file);
		if (!raw) return [];
		const [mode, nextMode, oid, next] = raw[1].split(' ');
		return [{ commit, parent, at: Number(time) * 1000, title, before: fileOf(mode, oid), after: fileOf(nextMode, next) }];
	});
}

/**
 * 이름을 바꾼 덱은 옛 이름의 이력을 이어 준다. 다른 기기나 실험이 그동안 옛 이름으로 저장하고 합친 것도 든다. 이름을 바꾼 뒤에 옛 이름으로 새로
 * 만든 덱은 들지 않는다.
 */
async function allRows(place: Place, id: string): Promise<Omit<DeckSave, 'merge'>[]> {
	const names = await deckNames(place, id);
	const walks = await Promise.all(names.map(({ id: name, renamed }) =>
		deckRows(place.root, place.head, name, [...WHOLE, ...(renamed ? ['^' + renamed.parent] : [])])));
	if (names.length === 1) return walks[0];
	const [order, ...later] = await Promise.all([
		gitText(place.root, ['rev-list', '--date-order', place.head]), ...names.map(({ left }) => left === null ? null : madeAfter(place, left))
	]);
	const at = new Map(order.split('\n').map((commit, i) => [commit, i]));
	return names.flatMap(({ id: name, left }, i) => {
		// 새 이름이 처음 나온 커밋의 앞 판은 같은 커밋에서 사라진 옛 이름의 덱이다. 이름을 바꾼 쪽을 합친 커밋도 그렇다.
		const gone = new Map((walks[i + 1] ?? []).flatMap(({ commit, before, after }) => after === null ? [[commit, before] as const] : []));
		return walks[i].filter(({ commit }) => commit !== left && !later[i]?.has(commit)).map((row) => ({
			...row, before: row.before ?? gone.get(row.commit) ?? null, ...(name !== id && { former: name })
		}));
	}).sort((a, b) => (at.get(a.commit) ?? 0) - (at.get(b.commit) ?? 0));
}

export async function deckSaves(place: Place, id: string): Promise<DeckSave[]> {
	const [rows, names] = await Promise.all([
		allRows(place, id),
		// 줄인 이력에는 덱을 바꾸지 않은 쪽의 부모가 빠져 있다. 합치기인지는 줄이지 않은 이력에서 본다.
		gitText(place.root, ['rev-list', '--merges', place.head])
	]);
	const merges = new Set(names.split('\n'));
	const saves = new Map<string, DeckSave>();
	for (const row of rows) {
		const known = saves.get(row.commit);
		// 양쪽 부모와 모두 다른 합치기는 첫 부모와 견준다. 그쪽과 실행 권한만 다르면 버린 쪽과 견준다.
		if (!known || known.before === known.after) saves.set(row.commit, { ...row, merge: merges.has(row.commit) });
	}
	return [...saves.values()];
}

/** 같은 원문을 두 번 읽지 않는다. UTF-8이 아닌 원문은 태그만 있다. */
export async function textsOf(root: string, names: readonly string[]) {
	const texts = new Map<string, { tag: string; text: string | null }>();
	for await (const batch of readBlobs(root, await sizedBlobs(root, names))) {
		for (const [{ oid }, bytes] of batch) texts.set(oid, { tag: fileTag(bytes), text: decode(bytes) });
	}
	return texts;
}

/** Git 저장소가 아닌 내용 폴더에는 이력이 없다. */
export async function placeOf(root: string): Promise<Place | null> {
	if (!lstatSync(join(root, '.git'), { throwIfNoEntry: false })) return null;
	return { root, head: await gitText(root, ['rev-parse', '--verify', 'HEAD^{commit}']) };
}

/** 이 커밋에서 이 덱이 쓰고 있었을 옛 이름이다. 이름을 바꾼 뒤에 옛 이름으로 새로 만든 덱은 이 덱이 아니다. */
async function formerNames(place: Place, id: string, commit: string): Promise<string[]> {
	const names = (await deckNames(place, id)).slice(1);
	const later = await Promise.all(names.map(async ({ left }) => left === null || left === commit || (await madeAfter(place, left)).has(commit)));
	return names.flatMap(({ id: name }, i) => later[i] ? [] : name);
}

/** 이 커밋의 파일에서 덱을 읽는다. 이름을 바꾸기 전의 커밋이면 그때의 덱을 지금 이름으로 준다. 커밋은 place의 이력에 있어야 한다. */
export async function deckAt(place: Place, id: string, commit: string): Promise<Buffer | null> {
	const read = (name: string) => gitBytes(place.root, ['cat-file', 'blob', `${commit}:decks/${name}/deck.json`]).catch(() => null);
	const bytes = await read(id);
	if (bytes) return bytes;
	for (const former of await formerNames(place, id, commit)) {
		const old = await read(former);
		if (old) return bytesWithDeckId(old, id);
	}
	return null;
}

/** 이 덱을 바꾼 커밋이고 지금 이력에 있을 때만 그 판의 원문을 준다. 주소로 다른 실험이나 다른 파일을 읽을 수 없다. 옛 이름의 판도 지금 이름의 덱으로 준다. */
async function versionBytes(place: Place, id: string, commit: string): Promise<Buffer | null> {
	const { root, head } = place;
	const named = (text: string) => ObjectName.parse(text, head.length === 40 ? 'sha1' : 'sha256');
	const [current, name] = [head, commit].map(named);
	if (!current || !name || !await inHistory({ root }, name, current)) return null;
	const written = async (deck: string) => {
		const [row] = await deckRows(root, name.text, deck, ['--no-walk']);
		return row?.after ? gitBytes(root, ['cat-file', 'blob', row.after]) : null;
	};
	const bytes = await written(id);
	if (bytes) return bytes;
	for (const former of await formerNames(place, id, name.text)) {
		const old = await written(former);
		if (old) return bytesWithDeckId(old, id);
	}
	return null;
}

/** 그림은 작업 공간의 폴더에서 지난 판을 연다. 이 덱의 판이 아니면 null이다. */
export async function deckVersionText(root: string, id: string, commit: string): Promise<string | null> {
	const place = await placeOf(root);
	const bytes = place && await versionBytes(place, id, commit);
	return bytes && bytes.toString('utf8');
}

/** 옛 이름의 주소로 온 화면을 보낼 지금 이름이다. 이름을 바꾼 적이 없거나 Git 밖의 내용이면 null이다. */
export async function deckRenamedTo(root: string, id: string): Promise<string | null> {
	const place = await placeOf(root);
	return place && renamedDeck(place, id);
}

/** 이름을 바꾸기 전에 복사해 둔 주소도 그 덱을 연다. 이 이름의 덱이 없다는 답이면 지금 이름으로 move를 부르고, 이름을 바꾼 덱이 아니면 그 답을 그대로 준다. */
export async function followRename<T>(root: string, id: string, answer: T, { gone, move }: {
	gone(answer: T): boolean;
	/** 옛 주소를 새 주소로 돌린다. 던지고 돌아오지 않는다 */
	move(id: string): never;
}): Promise<T> {
	if (!gone(answer) || !validDeckId(id)) return answer;
	const now = await deckRenamedTo(root, id);
	return now === null || !validDeckId(now) ? answer : move(now);
}

const missing = () => refused(404, '이 덱의 이력에 없는 판입니다.');

export function createDeckHistory(access: ResourceAccess, ports: DeckSavePorts) {
	/** 쓰기 차례에서는 볼 폴더와 커밋만 정하고 나온다. 긴 이력을 읽는 동안 저장이 기다리지 않는다. */
	async function locate(request: Request, name?: string) {
		const found: { place: Place | null } = { place: null };
		const response = await access.read(request, name, {
			kind: 'deck-history',
			async readOnly(root) {
				found.place = await placeOf(root);
				return new Response(null);
			},
			async committed({ writer, head }) {
				found.place = { root: writer.root, head };
				return new Response(null);
			}
		});
		return response.ok ? found : response;
	}

	return async (request: Request, id: string, { name, commit }: { name?: string; commit?: string }): Promise<Response> => {
		if (request.method !== 'GET' && request.method !== 'HEAD') return refused(405, '허용하지 않는 요청입니다.');
		const found = await locate(request, name);
		if (found instanceof Response) return found;
		const { place } = found;
		return withFailureLog('deck-history', async () => {
			if (commit !== undefined) {
				const bytes = place && await versionBytes(place, id, commit);
				return bytes ? new Response(new Uint8Array(bytes), { headers: responseHeaders(fileTag(bytes)) }) : missing();
			}
			const page = await versionPage(
				place ? await deckSaves(place, id) : [], new URL(request.url).searchParams.get('before') ?? undefined,
				(names) => textsOf(place?.root ?? '', names), ports.difference
			);
			return page ? Response.json(page, { headers: responseHeaders() }) : missing();
		}).catch(unavailable);
	};
}
