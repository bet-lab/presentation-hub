/** 고른 슬라이드를 버전으로 합치고 버전 하나를 슬라이드로 꺼내는 화면의 명령. 규칙은 take-merge.client.ts가 정한다. */
import { hideResult, showResult } from '$hub-ui/parts/result-toast.ts';
import { leaveToast } from '$hub-ui/parts/toast-focus.ts';
import type { EditJson } from './edit.client.ts';
import type { EditorActions, EditorPart, EditorView } from './editor.client.ts';
import type { SegmentJson, TakeJson } from './format.wire.ts';
import { shelf } from './picture-shelf.svelte.ts';
import { splitId } from './take-merge.client.ts';
import { writtenScene } from './take-edit.client.ts';
import { sceneIn, shotOf, today, unready } from './take-view.client.ts';
import { isPinned } from './takes.client.ts';

/** 합쳤다는 알림의 id */
export const MERGED = 'deck-merged-takes';

type Chosen = Pick<EditorView, 'deck' | 'chosen' | 'writable'>;
const chosenIn = ({ deck, chosen }: Chosen) => deck.segments.filter(({ id }) => chosen.includes(id));
const includedFirst = (rows: SegmentJson[]) => rows.find((row) => !row.skip) ?? rows[0];
const numberOf = ({ deck }: Pick<EditorView, 'deck'>, id: string) => deck.segments.findIndex((row) => row.id === id) + 1;

/** 합치면 무엇이 되는지. 합칠 수 없는 슬라이드가 있으면(stuck) 그 까닭이다. 두 장 이상 골랐을 때만 묻는다 */
export function mergeText(view: Chosen): { ready: boolean; stuck: boolean; text: string } {
	const rows = chosenIn(view);
	const first = includedFirst(rows);
	const linked = rows.find(({ part }) => part !== undefined);
	if (linked) return { ready: false, stuck: true, text: `${numberOf(view, linked.id)}번은 이어진 슬라이드라 버전으로 합칠 수 없습니다. 먼저 연결을 끊으세요.` };
	return {
		ready: view.writable && rows.length > 1, stuck: false,
		text: first ? `${first === rows[0] ? '맨 앞 ' : '발표에 포함한 '}${numberOf(view, first.id)}번의 모습을 쓰고, 나머지는 그 슬라이드의 버전으로 남깁니다` : ''
	};
}

/** 되돌리는 단추를 단다. 단추는 마지막 편집이 그 연산일 때만 되돌린다 */
function tell(actions: Pick<EditorActions, 'takeBack'>, op: EditJson, message: string, keep?: () => void) {
	showResult(message, { id: MERGED, action: { label: '되돌리기', run() {
		leaveToast();
		keep?.();
		if (!actions.takeBack(op)) showResult('그 뒤에 덱이 바뀌어 되돌리지 않았습니다.', { id: MERGED });
	} } });
}

type Place = readonly [home: SegmentJson, take?: TakeJson];
const placesOf = (home: SegmentJson): Place[] => home.takes?.map((take) => [home, take] as const) ?? [[home]];
const keysOf = (view: EditorView, places: readonly Place[]) => places.map(([home, take]) => shotOf(view, home, take)?.key);
/** 합치거나 꺼내면 모습은 그대로인데 쪽 번호가 달라져 그림의 이름이 바뀐다. 새 그림이 올 때까지 앞 그림을 보인다 */
function carry(before: readonly (string | undefined)[], after: readonly (string | undefined)[]) {
	for (const [at, key] of after.entries()) {
		const from = before[at];
		if (key !== undefined && from !== undefined) shelf.stand(key, from);
	}
}

/** 발표에 포함한 첫 슬라이드에 합친다. 모두 제외했으면 맨 앞에 합친다. 물러나는 모습에 적을 장면의 커밋을 안 뒤에 한다. keep은 합치거나 되돌리기 바로 앞에 부른다 */
export function mergeSelection({ view, actions }: EditorPart, keep?: () => void): void {
	if (!view.writable || view.chosen.length < 2) return;
	/** 고른 슬라이드의 내용까지 적은 글 */
	const seen = (now: EditorView) => JSON.stringify(chosenIn(now));
	const asked = seen(view);
	actions.withCommit(() => {
		const now = actions.current();
		if (!now.writable) return;
		// 커밋을 묻는 동안 다른 것을 골랐거나 고른 슬라이드가 바뀌었으면, 사람이 보고 고른 그것이 아니다
		if (seen(now) !== asked) {
			actions.notify('그사이 고른 슬라이드가 바뀌어 합치지 않았습니다. 다시 합치세요.');
			return;
		}
		const rows = chosenIn(now);
		const first = includedFirst(rows);
		const others = rows.filter((row) => row !== first);
		if (!first) return;
		const commit = now.generation.commit ?? null;
		const op: EditJson = { kind: 'mergeTakes', id: first.id, ids: now.chosen, made: today(), commit };
		const before = keysOf(now, rows.flatMap(placesOf));
		keep?.();
		if (!actions.commit(op, now.segment?.id === first.id ? undefined : { segment: first.id, beat: 0 }, true)) return;
		const after = actions.current();
		const takes = after.deck.segments.filter(({ id }) => id === first.id).flatMap(placesOf);
		carry(before, keysOf(after, takes));
		tell(actions, op, `슬라이드 ${rows.length}장을 버전 ${takes.length}개로 합쳤습니다.`, keep);
		if (commit === null && others.some(({ scene }) => !isPinned(scene))) {
			actions.notify('컴포넌트가 아직 커밋되지 않아, 합친 버전도 컴포넌트를 고치면 함께 바뀝니다.');
		}
	});
}

/** 쓰지 않는 버전 하나를 바로 뒤의 슬라이드로 꺼내고 그 슬라이드로 간다. 꺼냈으면 참이다 */
export function takeOut({ actions }: Pick<EditorPart, 'actions'>, id: string, take: string): boolean {
	const now = actions.current();
	const { deck, generation, writable } = now;
	const home = deck.segments.find((row) => row.id === id);
	const wanted = home?.takes?.find((row) => row.id === take);
	if (!writable || !home || !wanted || wanted.use) return false;
	const scene = unready(generation, wanted) === null ? sceneIn(generation)(wanted) : null;
	if (scene === null) return false;
	const newId = splitId(deck.segments, take, actions.freshId);
	const before = keysOf(now, [[home, wanted]]);
	if (!actions.commit({
		kind: 'splitTake', id, take, newId, drawn: { [writtenScene(wanted)]: scene }
	}, { segment: newId, beat: 0 }, true)) return false;
	// 꺼낸 뒤에는 합치기를 되돌릴 수 없으므로 남은 단추를 걷는다
	hideResult(MERGED);
	const after = actions.current();
	carry(before, keysOf(after, after.deck.segments.filter((row) => row.id === newId).map((row) => [row])));
	return true;
}
