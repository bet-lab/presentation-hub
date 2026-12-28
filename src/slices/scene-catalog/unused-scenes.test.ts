import { expect, it } from 'vitest';
import { sceneUses, unusedScenes, type SceneLink, type SceneUse } from './unused-scenes.wire.ts';

const file = (path: string, value: unknown) => ({ path, bytes: new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)) });
const deck = (id: string, title: string, segments: object[]) => file(`decks/${id}/deck.json`, { id, title, segments });
const none = { decks: [], finals: [], presents: [], requests: [], library: [] };
const link = (id: string, ...needs: string[]): SceneLink => ({ id, name: id.toUpperCase(), needs });
const inDeck = (scene: string, title = '책'): SceneUse => ({ scene, kind: '덱', title });

it('쓰지 않는 버전과 커밋에 묶은 장면도 원래 장면을 쓰는 것으로 센다', () => {
	const pinned = `river@${'0a'.repeat(20)}`;
	const found = sceneUses({ ...none, decks: [deck('book', '책', [
		{ id: 'a', scene: 'now', takes: [{ id: 'now', use: true }, { id: 'old', scene: 'retired' }] }, { id: 'b', scene: pinned }
	])] });
	expect(found.ok && found.uses.map(({ scene }) => scene).sort()).toEqual(['now', 'retired', 'river']);
});

it('최종본의 장면과, 장면을 가리키는 끝나지 않은 요청을 센다', () => {
	const text = '색을 바꿔 주세요\n급합니다';
	const found = sceneUses({
		...none, finals: [file('finals/2026-12-28-1a2b3c4d/deck.json', { title: '보관본', segments: [{ scene: `kept@${'0b'.repeat(20)}` }] })],
		requests: [{ text, target: { scenes: ['asked'] } }, { text, target: { scenes: [] } }]
	});
	expect(found.ok && found.uses).toEqual([
		{ scene: 'kept', kind: '최종본', title: '보관본' }, { scene: 'asked', kind: '끝나지 않은 요청', title: '색을 바꿔 주세요' }
	]);
});

it('저장 전에 연 발표의 장면을 저장된 덱의 장면과 따로 센다', () => {
	const found = sceneUses({ ...none, decks: [deck('book', '책', [{ scene: 'saved' }])], presents: [deck('book', '책', [{ scene: 'saved' }, { scene: 'draft' }])] });
	const links = ['saved', 'draft', 'free'].map((id) => link(id));
	expect(unusedScenes(links.map(({ id }) => id), links, found.ok ? found.uses : [])).toEqual({
		scenes: [{ id: 'free', name: 'FREE', with: [] }],
		used: [{ id: 'saved', name: 'SAVED', users: '덱 「책」 · 저장 전에 연 발표 「책」' }, { id: 'draft', name: 'DRAFT', users: '저장 전에 연 발표 「책」' }]
	});
});

it('형식이 틀려 열 수 없는 덱도 장면을 세고, JSON이 아닌 덱이 있으면 어느 파일인지 알린다', () => {
	const odd = sceneUses({ ...none, decks: [file('decks/odd/deck.json', { segments: { a: { scene: 'odd-one' } } })] });
	expect(odd.ok && odd.uses).toEqual([{ scene: 'odd-one', kind: '덱', title: 'odd' }]);
	expect(sceneUses({ ...none, decks: [file('decks/cut/deck.json', '{"segments":[')] })).toEqual({ ok: false, path: 'decks/cut/deck.json' });
});

it('라이브러리가 쓰는 장면은 쓰는 것이고, 커밋에 묶은 이름도 원래 장면으로 센다', () => {
	const library = [{ scene: 'wave', kind: '애셋', title: '물결' }, { scene: `river@${'0a'.repeat(20)}`, kind: '참고', title: '강' }];
	const found = sceneUses({ ...none, library });
	expect(found.ok && found.uses.map(({ scene }) => scene)).toEqual(['wave', 'river']);
	expect(unusedScenes(['river', 'wave', 'free'], ['river', 'wave', 'free'].map((id) => link(id)), found.ok ? found.uses : [])).toEqual({
		scenes: [{ id: 'free', name: 'FREE', with: [] }],
		used: [{ id: 'river', name: 'RIVER', users: '참고 「강」' }, { id: 'wave', name: 'WAVE', users: '애셋 「물결」' }]
	});
});

it('쓰는 장면의 원본과, 그 장면이 불러 쓰는 파일의 장면은 몇 다리를 건너도 쓰는 것이다', () => {
	const links = [link('variant', 'original'), link('original', 'shapes'), link('shapes'), link('free')];
	const { scenes, used } = unusedScenes(['free', 'original', 'shapes', 'variant'], links, [inDeck('variant')]);
	expect(scenes).toEqual([{ id: 'free', name: 'FREE', with: [] }]);
	expect(used.map(({ id, users }) => [id, users])).toEqual([
		['original', '슬라이드 「VARIANT」'], ['shapes', '슬라이드 「ORIGINAL」'], ['variant', '덱 「책」']
	]);
});

it('쓰지 않는 장면끼리 기대면 함께 삭제할 장면을 알리고, 서로 불러 써도 멈추지 않는다', () => {
	const links = [link('base'), link('one', 'base'), link('two', 'one'), link('left', 'right'), link('right', 'left')];
	const { scenes } = unusedScenes(links.map(({ id }) => id), links, []);
	expect(scenes.map((scene) => [scene.id, scene.with])).toEqual([
		['base', ['one', 'two']], ['one', ['two']], ['two', []], ['left', ['right']], ['right', ['left']]
	]);
});

it('서로 이어 기댄 장면이 천 장이어도 금방 가린다', () => {
	const ids = Array.from({ length: 1000 }, (_, index) => `s${index}`);
	const { scenes } = unusedScenes(ids, ids.map((id, index) => index ? link(id, ids[index - 1]) : link(id)), []);
	expect([scenes[0], scenes[1], scenes[999]].map((scene) => scene.with.length)).toEqual([999, 998, 0]);
});

it('허브의 기본 장면은 쓰지 않아도 목록에 넣지 않는다', () => {
	expect(unusedScenes(['mine'], [link('mine'), link('title')], []).scenes.map(({ id }) => id)).toEqual(['mine']);
});

it('쓰는 곳을 종류마다 제목 셋까지 적고 나머지는 개수로 적는다', () => {
	const uses = [...['하나', '둘', '둘', '셋', '넷', '다섯'].map((title) => inDeck('a', title)), { scene: 'a', kind: '최종본', title: '보관본' } as const];
	expect(unusedScenes(['a'], [link('a')], uses).used).toEqual([{ id: 'a', name: 'A', users: '덱 「하나」, 「둘」, 「셋」 외 2개 · 최종본 「보관본」' }]);
});
