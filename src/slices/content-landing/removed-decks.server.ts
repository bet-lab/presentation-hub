/**
 * 지운 덱을 커밋 이력에서 찾는다. 지울 때 따로 적어 두는 기록은 없다. 덱마다 Git을 부르지 않고 이력을 한 번에 읽어, 덱과 커밋이 많아도 목록이
 * 바로 열린다.
 */
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { absences, folderIn, objectsAt, type Absence } from './deck-absence.server.ts';
import { readPlace, textsOf, type Place } from './deck-history.server.ts';
import { deckIdOf } from './deck-names.server.ts';
import { vacant } from './deleted-decks.server.ts';
import { withFailureLog } from './failure-log.server.ts';
import { validWorkspace } from './library.wire.ts';
import { unavailable, type ResourceAccess } from './resource-access.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';

/** except의 이력에 든 삭제는 싣지 않는다. commits는 거슬러 읽을 커밋의 수, rows는 보일 덱의 수다. 주지 않으면 끝까지 읽는다. */
type Reach = { except?: string; commits?: number; rows?: number };
/** since는 그때 이후의 삭제만 실었다는 뜻이고, 이력을 끝까지 보아 모두 실었으면 null이다. shallow면 저장소에 이력의 일부만 있다. */
type Removed = { removed: Absence[]; since: number | null; shallow: boolean };

/**
 * 화면에서 되돌릴 수 없는 까닭이다. merge는 다른 변경을 합치면서 사라졌고, mixed는 다른 변경과 한 커밋에서 지웠고, left는 덱 폴더에 파일이
 * 남았고, unsure는 저장소에 이력의 일부만 있어 마지막 삭제인지 모른다.
 */
type Why = 'merge' | 'mixed' | 'left' | 'unsure';
/** why가 null이면 삭제 되돌리기가 commit을 받는다. by는 누가 지웠는지 남지 않았으면 null이다. */
export type RemovedDeckJson = { id: string; title: string; at: number; by: string | null; commit: string; why: Why | null };
/** 새로 지운 것부터다. */
export type RemovedDecksJson = { decks: RemovedDeckJson[]; since: number | null; shallow: boolean };

/** 커밋 20,000개를 끝까지 읽는 데 1초 가까이 걸린다. 저장마다 커밋이 하나씩 생기므로 목록은 여기까지만 거슬러 읽는다. */
const COMMITS = 10_000;
const ROWS = 50;

const words = (text: string) => text.split('\n').filter(Boolean).map((line) => line.split(' '));

/** 이력에 있었지만 지금은 없는 덱을 지운 때의 새것부터 준다. 덱마다, 지금 없는 상태를 만든 삭제 하나다. */
export async function removedDecks(place: Place, { except, commits: most = Infinity, rows }: Reach = {}): Promise<Removed> {
	const { root, head } = place;
	const [walked, files, own, state] = await Promise.all([
		gitText(root, ['rev-list', '--date-order', '--timestamp', '--parents', head]),
		gitText(root, ['ls-tree', '-r', '--name-only', '-z', head, '--', 'decks']),
		except === undefined ? null : gitText(root, ['rev-list', head, '^' + except]),
		gitText(root, ['rev-parse', '--is-shallow-repository'])
	]);
	const walk = words(walked).map(([time, commit, ...parents]) => ({ commit, parents, at: Number(time) * 1000 }));
	const shallow = state === 'true';
	// 어느 쪽의 삭제인지는 전체 이력에서 출처를 정한 뒤에 가른다. 한쪽의 이력만 보면 이미 되살린 삭제가 마지막으로 보인다.
	const mine = own === null ? null : new Set(own.split('\n').filter(Boolean));
	const found = (await absences(root, walk, { most, shallow, there: new Set(files.split('\0').map(deckIdOf)) }))
		.filter(({ to, commit }) => to === undefined && (!mine || mine.has(commit))).sort((a, b) => b.at - a.at || a.turn - b.turn);
	const removed = found.slice(0, rows);
	const whole = !shallow && walk.slice(most).every(({ commit }) => mine && !mine.has(commit));
	const since = removed.length < found.length ? removed.at(-1)?.at : whole ? null : walk[Math.min(most, walk.length) - 1]?.at;
	return { removed, since: since ?? null, shallow };
}

