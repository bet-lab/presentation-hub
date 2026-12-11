import { describe, expect, it } from 'vitest';
import { createCommandGate } from '#lib/engine/presenter-link/gate.ts';
import type { Command } from '#lib/engine/presenter-link/protocol.ts';

const cmd = (over: Partial<Command> = {}): Command =>
	({ win: 'w', seq: 1, restart: 'r', kind: 'next', ...over }) as Command;

describe('command gate', () => {
	it('accepts a command once per (win, seq)', () => {
		const g = createCommandGate();
		expect(g.accept(cmd(), 'r')).toBe(true);
		expect(g.accept(cmd(), 'r')).toBe(false);
		expect(g.accept(cmd({ seq: 2 }), 'r')).toBe(true);
		expect(g.accept(cmd({ win: 'v' }), 'r')).toBe(true);
	});

	it('rejects a command carrying an old restart', () => {
		const g = createCommandGate();
		expect(g.accept(cmd({ restart: 'old' }), 'r')).toBe(false);
		// 거절한 것은 처리한 것으로 치지 않는다
		expect(g.accept(cmd(), 'r')).toBe(true);
	});
});
