/** 라이브에 있는 최종본은 라이브에서만 고치고 지운다. 실험을 합친 결과가 그것을 바꾸면 합치지 않는다. */
import { gitText } from '../../platform/git.server.ts';
import { ancestorOf, changesOf, commonCommits } from './experiment-compare.server.ts';
import { finalFolder, listFinals, openStored } from './final-store.server.ts';
import { isFinalId } from './final.wire.ts';

/** name은 화면에 보이는 이름이다. 기록을 읽을 수 없으면 폴더의 이름이다. */
export type HeldFinal = { id: string; name: string };

/** 그 파일이 든 폴더의 최종본이다. 허브가 만들지 않은 파일도 폴더에 들었으면 그 최종본의 것이다. */
const finalsOf = (paths: Iterable<string>) => new Set([...paths].flatMap((path) => {
	const [folder, id, file] = path.split('/');
	return folder === 'finals' && file !== undefined && isFinalId(id) ? id : [];
}));

/**
 * 합치면 바뀌거나 지워질 라이브의 최종본이다. paths는 합치면 라이브에서 달라지는 경로이고, live와 head는 라이브와 실험의 커밋이다.
 * 실험이 새로 더한 최종본은 막지 않는다.
 */
export async function heldFinals(root: string, { live, head }: { live: string; head: string }, paths: Iterable<string>): Promise<HeldFinal[]> {
	const touched = finalsOf(paths);
	if (!touched.size) return [];
	const files = await openStored(root, ['finals'], live);
	const own = [...finalsOf(files.sizes.keys())].filter((id) => touched.has(id));
	if (!own.length) return [];
	// 실험이 받아 온 다른 기기의 라이브에서 바뀌었고 폴더째 그대로면 그 기기에서 고치거나 지운 것이다. 동기화가 충돌을 풀려고 만든 실험에 이런
	// 변경이 있다. 실험이 받지 않은 커밋과 우연히 같은 것은 치지 않는다. 그 라이브에 없는 것만으로도 지웠다고 보지 않는다. 아직 원격에 올리지
	// 않은 최종본도 거기에 없다.
	const tips = await gitText(root, ['for-each-ref', '--format=%(objectname)', 'refs/remotes/*/main']);
	const received = (await Promise.all(tips.split('\n').filter(Boolean).map((tip) => commonCommits(root, tip, head)))).flat();
	const elsewhere = await Promise.all([...new Set(received)].map(async (from) => {
		const theirs = finalsOf((await changesOf(root, await ancestorOf(root, { live, head: from }), from)).keys());
		const edited = finalsOf((await changesOf(root, from, head)).keys());
		return (id: string) => theirs.has(id) && !edited.has(id);
	}));
	const held = own.filter((id) => !elsewhere.some((made) => made(id)));
	if (!held.length) return [];
	const { finals } = await listFinals(files);
	const names = new Map(finals.map(({ record }) => [record.id, record.name]));
	return held.sort().map((id) => ({ id, name: names.get(id) ?? id }));
}

/** 비교 화면과 합치는 명령이 같은 말로 알린다. 되돌리는 방법은 실험을 누가 맡았는지에 따라 다르다. */
export function finalsMessage(owner: 'files' | 'hub', finals: readonly HeldFinal[]): string {
	const names = finals.slice(0, 3).map(({ name }) => '「' + name + '」').join(', ') + (finals.length > 3 ? ' 외 ' + (finals.length - 3) + '개' : '');
	return '라이브의 최종본은 실험에서 고치거나 지울 수 없습니다(' + names + '). ' + (owner === 'files'
		? '작업 사본에서 git restore --source=main -- ' + finals.map(({ id }) => finalFolder(id)).join(' ') + ' 를 실행하고 hub save를 실행한 뒤 다시 합치세요.'
		: '실험 관리에서 「파일 편집자에게 인계」를 눌러 그 최종본의 폴더를 라이브의 것으로 되돌리게 하세요.');
}
