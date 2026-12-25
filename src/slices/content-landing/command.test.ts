import { expect, it } from 'vitest';
import { hubCommand } from './command.server.ts';

it('이어서 실행할 명령은 셸의 HUB_SERVER가 무엇이든 같은 서버로 간다', () => {
	const [home, away] = ['http://127.0.0.1:3000', 'http://127.0.0.1:4100'];
	expect(hubCommand(new URL(home), {})).toBe('hub');
	expect(hubCommand(new URL(home), { HUB_SERVER: home })).toBe('hub');
	expect(hubCommand(new URL(home), { HUB_SERVER: away })).toBe(`HUB_SERVER=${home} hub`);
	expect(hubCommand(new URL(away), { HUB_SERVER: away })).toBe(`HUB_SERVER=${away} hub`);
});
