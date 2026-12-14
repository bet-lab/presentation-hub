import type { Command } from './command.model.ts';
import { Accepted, Duplicate, Gate, StaleRestart } from './gate.model.ts';
import type { RestartId } from './session.values.ts';

/**
 * 한 번 누른 입력이 두 번 처리되지 않게 거른다. 지금과 다른 restart 의 명령은 앞 문서를 보고 보낸 것이다.
 * 받은 명령만 기억한다. 거절한 것은 다시 와도 같은 이유로 거절된다.
 */
export function decide(gate: Gate, command: Command, current: RestartId): Accepted | Duplicate | StaleRestart {
	if (!command.restart.equals(current)) return new StaleRestart();
	const seen = gate.seen.some((c) => c.win.equals(command.win) && c.seq.equals(command.seq));
	if (seen) return new Duplicate();
	return new Accepted(new Gate([...gate.seen, command]));
}
