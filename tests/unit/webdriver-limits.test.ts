import { expect, it } from 'vitest';
import { COMMAND_LIMIT_MS, SESSION_LIMIT_MS, commandLimit } from '../safari/webdriver.ts';

// vitest.config.ts 의 safari 프로젝트가 시험과 훅에 주는 시간(ms)
const SAFARI_TEST_TIMEOUT_MS = 300_000;

it('gives POST /session its own limit, above the other commands and below the Safari test timeout', () => {
	expect(commandLimit('POST', '/session')).toBe(SESSION_LIMIT_MS);
	expect(SESSION_LIMIT_MS).toBeGreaterThan(COMMAND_LIMIT_MS);
	expect(SESSION_LIMIT_MS).toBeLessThan(SAFARI_TEST_TIMEOUT_MS);
});

it.each([
	['POST', '/session/abc/url'],
	['POST', '/session/abc/execute/sync'],
	['DELETE', '/session/abc'],
	['GET', '/status']
])('keeps the 60 s limit for %s %s', (method, path) => {
	expect(commandLimit(method, path)).toBe(COMMAND_LIMIT_MS);
	expect(COMMAND_LIMIT_MS).toBe(60_000);
});
