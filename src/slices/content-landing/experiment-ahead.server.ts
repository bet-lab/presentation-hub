/** 실험이 라이브보다 앞선 만큼을 센다. 두 커밋의 객체만 읽으므로 작업 사본의 상태를 바꾸지 않는다. */
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { ancestorOf } from './experiment-compare.server.ts';

/** unlanded는 라이브에 없는 커밋 수로 버리기 전에 보이는 수와 같다. decks는 갈라진 뒤 실험에서 바뀐 덱의 수다. */
export async function aheadOf(root: string, commits: { live: string; head: string }) {
	const unlanded = Number(await gitText(root, ['rev-list', '--count', commits.live + '..' + commits.head]));
	const base = await ancestorOf(root, commits);
	const paths = await gitBytes(root, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', base, commits.head, '--', 'decks/']);
	const decks = paths.toString('latin1').split('\0').filter((path) => /^decks\/[^/]+\/deck\.json$/.test(path)).length;
	return { unlanded, decks };
}
