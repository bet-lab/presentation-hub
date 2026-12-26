/** 실험이 라이브보다 앞선 만큼을 센다. 두 커밋의 객체만 읽으므로 작업 사본의 상태를 바꾸지 않는다. */
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { ancestorOf } from './experiment-compare.server.ts';
import { SETUP_TITLE } from './experiment-setup.server.ts';

/**
 * unlanded는 라이브에 없는 저장의 수다. 사람이 저장하지 않은 커밋은 세지 않는다: 라이브의 변경을 가져온 병합, 실험을 만들 때 넣은 설정,
 * 바뀐 파일 없이 버렸다가 복원한 자리(고른 경로 `.` 이 빈 커밋을 거른다). 그래서 git 의 커밋 수와 다를 수 있다.
 * decks는 갈라진 뒤 실험에서 바뀐 덱의 수다.
 */
export async function aheadOf(root: string, commits: { live: string; head: string }) {
	const unlanded = Number(await gitText(root, [
		'rev-list', '--count', '--no-merges', '--full-history', '--fixed-strings', '--invert-grep', '--grep=' + SETUP_TITLE,
		commits.live + '..' + commits.head, '--', '.'
	]));
	const base = await ancestorOf(root, commits);
	const paths = await gitBytes(root, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', base, commits.head, '--', 'decks/']);
	const decks = paths.toString('latin1').split('\0').filter((path) => /^decks\/[^/]+\/deck\.json$/.test(path)).length;
	return { unlanded, decks };
}
