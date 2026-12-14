// 덱 판 옮기기: 판마다 한 걸음씩 가는 함수 표. 제품의 표는 비어 있고, 시험은 시험용 표를 넣는다.
import { describe, expect, it } from 'vitest';
import { InvalidValue } from './deck-id.values.ts';
import { UpgradeStep, UpgradeSteps } from './deck.model.ts';
import { DeckVersionNewer, NoUpgradePath } from './issue.model.ts';
import { DECK_UPGRADES, upgradeDeck } from './upgrade.decide.ts';
import { DeckDocument, DeckVersion } from './version.values.ts';

const doc = (json: unknown): DeckDocument => {
	const parsed = DeckDocument.parse(json);
	if (parsed instanceof InvalidValue) throw new Error('덱 문서가 아니다');
	return parsed;
};

const version = (raw: number): DeckVersion => {
	const parsed = DeckVersion.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error(`판이 아니다: ${raw}`);
	return parsed;
};

// 판 -1 은 없으므로 시험은 판 0 을 둘 거쳐 오는 꼴을 흉내 내지 않고, 0 → 1 한 걸음과 그 앞 걸음의 빈자리를 본다
const steps = (...list: UpgradeStep[]): UpgradeSteps => new UpgradeSteps(list);

describe('upgradeDeck', () => {
	it('제품의 표는 비어 있다(지금 판은 1 하나)', () => {
		expect(DECK_UPGRADES.steps).toEqual([]);
		expect(DeckVersion.current().value).toBe(1);
	});

	it('지금 판은 그대로 돌려준다', () => {
		const current = doc({ v: 1, title: '그대로' });
		expect(upgradeDeck(current, DECK_UPGRADES)).toBe(current);
	});

	it('낮은 판은 표의 걸음을 차례로 밟아 지금 판이 된다', () => {
		const seen: number[] = [];
		const table = steps(
			new UpgradeStep(version(0), (d) => {
				seen.push(d.version.value);
				return d.withJson((json) => ({ ...json, v: 1, moved: true }));
			})
		);
		const result = upgradeDeck(doc({ v: 0, title: '옛' }), table);
		expect(result).toBeInstanceOf(DeckDocument);
		if (result instanceof DeckDocument) expect(result.json).toEqual({ v: 1, title: '옛', moved: true });
		expect(seen).toEqual([0]);
	});

	it('걸음이 없으면 NoUpgradePath, 허브보다 새 판이면 DeckVersionNewer', () => {
		expect(upgradeDeck(doc({ v: 0 }), DECK_UPGRADES)).toBeInstanceOf(NoUpgradePath);
		const newer = upgradeDeck(doc({ v: 3 }), DECK_UPGRADES);
		expect(newer).toBeInstanceOf(DeckVersionNewer);
		if (newer instanceof DeckVersionNewer) expect([newer.found.value, newer.supported.value]).toEqual([3, 1]);
	});

	it('판을 하나 올리지 않는 걸음은 표의 결함이라 던진다', () => {
		const stuck = steps(new UpgradeStep(version(0), (d) => d.withJson((json) => ({ ...json, v: 0 }))));
		expect(() => upgradeDeck(doc({ v: 0 }), stuck)).toThrow(/판/);
		expect(() => doc({ v: 0 }).withJson(() => ({ v: 'x' }))).toThrow(/판/);
	});
});
