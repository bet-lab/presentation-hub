/** 슬라이드나 그 슬라이드가 쓰는 버전을 지우는 명령과 그 이름. 버전이 사라지면 무엇이 사라졌는지 적고 되돌리는 단추를 보인다. */
import { showResult } from '$hub-ui/parts/result-toast.ts';
import type { EditJson } from './edit.client.ts';
import type { EditorActions, EditorPart, EditorView } from './editor.client.ts';
import { removeSelection } from './segment-list.client.ts';
import { numbers, pairEffects, planRemoval, removeAll } from './take-removal.client.ts';
import { undrawable } from './take-view.client.ts';

/** 되돌리는 단추가 달린 알림의 id */
export const REMOVED = 'deck-removed';

/** 지운 것을 알린다. 단추는 마지막 편집이 그 연산일 때만 되돌린다 */
export function tellRemoved(actions: Pick<EditorActions, 'takeBack'>, op: EditJson, message: string): void {
	showResult(message, { id: REMOVED, action: { label: '되돌리기', run() {
		// 초점이 알림에 남으면 바로 누른 ⌘Z가 편집기에 오지 않는다
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		if (!actions.takeBack(op)) showResult('그 뒤에 덱이 바뀌어 되돌리지 않았습니다.', { id: REMOVED });
	} } });
}

type Chosen = Pick<EditorView, 'deck' | 'chosen'>;
/** 고른 슬라이드의 버전 수. 버전이 여러 개인 슬라이드만 센다 */
const versionsIn = ({ deck, chosen }: Chosen) =>
	deck.segments.reduce((sum, { id, takes = [] }) => sum + (chosen.includes(id) ? takes.length : 0), 0);

/** 지우는 단추와 메뉴에 적을 글. versions는 함께 사라지는 버전이고, 없으면 빈 글이다 */
export function removalText(view: Chosen): { name: string; versions: string } {
	const count = versionsIn(view);
	const { length } = view.chosen;
	if (length > 1) return { name: `슬라이드 ${length}장 삭제`, versions: count ? `버전 ${count}개 포함` : '' };
	return { name: '슬라이드 삭제', versions: count ? `버전 ${count}개 모두` : '' };
}

/** 고른 슬라이드를 버전까지 모두 지운다 */
export function removeSlides({ view, actions }: EditorPart): boolean {
	const count = versionsIn(view);
	const { chosen, deck } = view;
	const op = removeSelection({ view, actions });
	if (op && count) {
		const what = chosen.length > 1 ? `슬라이드 ${chosen.length}장을` : `${deck.segments.findIndex(({ id }) => id === chosen[0]) + 1}번 슬라이드를`;
		tellRemoved(actions, op, `${what} 버전 ${count}개와 함께 삭제했습니다.`);
	}
	return op !== null;
}

const marksOf = (segment: string, take: string, next: string) => ({ gone: [{ segment, take }], next: [{ segment, take: next }] });

/**
 * 고른 슬라이드 한 장이 쓰는 버전과, 그것만 지우면 대신 쓸 수 있는 버전들. 여러 장을 골랐거나 버전이 없으면 null이다.
 * why는 그 버전을 지금 쓸 수 없는 까닭이고, effects는 그것으로 바꾸면 짝에 생기는 일이다
 */
export function usedVersion(view: Pick<EditorView, 'deck' | 'generation' | 'chosen'>) {
	const segment = view.chosen.length === 1 ? view.deck.segments.find(({ id }) => id === view.chosen[0]) : undefined;
	const used = segment?.takes?.find(({ use }) => use);
	if (!segment?.takes || !used) return null;
	const others = segment.takes.filter(({ use }) => !use).map((take) => {
		const why = undrawable(view, segment, take);
		return { id: take.id, name: take.name, why, effects: why === null ? pairEffects(view, marksOf(segment.id, used.id, take.id), segment.id) : [] };
	});
	return { segment: segment.id, id: used.id, name: used.name, others };
}

/** 고른 슬라이드가 쓰는 버전만 지우고 next를 쓴다. view는 메뉴에 보인 것이다. 그 뒤에 덱이 바뀌어 생기는 일이 보인 것과 다르면 지우지 않고 알린다 */
export function removeUsed({ view, actions }: EditorPart, next: string): void {
	const used = usedVersion(view);
	const name = used?.others.find(({ id }) => id === next)?.name;
	if (!used || name === undefined) return;
	const marks = marksOf(used.segment, used.id, next);
	const pairs = planRemoval(view, marks).rows.get(used.segment)?.with ?? [];
	removeAll({ view, actions }, marks, {
		done: (op) => tellRemoved(actions, op, [
			`${actions.current().deck.segments.findIndex(({ id }) => id === used.segment) + 1}번 슬라이드에서 버전 하나를 삭제했습니다.`,
			`이제 「${name}」 모습을 씁니다.`,
			...pairs.length ? [`짝인 ${numbers(pairs)}도 함께 바뀌었습니다.`] : []
		].join(' ')),
		stale: () => showResult('그사이 덱이 바뀌어 삭제하지 않았습니다. 다시 확인하세요.', { id: REMOVED })
	});
}
