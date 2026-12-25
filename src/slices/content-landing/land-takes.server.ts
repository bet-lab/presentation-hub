/**
 * 실험을 합칠 때 그림이 달라진 구간마다 라이브에서 쓰던 모습을 버전으로 남긴다. 합친 결과에 더한 덱까지 담은 커밋 하나를 만들고, 검사와
 * 게시는 그 커밋으로 한다. 무엇을 남길지는 덱의 규칙이 정한다. 여기서 막히면 까닭만 싣고 합친 결과를 그대로 쓴다.
 */
import { gitBytes, gitText, withTemporaryIndex } from '../../platform/git.server.ts';
import { changesOf, deckFiles, deckTexts } from './experiment-compare.server.ts';
import type { KeepLooks, KeptLooks } from './ports.ts';

/** 화면에서 저장할 수 있는 덱의 크기다. 이보다 커지면 사람이 그 덱을 고칠 수 없다. */
const DECK_LIMIT = 512 * 1024;
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' });
const deckPath = (id: string) => 'decks/' + id + '/deck.json';

/** 남기지 못했다는 글의 끝에 붙여, 앞 모습을 볼 자리를 알린다. */
const HISTORY = '앞 모습은 덱의 이력에서 볼 수 있습니다.';
const REFUSED = '앞 모습을 더한 덱이 검사를 통과하지 못해 버전으로 남기지 못했습니다. ' + HISTORY;

/** live와 merged는 합치기 전과 뒤의 라이브이고, source는 실험의 커밋이다. */
type Landing = { root: string; live: string; merged: string; source: string };
/** 앞 모습을 더한 덱 하나다. 구간의 scene은 앞 모습을 그릴, 커밋에 묶은 장면의 이름이다. */
type FormerDeck = { deck: string; segments: { id: string; scene: string }[]; path: string; mode: string; text: string };
/** commit은 게시할 커밋이다. 더한 덱이 없으면 합친 결과 그대로다. */
export type FormerLooks = { commit: string; decks: FormerDeck[]; unkept: KeptLooks['unkept'] };

/** 앞 모습을 더할 덱을 고르고 그 덱까지 담은 커밋을 만든다. 던지지 않는다. */
export async function withFormerLooks(landing: Landing, keep: KeepLooks): Promise<FormerLooks> {
	const { root, live, merged } = landing;
	try {
		const changed = await changesOf(root, live, merged);
		const scenes = [...changed.keys()].some((path) => path.startsWith('scenes/'));
		const [was, now] = await Promise.all([deckFiles(root, live, ['decks']), deckFiles(root, merged, ['decks'])]);
		// 장면이 그대로면 파일이 바뀐 덱만 그림이 달라질 수 있다.
		const rows = [...now].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([id, after]) => {
			const before = was.get(id);
			return before && (scenes || changed.has(deckPath(id))) ? [{ id, before, after }] : [];
		});
		if (!rows.length) return { commit: merged, decks: [], unkept: [] };
		const textOf = await deckTexts(root, rows.flatMap(({ before, after }) => [before, after]));
		const { decks, unkept } = await keep({
			live, merged, made: day.format(new Date()),
			decks: rows.map(({ id, before, after }) => ({ id, before: textOf(before), after: textOf(after) }))
		});
		const { small = [], large = [] } = Object.groupBy(decks, ({ text }) => (Buffer.byteLength(text) > DECK_LIMIT ? 'large' : 'small'));
		const refused = large.map(({ id }) => ({
			deck: id, message: '앞 모습을 더하면 덱 파일이 512 KiB를 넘어 버전으로 남기지 못했습니다. ' + HISTORY
		}));
		return await commitLooks(landing, small.map(({ id, segments, text }) => ({
			deck: id, segments, path: deckPath(id), mode: now.get(id)?.mode ?? '100644', text
		})), [...unkept, ...refused]);
	} catch (error) {
		console.error('[content-landing] former looks not kept', error);
		return { commit: merged, decks: [], unkept: [{ deck: null, message: '앞 모습을 견주지 못해 버전으로 남기지 못했습니다. ' + HISTORY }] };
	}
}

/** 검사에 걸린 덱에서 앞 모습을 빼고 나머지 덱의 것만 담은 커밋을 다시 만든다. 만들지 못하면 모두 뺀다. 던지지 않는다. */
export async function withoutLooks(
	landing: Landing, { decks, unkept }: FormerLooks, dropped: readonly FormerDeck[]
): Promise<FormerLooks> {
	const refused = (list: readonly FormerDeck[]) => [...unkept, ...list.map(({ deck }) => ({ deck, message: REFUSED }))];
	try {
		return await commitLooks(landing, decks.filter((one) => !dropped.includes(one)), refused(dropped));
	} catch (error) {
		console.error('[content-landing] former looks not kept', error);
		return { commit: landing.merged, decks: [], unkept: refused(decks) };
	}
}

async function commitLooks(
	{ root, live, merged, source }: Landing, decks: FormerDeck[], unkept: KeptLooks['unkept']
): Promise<FormerLooks> {
	return { commit: decks.length ? await commitDecks(root, merged, [live, source], decks) : merged, decks, unkept };
}

/** 덱에는 더했어도 검사한 세대가 그리지 못한 앞 모습은 남겼다고 하지 않는다. 덱마다 같은 까닭은 한 번만 적는다. */
export function drawnLooks({ decks, unkept }: FormerLooks, failed: readonly { name: string; message: string }[]): KeptLooks {
	// 컴파일러가 낸 글은 둘째 줄부터 소스를 옮겨 적는다.
	const reasons = new Map(failed.map(({ name, message }) => [name, message.split('\n', 1).join('')]));
	const kept = decks.flatMap(({ deck, segments }) => {
		const drawn = segments.flatMap(({ id, scene }) => (reasons.has(scene) ? [] : [id]));
		return drawn.length ? [{ deck, segments: drawn }] : [];
	});
	const lost = decks.flatMap(({ deck, segments }) =>
		[...new Set(segments.flatMap(({ scene }) => reasons.get(scene) ?? []))].map((reason) => (
			{ deck, message: '앞 모습을 버전으로 더했지만 지금은 그릴 수 없습니다: ' + reason }
		)));
	return { kept, unkept: [...unkept, ...lost] };
}

/** 앞당기기로 합쳐지는 때에도 두 부모를 적는다. 실험의 커밋이 라이브의 조상으로 남고 덱의 이력에는 한 판으로 보인다. */
async function commitDecks(
	root: string, merged: string, parents: readonly string[], files: readonly { path: string; mode: string; text: string }[]
): Promise<string> {
	const gitDir = await gitText(root, ['rev-parse', '--absolute-git-dir']);
	return withTemporaryIndex(gitDir, async (index) => {
		await gitBytes(root, ['read-tree', merged], { index });
		const lines: string[] = [];
		for (const { path, mode, text } of files) {
			lines.push(mode + ' ' + await gitText(root, ['hash-object', '-w', '--stdin'], { input: text }) + '\t' + path + '\0');
		}
		await gitBytes(root, ['update-index', '-z', '--index-info'], { index, input: lines.join('') });
		const tree = await gitText(root, ['write-tree'], { index });
		const commit = await gitText(root, ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent])], {
			input: 'Merge content changes\n'
		});
		if (commit.length !== merged.length || !/^[0-9a-f]+$/.test(commit)) throw new Error('앞 모습을 담은 커밋을 만들지 못했습니다.');
		return commit;
	});
}
