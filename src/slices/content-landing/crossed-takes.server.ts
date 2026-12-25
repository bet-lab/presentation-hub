/** 두 커밋이 함께 고친 덱에서 버전이 엇갈린 것을 찾는다. 반영, 동기화, 따라잡기가 같은 판정을 쓴다. */
import { crossedDeck, type CrossedDeck } from './crossed-takes.wire.ts';

/** 격리한 저장소에서 Git 명령 하나의 출력을 읽는다. */
type Read = (args: string[]) => Promise<string>;

const DECK = /^decks\/[\w-]+\/deck\.json$/;

/** 열쇠는 덱 파일의 경로다. 한쪽에서만 고쳤거나 지웠거나 새로 생긴 덱은 엇갈릴 수 없다. */
export async function crossedDecks(git: Read, base: string, ours: string, theirs: string): Promise<Map<string, CrossedDeck>> {
	const [own, other] = await Promise.all([ours, theirs].map(async (side) => (await git([
		'diff-tree', '-r', '--no-renames', '--diff-filter=M', '--name-only', '-z', base, side, '--', 'decks'
	])).split('\0').filter((path) => DECK.test(path))));
	const found = new Map<string, CrossedDeck>();
	for (const path of own.filter((path) => other.includes(path))) {
		const texts = await Promise.all([base, ours, theirs].map((commit) => git(['cat-file', 'blob', commit + ':' + path])));
		const deck = crossedDeck({ base: texts[0], ours: texts[1], theirs: texts[2] });
		if (deck) found.set(path, deck);
	}
	return found;
}
