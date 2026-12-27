/** 여러 덱의 슬라이드를 지우고 되돌리는 일과 넣은 뒤의 알림. 슬라이드 화면을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { removeSlides, restoreDecks, type Added, type Removed, type RemoveResult } from './slide-change.client.ts';
import type { Slide } from './slide-find.client.ts';

/** 덱을 여는 일은 화면을 떠난 뒤에도 부른다 */
export type SlideSpace = { workspace?: string; openDeck(id: string, segment?: string): void };

/** 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못한 슬라이드 */
const gone = new SvelteSet<string>();
/** 지금 떠 있는 화면의 목록을 다시 받는 일 */
const lists = new SvelteMap<string, () => Promise<void>>();
let serial = 0;

const spaceOf = (workspace?: string) => workspace ?? '';
const keyOf = (slide: Slide, workspace?: string) => spaceOf(workspace) + ':' + slide.key;

/** 화면이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다 */
export function attachSlides(workspace: string | undefined, reload: () => Promise<void>) {
	const space = spaceOf(workspace);
	lists.set(space, reload);
	return () => { if (lists.get(space) === reload) lists.delete(space); };
}

export const isGone = (slide: Slide, workspace?: string): boolean => gone.has(keyOf(slide, workspace));

const reload = async (workspace?: string) => { await lists.get(spaceOf(workspace))?.(); };

/** 덱마다 까닭을 따로 알린다. 제목이 같은 덱의 알림도 서로 바꾸지 않는다 */
function fail(failed: RemoveResult['failed'], notice: string, { openDeck }: SlideSpace) {
	for (const { id, title, message } of failed) showFailure(`「${title}」: ${message}`, () => openDeck(id), '덱 열기', `${notice}:${id}`);
}

/** 지운 결과의 한 줄 */
function removedText(removed: readonly Removed[]): string {
	const count = removed.reduce((sum, deck) => sum + deck.count, 0);
	const kept = removed.reduce((sum, deck) => sum + deck.kept, 0);
	const place = removed.length === 1 ? `「${removed[0].title}」 덱에서` : `덱 ${removed.length}개에서`;
	return `${place} 슬라이드 ${count}장을 삭제했습니다.` + (kept ? ` 쓰지 않는 버전 ${kept}개도 함께 삭제했습니다.` : '');
}

/** 목록에서 먼저 뺀다. 지우지 못한 덱의 슬라이드는 다시 보이고, 지운 것은 한 번에 되돌릴 수 있다 */
export async function deleteSlides(slides: readonly Slide[], space: SlideSpace): Promise<void> {
	const { workspace } = space;
	const keys = slides.map((slide) => keyOf(slide, workspace));
	const notice = `slide-removal:${++serial}`;
	for (const key of keys) gone.add(key);
	showWorking(notice, `슬라이드 ${slides.length}장을 삭제하는 중입니다.`);
	const { removed, failed } = await removeSlides(slides, { workspace });
	await reload(workspace);
	for (const key of keys) gone.delete(key);
	if (removed.length) showResult(removedText(removed), { id: notice, action: { label: '되돌리기', run: () => void restore(removed, space) } });
	else hideResult(notice);
	fail(failed, notice, space);
}

/** 저장한 판 그대로인 덱만 앞 내용으로 돌린다 */
async function restore(decks: Parameters<typeof restoreDecks>[0], space: SlideSpace): Promise<void> {
	const notice = `slide-restore:${++serial}`;
	showWorking(notice, '되돌리는 중입니다.');
	const failed = await restoreDecks(decks, { workspace: space.workspace });
	await reload(space.workspace);
	if (failed.length < decks.length) showResult('되돌렸습니다.', { id: notice });
	else hideResult(notice);
	fail(failed, notice, space);
}

/** 덱에 넣은 것을 알린다. 넣은 자리는 이 화면에 보이지 않는다 */
export function announceAdded(added: Added, space: SlideSpace): void {
	showResult(`슬라이드 ${added.ids.length}장을 「${added.title}」 덱에 넣었습니다.`, {
		id: `slide-add:${++serial}`, action: { label: '덱 열기', run: () => space.openDeck(added.id, added.ids[0]) },
		second: { label: '되돌리기', run: () => void restore([added], space) }
	});
	void reload(space.workspace);
}
