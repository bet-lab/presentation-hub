import { expect, it } from 'vitest';
import { crossedDeck } from './crossed-takes.wire.ts';

type Row = { id: string } & Record<string, unknown>;
const text = (...segments: Row[]) => JSON.stringify({ v: 1, id: 'talk', title: '덱', segments }, null, 2) + '\n';
const body = (title: string, more: object = {}) => ({ scene: 'title', props: { title, kicker: '머리' }, beats: [], ...more });
/** 버전마다의 모습. use의 것은 구간 자신이 갖고 나머지는 takes에 남는다. */
const using = (use: string, looks: Record<string, object>): Row => ({
	id: 's', ...looks[use],
	takes: Object.entries(looks).map(([id, look]) => ({ id, name: '버전 ' + id, ...(id === use ? { use: true } : look) }))
});
const old = { A: body('처음'), B: body('둘째') };
const edited = { A: body('처음', { notes: '고친 노트' }), B: old.B };
const base = using('A', old);
const more = { ...old, C: body('셋째') };
const alone = (look: object): Row => ({ id: 's', ...look });

const cases: [string, [Row, Row, Row], boolean][] = [
	['한쪽이 버전을 바꾸고 다른 쪽이 앞 버전을 고쳤다', [base, using('B', old), using('A', edited)], true],
	['쪽이 뒤바뀌어도 같다', [base, using('A', edited), using('B', old)], true],
	['두 버전의 모습이 같아도 버전이 다르면 엇갈린다', [
		using('A', { A: old.A, B: old.A }), using('B', { A: old.A, B: old.A }), using('A', { A: edited.A, B: old.A })
	], true],
	['둘이 서로 다른 버전으로 바꿨다', [using('A', more), using('B', more), using('C', more)], true],
	['버전이 없던 구간을 한쪽이 고치고, 다른 쪽은 새 모습을 더해 쓴다', [alone(old.A), using('B', old), alone(edited.A)], true],
	['버전만 바꾸고 다른 쪽은 그 구간을 그대로 뒀다', [base, using('B', old), base], false],
	['둘이 같은 버전으로 바꾸고 한쪽이 그것을 고쳤다', [base, using('B', old), using('B', { ...old, B: body('고친 둘째') })], false],
	['한쪽은 버전을 바꾸고 다른 쪽은 쓰지 않는 버전만 더했다', [base, using('B', old), using('A', more)], false],
	['버전을 바꾸지 않고 둘이 다른 칸을 고쳤다', [base, using('A', edited), using('A', { ...old, A: body('새 제목') })], false],
	['버전이 없는 구간을 둘이 고쳤다', [alone(old.A), alone(edited.A), alone(body('새 제목'))], false],
	['지금 모습을 남기기만 했고 다른 쪽이 그 모습을 고쳤다', [alone(old.A), using('B', { A: old.A, B: old.A }), alone(edited.A)], false],
	['남은 하나만 두고 버전을 정리했고 다른 쪽이 그 모습을 고쳤다', [base, alone(old.A), using('A', edited)], false]
];

it.each(cases)('%s', (_, [before, ours, theirs], crossed) => {
	const rest = { id: 'z', ...body('끝') };
	expect(crossedDeck({ base: text(before, rest), ours: text(ours, rest), theirs: text(theirs, rest) }) !== null).toBe(crossed);
});

it('엇갈린 구간만 쪽마다 다른 한 줄로 세우고, 그 줄을 그쪽의 구간 전체로 되돌린다', () => {
	const [ours, theirs] = [using('B', old), using('A', edited)];
	const other = { id: 'z', ...body('끝') };
	const found = crossedDeck({ base: text(base, other), ours: text(ours, other), theirs: text(other, theirs) });
	expect(found?.texts.ours).toContain('\n    "ours s",\n    {\n      "id": "z",');
	expect(found?.texts.theirs).toContain('\n    "theirs s"\n  ]');
	expect(new Set([found?.texts.base, found?.texts.ours, found?.texts.theirs].map((side) => /^ {4}"(\w+) s"/m.exec(side ?? '')?.[1])).size).toBe(3);
	// 되돌린 글은 처음의 원문과 바이트까지 같다. 열쇠의 차례도 바뀌지 않는다
	expect(found?.whole(found.texts.ours)).toBe(text(ours, other));
	expect(found?.whole(found.texts.theirs)).toBe(text(other, theirs));
	expect(found?.whole('<<<<<<< HEAD\n    "ours s",\n=======\n')).toBe('<<<<<<< HEAD\n    ' + JSON.stringify(ours, null, 2).replaceAll('\n', '\n    ') + ',\n=======\n');
});

it('덱으로 읽을 수 없는 쪽이 있거나 구간이 한쪽에 없으면 판정하지 않는다', () => {
	const [ours, theirs] = [text(using('B', old)), text(using('A', edited))];
	expect(crossedDeck({ base: text(base), ours, theirs: '{' })).toBeNull();
	expect(crossedDeck({ base: '[]', ours, theirs })).toBeNull();
	expect(crossedDeck({ base: text(base), ours: text({ id: 'z', ...body('끝') }), theirs })).toBeNull();
});
