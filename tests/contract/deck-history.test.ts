/** 서버가 묶은 이력을 브라우저가 그대로 읽는지 두 쪽의 코드로 대조한다. */
import { expect, expectTypeOf, it } from 'vitest';
import { DECK_ACTIONS, FILES_TITLE, saveKind, versionPage, type DeckHistoryJson, type DeckSave } from '../../src/slices/content-landing/deck-history.wire.ts';
import { textDifference } from '../../src/slices/deck-editing/deck-difference.wire.ts';
import { readHistory, type HistoryPage } from '../../src/slices/deck-editing/history.wire.ts';
import type { EditJson } from '../../src/slices/deck-editing/index.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';

const oid = (n: number) => String(n).padStart(40, '0');
const text = (title: string, ...ids: string[]) => JSON.stringify({ title, segments: ids.map((id) => ({ id })) });

it('종류가 모두 다른 판과 지운 판, 읽을 수 없는 판, 다음 쪽의 이름까지 그대로 읽는다', async () => {
	expectTypeOf<HistoryPage['versions'][number]['kind']>().toEqualTypeOf<DeckHistoryJson['versions'][number]['kind']>();
	const titles = [...Object.values(DECK_ACTIONS).map((action) => `덱 demo ${action}`), '덱 demo 저장 (restoreDeck)', FILES_TITLE, '손으로 고침'];
	const texts = new Map([['깨짐', '{']]);
	const saves = Array.from({ length: 40 }, (_, index): DeckSave => {
		const title = titles[index % titles.length] ?? '';
		const [before, after] = [index + 1, index].map((n) => {
			texts.set('글' + n, text('제목 ' + n, 'a', 'b' + n));
			return '글' + n;
		});
		return {
			commit: oid(index + 1), parent: oid(index + 2), at: 1_700_000_000_000 - index * 3_600_000, by: index % 2 ? '사람 ' + index : null, title, merge: index === 39,
			before: title.endsWith('생성') ? null : index === 12 ? '깨짐' : before, after: title.endsWith('덱 demo 삭제') ? null : after
		};
	});
	const answer = await versionPage(saves, undefined, async (names) =>
		new Map(names.map((name) => [name, { tag: '"' + name + '"', text: texts.get(name) ?? null }])), textDifference);
	if (!answer) throw new Error('첫 쪽이 없다');
	expect(answer.versions).toHaveLength(30);
	expect(answer.more).not.toBeNull();
	expect(new Set(answer.versions.map(({ kind }) => kind)).size).toBeGreaterThanOrEqual(10);
	expect(answer.versions.some(({ tag, difference }) => tag === '' && difference === null)).toBe(true);
	expect(readHistory(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
});

it('저장하는 쪽이 적는 되돌리기 연산을 이력이 되돌린 판으로 읽는다', () => {
	const restores = ['restoreDeck', 'restoreSegment'] as const;
	expectTypeOf<Extract<EditJson['kind'], `restore${string}`>>().toEqualTypeOf<(typeof restores)[number]>();
	const scenes = async () => ({ scenes: [] });
	const { summary } = deckSaveApi(scenes, scenes);
	const kindOf = (...ops: string[]) => saveKind({ title: `덱 demo ${DECK_ACTIONS.save}${summary(ops.join(','))}`, merge: false });
	for (const op of restores) {
		expect([kindOf(op), kindOf(op, op), kindOf('setProps', 'setProps', op, 'undo')], op).toEqual(['restore', 'restore', 'restore']);
	}
	expect(kindOf('setProps', 'setProps', 'undo')).toBe('save');
});

it('모르는 종류와 설정은 낮춰 읽고, 꼴이 다른 답은 읽지 않는다', () => {
	const version = {
		commit: oid(1), tag: '', at: 2, from: 1, count: 1, by: null, kind: 'later', difference: { added: [], removed: [], changed: [], moved: [], settings: ['title', 'later'] }
	};
	expect(readHistory({ versions: [version], more: null })?.versions[0]).toMatchObject({ kind: 'other', difference: { settings: ['title'] } });
	for (const wrong of [null, { versions: [] }, { versions: [{ ...version, commit: 'HEAD' }], more: null }, { versions: [], more: 'x' }]) {
		expect(readHistory(wrong)).toBeNull();
	}
});
