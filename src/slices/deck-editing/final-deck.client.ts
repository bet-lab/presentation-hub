// 최종본에 넣는 덱과, 최종본으로 새로 만드는 덱. 넣을 때는 장면을 그때의 커밋에 묶고, 다시 만들 때는 그 뒤로 코드가 그대로인 장면만 이름으로
// 되돌린다. 커밋을 찾고 장면 코드를 견주는 일은 부르는 쪽이 답한다.
import { UNSUPPORTED, readDeckShape, validateDeck, type DeckIssueJson } from './deck.wire.ts';
import { reopenProblem } from './final-problems.client.ts';
import { formatDeck } from './format.wire.ts';
import type { SceneCodes } from './former-looks.client.ts';
import type { SceneMetaListJson } from './ports.ts';
import { ALL_SKIPPED, outputDeck } from './output.client.ts';
import { isPinned, withoutTakes } from './takes.client.ts';

/** text 는 head 커밋의 덱이다. scenes 는 그 커밋의 내용 리포에 든 장면의 이름이고, 여기 없는 장면은 허브의 것이라 커밋에 묶어도 지을 수 없다 */
type KeptInput = { id: string; text: string; head: string; scenes: readonly string[] };
export type KeptDeckJson = { ok: true; title: string; text: string } | { ok: false; message: string };

/** 그때의 모습 그대로 다시 지을 수 있는 덱. 쓰지 않는 버전은 떼고, 이미 묶인 장면은 그 커밋을 지킨다 */
export async function keptDeck({ id, text, head, scenes }: KeptInput, codes: Pick<SceneCodes, 'commitOf'>): Promise<KeptDeckJson> {
	const read = readDeckShape(text, { id });
	if (!read.ok) return { ok: false, message: read.unsupported ? UNSUPPORTED : '덱 파일을 읽을 수 없습니다. 편집기에서 덱의 잘못을 먼저 고치세요.' };
	const shown = outputDeck(withoutTakes(read.deck));
	if (!shown.segments.length && read.deck.segments.length) return { ok: false, message: ALL_SKIPPED };
	// 파일은 한 차례로만 넘기지만, 이 덱으로 새 덱을 만들 때 쓰도록 발표 구성은 남긴다. 제외해 싣지 않은 장은 구성에서도 뺀다
	const ids = new Set(shown.segments.map((segment) => segment.id));
	const runs = (read.deck.runs ?? []).map((run) => ({ ...run, segments: run.segments.filter((one) => ids.has(one)) })).filter((run) => run.segments.length > 0);
	const deck = runs.length ? { ...shown, runs } : shown;
	const loose = (scene: string) => !isPinned(scene) && scenes.includes(scene);
	if (!deck.segments.some(({ scene }) => loose(scene))) return { ok: true, title: deck.title, text: formatDeck(deck) };
	const commit = await codes.commitOf(head);
	if (commit === null) return { ok: false, message: '이 저장소의 커밋 이름은 덱에 적을 수 없어 슬라이드를 그때의 코드에 묶지 못합니다.' };
	const segments = deck.segments.map((segment) => (loose(segment.scene) ? { ...segment, scene: segment.scene + '@' + commit } : segment));
	return { ok: true, title: deck.title, text: formatDeck({ ...deck, segments }) };
}

/** text 는 최종본의 덱, source 는 거기 적힌 원래 덱의 id, head 는 지금 라이브의 커밋이다 */
type ReopenInput = { text: string; source: string; id: string; title: string; head: string };
export type ReopenedDeckJson = { ok: true; text: string } | { ok: false; issues: DeckIssueJson[]; message: string };

/** 구간은 하나도 빼지 않는다. 풀어 쓴 이름이나 허브의 장면이 지금 선언한 칸과 맞지 않으면 그 자리를 알리고 만들지 않는다. message 는 창에 그대로 보일 글이다 */
export async function reopenedDeck(
	{ text, source, id, title, head }: ReopenInput, codes: SceneCodes, scenes: SceneMetaListJson
): Promise<ReopenedDeckJson> {
	const read = readDeckShape(text, { id: source });
	if (!read.ok) return { ok: false, issues: read.errors, message: reopenProblem(read.errors, [], scenes) };
	const { deck } = read;
	const pinned = [...new Set(deck.segments.map(({ scene }) => scene).filter(isPinned))];
	const current = new Map<string, string>();
	if (pinned.length) {
		const now = await codes.commitOf(head) ?? head;
		const pairs = pinned.map((name) => {
			const [scene = '', a = ''] = name.split('@');
			return { scene, a, b: now };
		});
		(await codes.same(pairs)).forEach((same, index) => {
			const [name, pair] = [pinned[index], pairs[index]];
			if (same && name !== undefined && pair) current.set(name, pair.scene);
		});
	}
	// 지운 덱을 같은 id 로 다시 만들면 자기 자신을 원본으로 적지 않는다
	const from = id === source ? {} : { derivedFrom: source };
	const segments = deck.segments.map((segment) => ({ ...segment, scene: current.get(segment.scene) ?? segment.scene }));
	const checked = validateDeck({ ...deck, id, title, ...from, segments }, { id, scenes });
	return checked.ok ? { ok: true, text: formatDeck(checked.deck) }
		: { ok: false, issues: checked.errors, message: reopenProblem(checked.errors, segments, scenes) };
}
