// 덱 판(v) 옮기기. 파일을 읽는 자리에서 한 번 하므로, 다른 슬라이스는 늘 지금 판의 덱을 받는다.
import { UpgradeSteps } from './deck.model.ts';
import { DeckVersionNewer, NoUpgradePath } from './issue.model.ts';
import { DeckVersion, type DeckDocument } from './version.values.ts';

/**
 * 제품의 표. 판 n 에서 n+1 로 가는 걸음을 판마다 하나씩 더한다.
 * 지금 판은 1 하나라 비어 있다. 형식을 바꾸는 PR 이 판을 올리고 그 걸음을 여기 더한다.
 */
export const DECK_UPGRADES = new UpgradeSteps([]);

/** 문서를 표의 걸음으로 지금 판까지 옮긴다. 허브보다 새 판이거나 걸음이 빠졌으면 거절한다 */
export function upgradeDeck(doc: DeckDocument, steps: UpgradeSteps): DeckDocument | DeckVersionNewer | NoUpgradePath {
	const current = DeckVersion.current();
	if (doc.version.isNewerThan(current)) return new DeckVersionNewer(doc.version, current);
	let at = doc;
	while (current.isNewerThan(at.version)) {
		const step = steps.from(at.version);
		if (step === null) return new NoUpgradePath(at.version);
		const next = step.run(at);
		// 걸음마다 판이 꼭 하나 오른다. 아니면 표가 틀린 것이라 끝나지 않을 수 있다
		if (!next.version.equals(at.version.next())) {
			throw new Error(`판 옮기기 표의 걸음(판 ${at.version.value})이 판을 하나 올리지 않았다(판 ${next.version.value})`);
		}
		at = next;
	}
	return at;
}
