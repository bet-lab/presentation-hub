import type { Command } from './command.model.ts';
import { Accepted, Duplicate, GATE_WINDOWS, Gate, LastCommand, StaleRestart } from './gate.model.ts';
import type { RestartId } from './session.values.ts';

/**
 * 한 번 누른 입력이 두 번 처리되지 않게 거른다. 지금과 다른 restart 의 명령은 앞 문서를 보고 보낸 것이다.
 * 같은 창에서 마지막으로 받은 번호보다 크지 않은 명령은 이미 받은 것이다. 받은 명령만 기억한다(거절한 것은 다시 와도 같은 이유로
 * 거절된다). 기억은 창마다 번호 하나이고, 창이 GATE_WINDOWS 를 넘으면 가장 오래 명령이 없던 창을 잊는다.
 */
export function decide(gate: Gate, command: Command, current: RestartId): Accepted | Duplicate | StaleRestart {
	if (!command.restart.equals(current)) return new StaleRestart();
	const last = gate.windows.find((w) => w.win.equals(command.win));
	if (last !== undefined && !command.seq.isAfter(last.seq)) return new Duplicate();
	const others = gate.windows.filter((w) => !w.win.equals(command.win));
	const kept = others.slice(Math.max(0, others.length - (GATE_WINDOWS - 1)));
	return new Accepted(new Gate([...kept, new LastCommand(command.win, command.seq)]));
}
