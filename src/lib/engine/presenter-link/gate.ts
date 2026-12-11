import type { Command } from './protocol.ts';

// 발표 화면이 명령을 거른다. 같은 (win, seq)는 한 번만, 지금과 다른 restart 의 명령은 받지 않는다.
export function createCommandGate(): { accept(cmd: Command, restart: string): boolean } {
	const seen = new Set<string>();
	return {
		accept(cmd, restart) {
			if (cmd.restart !== restart) return false;
			const key = `${cmd.win}\u0000${cmd.seq}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		}
	};
}
