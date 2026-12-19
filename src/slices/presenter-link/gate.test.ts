import { describe, expect, it } from 'vitest';
import { Command, GoTo, Next, ResetClock } from './command.model.ts';
import { Accepted, Duplicate, GATE_WINDOWS, Gate, StaleRestart } from './gate.model.ts';
import { decide } from './gate.decide.ts';
import { CommandSeq, InvalidId, InvalidNumber, RestartId, StopIndex, WindowId } from './session.values.ts';

const restart = (raw: string): RestartId => {
	const id = RestartId.parse(raw);
	if (id instanceof InvalidId) throw new Error('재시작 번호가 아니다');
	return id;
};
const win = (raw: string): WindowId => {
	const id = WindowId.parse(raw);
	if (id instanceof InvalidId) throw new Error('창 id 가 아니다');
	return id;
};
const seq = (n: number): CommandSeq => {
	const s = CommandSeq.parse(n);
	if (s instanceof InvalidNumber) throw new Error('일련번호가 아니다');
	return s;
};

const command = (w: string, n: number, r: string): Command =>
	new Command(win(w), seq(n), restart(r), new Next());

describe('명령 관문', () => {
	it('같은 (win, seq) 는 한 번만 Accepted 이고 두 번째는 Duplicate 다', () => {
		const current = restart('r1');
		const first = decide(Gate.empty(), command('w', 1, 'r1'), current);
		expect(first).toBeInstanceOf(Accepted);
		if (!(first instanceof Accepted)) return;
		expect(decide(first.gate, command('w', 1, 'r1'), current)).toBeInstanceOf(Duplicate);
	});

	it('창이 다르거나 일련번호가 다르면 새 명령이다', () => {
		const current = restart('r1');
		const first = decide(Gate.empty(), command('w', 1, 'r1'), current);
		if (!(first instanceof Accepted)) throw new Error('받아야 한다');
		expect(decide(first.gate, command('v', 1, 'r1'), current)).toBeInstanceOf(Accepted);
		expect(decide(first.gate, command('w', 2, 'r1'), current)).toBeInstanceOf(Accepted);
	});

	it('restart 가 지금과 다른 명령은 StaleRestart 다', () => {
		const result = decide(Gate.empty(), command('w', 1, 'old'), restart('r1'));
		expect(result).toBeInstanceOf(StaleRestart);
	});

	it('StaleRestart 는 본 것으로 치지 않는다', () => {
		const current = restart('r1');
		// 이미 하나를 받은 관문에 같은 (win, seq) 의 옛 restart 명령을 넣는다
		const first = decide(Gate.empty(), command('w', 0, 'r1'), current);
		if (!(first instanceof Accepted)) throw new Error('받아야 한다');
		const gate = first.gate;
		expect(decide(gate, command('w', 1, 'old'), current)).toBeInstanceOf(StaleRestart);
		// 관문은 그대로이고, 같은 (win, seq) 의 지금 restart 명령은 새 명령으로 받는다
		expect(gate.windows).toHaveLength(1);
		expect(decide(gate, command('w', 1, 'r1'), current)).toBeInstanceOf(Accepted);
	});

	it('이미 받은 (win, seq) 라도 옛 restart 의 명령은 Duplicate 가 아니라 StaleRestart 다', () => {
		const current = restart('r1');
		const first = decide(Gate.empty(), command('w', 1, 'r1'), current);
		if (!(first instanceof Accepted)) throw new Error('받아야 한다');
		expect(decide(first.gate, command('w', 1, 'old'), current)).toBeInstanceOf(StaleRestart);
	});

	it('받은 뒤의 Gate 는 새 값이고 앞의 Gate 는 바뀌지 않는다', () => {
		const current = restart('r1');
		const gate = Gate.empty();
		const first = decide(gate, command('w', 1, 'r1'), current);
		if (!(first instanceof Accepted)) throw new Error('받아야 한다');
		expect(first.gate).not.toBe(gate);
		expect(decide(gate, command('w', 1, 'r1'), current)).toBeInstanceOf(Accepted);
	});

	it('같은 창에서 마지막으로 받은 번호보다 작은 명령은 이미 받은 것이라 Duplicate 다', () => {
		const current = restart('r1');
		const first = decide(Gate.empty(), command('w', 1, 'r1'), current);
		if (!(first instanceof Accepted)) throw new Error('받아야 한다');
		const second = decide(first.gate, command('w', 2, 'r1'), current);
		if (!(second instanceof Accepted)) throw new Error('받아야 한다');
		expect(decide(second.gate, command('w', 1, 'r1'), current)).toBeInstanceOf(Duplicate);
		expect(decide(second.gate, command('w', 2, 'r1'), current)).toBeInstanceOf(Duplicate);
		expect(decide(second.gate, command('w', 3, 'r1'), current)).toBeInstanceOf(Accepted);
	});

	it('기억은 창마다 하나라 명령을 아무리 받아도 창 수만큼만 남는다', () => {
		const current = restart('r1');
		let gate = Gate.empty();
		for (let n = 1; n <= 500; n++) {
			const next = decide(gate, command(n % 2 === 0 ? 'w' : 'v', n, 'r1'), current);
			if (!(next instanceof Accepted)) throw new Error('받아야 한다');
			gate = next.gate;
		}
		expect(gate.windows).toHaveLength(2);
	});

	it(`창이 ${GATE_WINDOWS} 개를 넘으면 가장 오래 명령이 없던 창부터 잊는다`, () => {
		const current = restart('r1');
		let gate = Gate.empty();
		for (let n = 0; n <= GATE_WINDOWS; n++) {
			const next = decide(gate, command(`w${n}`, 5, 'r1'), current);
			if (!(next instanceof Accepted)) throw new Error('받아야 한다');
			gate = next.gate;
		}
		expect(gate.windows).toHaveLength(GATE_WINDOWS);
		// 맨 처음 창은 잊었고, 둘째 창은 기억한다
		expect(decide(gate, command('w0', 5, 'r1'), current)).toBeInstanceOf(Accepted);
		expect(decide(gate, command('w1', 5, 'r1'), current)).toBeInstanceOf(Duplicate);
	});

	it('명령을 받은 창은 맨 뒤로 가서 잊히는 차례가 늦어진다', () => {
		const current = restart('r1');
		let gate = Gate.empty();
		const take = (w: string, n: number): void => {
			const next = decide(gate, command(w, n, 'r1'), current);
			if (!(next instanceof Accepted)) throw new Error('받아야 한다');
			gate = next.gate;
		};
		for (let n = 0; n < GATE_WINDOWS; n++) take(`w${n}`, 1);
		take('w0', 2); // 가장 오래된 창이 다시 보낸다
		take('new', 1); // 창이 하나 넘친다
		expect(decide(gate, command('w0', 2, 'r1'), current)).toBeInstanceOf(Duplicate);
		expect(decide(gate, command('w1', 1, 'r1'), current)).toBeInstanceOf(Accepted);
	});

	it('GoTo·ResetClock 도 같은 관문을 지난다', () => {
		const current = restart('r1');
		const at = StopIndex.parse(2);
		if (at instanceof InvalidNumber) throw new Error('자리가 아니다');
		const go = new Command(win('w'), seq(1), current, new GoTo(at));
		const reset = new Command(win('w'), seq(2), current, new ResetClock());
		const a = decide(Gate.empty(), go, current);
		if (!(a instanceof Accepted)) throw new Error('받아야 한다');
		expect(decide(a.gate, reset, current)).toBeInstanceOf(Accepted);
		expect(decide(a.gate, go, current)).toBeInstanceOf(Duplicate);
	});
});