/** 실험(name)의 목록에는 그 실험에서 지운 것만 싣는다. 라이브에서 지운 덱은 라이브의 목록에서 되찾는다. */
const elsewhere = async ({ root }: Place, name: string | undefined): Promise<string | undefined> => name === undefined ? undefined
	: gitText(root, ['rev-parse', '--verify', '--quiet', 'refs/heads/main^{commit}']).catch(() => undefined);

/** 삭제 되돌리기(folder-removal의 beforeRemoval)가 받는 커밋이다. 부모가 하나이고 이 덱 폴더만 통째로 지웠다. */
async function restorable(root: string, removed: readonly Absence[]): Promise<Set<Absence>> {
	const single = removed.filter(({ merge }) => !merge);
	if (!single.length) return new Set();
	// 저장소의 경로는 /로 시작하지 않는다. //가 붙은 칸은 커밋이고 나머지는 그 커밋이 바꾼 경로다.
	const [left, output] = await Promise.all([
		objectsAt(root, single.map(({ commit, id }) => folderIn(commit, id))),
		gitBytes(root, ['log', '--no-walk=unsorted', '--stdin', '--no-renames', '--name-only', '-z', '--format=//%H'], {
			input: [...new Set(single.map(({ commit }) => commit))].map((commit) => commit + '\n').join('')
		})
	]);
	const paths = new Map<string, string[]>();
	let own: string[] = [];
	for (const name of new TextDecoder().decode(output).split('\0').map((part) => part.replace(/^\n/, '')).filter(Boolean)) {
		if (name.startsWith('//')) paths.set(name.slice(2), own = []);
		else own.push(name);
	}
	return new Set(single.filter(({ commit, id }) =>
		!left.get(folderIn(commit, id)) && paths.get(commit)?.every((path) => path.startsWith('decks/' + id + '/'))));
}

function titleOf(text: string | null | undefined, id: string): string {
	try {
		const deck: unknown = JSON.parse(text ?? '');
		return deck && typeof deck === 'object' && 'title' in deck && typeof deck.title === 'string' && deck.title.trim() ? deck.title : id;
	} catch {
		return id;
	}
}

async function listed(place: Place, name: string | undefined): Promise<RemovedDecksJson> {
	const { root } = place;
	const { removed, ...extent } = await removedDecks(place, { except: await elsewhere(place, name), commits: COMMITS, rows: ROWS });
	const [texts, whole] = await Promise.all([textsOf(root, [...new Set(removed.map(({ before }) => before))]), restorable(root, removed)]);
	return {
		...extent, decks: removed.map((one) => {
			const { id, at, by, before, commit, merge, unsure } = one;
			const why = unsure ? 'unsure' : !vacant(root, id) ? 'left' : merge ? 'merge' : whole.has(one) ? null : 'mixed';
			return { id, title: titleOf(texts.get(before)?.text, id), at, by, commit, why };
		})
	};
}

/**
 * 삭제 되돌리기가 이 커밋을 지금도 받을지 본다. 목록에서 고른 것(latest)은 그 목록에 복원 단추와 함께 실려야 한다. 지운 직후의 되돌리기는 그
 * 커밋이 지운 판이 지금 없는 덱의 마지막 판이면 된다. 그사이 고쳐서 다시 지웠으면 둘 다 아니다.
 */
export async function stillLast(place: Place, id: string, commit: string, { latest, name }: { latest: boolean; name?: string }): Promise<boolean> {
	if (latest) return (await listed(place, name)).decks.some((one) => one.id === id && one.commit === commit && one.why === null);
	const kept = folderIn(commit + '^', id);
	const [{ removed }, folders] = await Promise.all([removedDecks(place, { commits: COMMITS }), objectsAt(place.root, [kept])]);
	return removed.some((one) => one.id === id && !one.unsure && one.folder === folders.get(kept));
}

export function createRemovedDecks(access: ResourceAccess) {
	return async (request: Request, { name }: { name?: string }): Promise<Response> => {
		if (request.method !== 'GET' && request.method !== 'HEAD') return refused(405, '허용하지 않는 요청입니다.');
		if (!validWorkspace(name)) return refused(404, '작업 공간을 찾지 못했습니다.');
		const found = await readPlace(access, request, 'removed-decks', name);
		if (found instanceof Response) return found;
		const { place } = found;
		return withFailureLog('removed-decks', async () => {
			const list: RemovedDecksJson = place ? await listed(place, name)
				: { decks: [], since: null, shallow: false };
			return Response.json(list, { headers: responseHeaders() });
		}).catch(unavailable);
	};
}
