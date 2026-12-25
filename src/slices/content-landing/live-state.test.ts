import { expect, it } from 'vitest';
import { createLiveState } from './live-state.server.ts';
import type { WriteInspection } from './write.wire.ts';

const result = (problem: WriteInspection['problem']): WriteInspection => ({ head: 'a', paths: [], changes: [], problem });
const clean = async () => result(null);

function setup() {
	const clock = { now: 1000 };
	return { clock, state: createLiveState(() => clock.now) };
}

it('바뀐 것이 없다고 확인한 대조만 시작한 때부터 20초 동안 함께 쓴다', async () => {
	const { clock, state } = setup();
	expect(state.recentlyClean()).toBe(false);
	await state.inspect(async () => { clock.now += 3000; return result(null); });
	expect(state.recentlyClean()).toBe(true);
	clock.now = 20_999;
	expect(state.recentlyClean()).toBe(true);
	clock.now = 21_000;
	expect(state.recentlyClean()).toBe(false);
});

it.each<[string, () => Promise<WriteInspection>]>([
	['외부 변경을 찾은', async () => result('external')],
	['중단 기록을 찾은', async () => result('journal')],
	['끝내지 못한', async () => { throw new Error('읽지 못함'); }]
])('%s 대조가 끝나면 앞서 확인한 값을 잊는다', async (_, compare) => {
	const { clock, state } = setup();
	await state.inspect(clean);
	clock.now += 1;
	await state.inspect(compare).catch(() => {});
	expect(state.recentlyClean()).toBe(false);
});

it('늦게 끝난 앞선 대조는 뒤에 시작한 대조의 결과를 덮지 않는다', async () => {
	const { clock, state } = setup();
	const slow = Promise.withResolvers<WriteInspection>();
	const early = state.inspect(() => slow.promise);
	clock.now += 1;
	await state.inspect(async () => result('external'));
	slow.resolve(result(null));
	await early;
	expect(state.recentlyClean()).toBe(false);
});

it('쓰기 차례가 끝나면 그 전의 값과 차례에 걸친 대조를 쓰지 않는다', async () => {
	const { state } = setup();
	const before = Promise.withResolvers<WriteInspection>();
	const during = Promise.withResolvers<WriteInspection>();
	await state.inspect(clean);
	const early = state.inspect(() => before.promise);
	const saving = Promise.withResolvers<void>();
	const turn = state.write(() => saving.promise);
	// 쓰는 동안에는 쓰기를 시작하기 전에 확인한 값이 남아 있다.
	expect(state.recentlyClean()).toBe(true);
	const late = state.inspect(() => during.promise);
	before.resolve(result(null));
	await early;
	saving.resolve();
	await turn;
	during.resolve(result(null));
	await late;
	expect(state.recentlyClean()).toBe(false);
	await state.inspect(clean);
	expect(state.recentlyClean()).toBe(true);
});

it('실패한 쓰기 차례도 앞서 확인한 값을 잊는다', async () => {
	const { state } = setup();
	await state.inspect(clean);
	await state.write(async () => { throw new Error('저장 실패'); }).catch(() => {});
	expect(state.recentlyClean()).toBe(false);
});

it('긴 쓰기 차례가 도는 동안에는 시작할 때 확인한 값을 끝까지 쓰고, 오래된 값은 되살리지 않는다', async () => {
	const { clock, state } = setup();
	const turn = async (seen: boolean) => {
		await state.write(async () => {
			clock.now += 60_000;
			expect(state.recentlyClean()).toBe(seen);
		});
		expect(state.recentlyClean()).toBe(false);
	};
	await state.inspect(clean);
	await turn(true);
	await state.inspect(clean);
	clock.now += 20_000;
	await turn(false);
});

it('차례 안의 단계가 끝날 때마다 그 답으로 바꾼다', async () => {
	const { state } = setup();
	const report = (problem: WriteInspection['problem']) => async () => ({ head: 'a', paths: [], problem });
	await state.write(async () => {
		expect(state.recentlyClean()).toBe(false);
		await state.step(report(null));
		expect(state.recentlyClean()).toBe(true);
		const saving = Promise.withResolvers<Awaited<ReturnType<ReturnType<typeof report>>>>();
		const step = state.step(() => saving.promise);
		// 저장하는 동안의 기록과 잠금은 중단이 아니다.
		expect(state.recentlyClean()).toBe(true);
		saving.resolve({ head: 'b', paths: [], problem: 'journal' });
		await step;
		expect(state.recentlyClean()).toBe(false);
		await state.step(report(null));
		await state.step(async () => { throw new Error('허가가 사라짐'); }).catch(() => {});
		expect(state.recentlyClean()).toBe(false);
	});
});

it('큐에서 기다리는 쓰기부터 끝난 쓰기까지 센다', async () => {
	const { state } = setup();
	const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	expect(state.busy()).toBe(false);
	const turns = [state.queued(first.promise), state.queued(second.promise).catch(() => {})];
	expect(state.busy()).toBe(true);
	first.resolve();
	await turns[0];
	expect(state.busy()).toBe(true);
	second.reject(new Error('저장 실패'));
	await turns[1];
	expect(state.busy()).toBe(false);
});
