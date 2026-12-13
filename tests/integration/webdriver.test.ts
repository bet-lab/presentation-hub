import { describe, expect, it } from 'vitest';
import {
	COMMAND_LIMIT_MS,
	SESSION_LIMIT_MS,
	commandLimit,
	keyValue,
	ownedAutomationSafari,
	parseProcesses,
	refuseToStart
} from '../safari/webdriver.ts';

// 실제 Safari 시험의 WebDriver 도움 함수 가운데 Safari 없이 볼 수 있는 것.

// vitest.config.ts 의 safari 프로젝트가 시험과 훅에 주는 시간(ms)
const SAFARI_TEST_TIMEOUT_MS = 300_000;

describe('명령 하나의 제한 시간', () => {
	it('세션을 여는 POST /session 은 다른 명령보다 길고, Safari 시험의 제한 시간보다 짧다', () => {
		expect(commandLimit('POST', '/session')).toBe(SESSION_LIMIT_MS);
		expect(SESSION_LIMIT_MS).toBeGreaterThan(COMMAND_LIMIT_MS);
		expect(SESSION_LIMIT_MS).toBeLessThan(SAFARI_TEST_TIMEOUT_MS);
	});

	it.each([
		['POST', '/session/abc/url'],
		['POST', '/session/abc/execute/sync'],
		['DELETE', '/session/abc'],
		['GET', '/status']
	])('%s %s 는 60 초다', (method, path) => {
		expect(commandLimit(method, path)).toBe(COMMAND_LIMIT_MS);
		expect(COMMAND_LIMIT_MS).toBe(60_000);
	});
});

describe('키 값', () => {
	it('글자 키는 소문자, 특수 키는 W3C 키 표의 값이다', () => {
		expect(keyValue('KeyP')).toBe('p');
		expect(keyValue('ArrowRight')).toBe('');
		expect(keyValue('ArrowLeft')).toBe('');
		expect(keyValue('Space')).toBe('');
		expect(() => keyValue('F13')).toThrow(/F13/);
	});
});

// ps -axww -o pid=,args= 의 출력 꼴
const SAFARI = '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari';
const PS = [
	`  874 ${SAFARI.replace('MacOS/Safari', 'Extensions/SafariWidgetExtension.appex/Contents/MacOS/SafariWidgetExtension')} -LaunchArguments x`,
	' 1738 /System/Cryptexes/App/usr/libexec/com.apple.Safari.History',
	` 4100 ${SAFARI}`,
	` 4200 ${SAFARI} -psn_0_123`,
	` 5100 ${SAFARI} --automation`,
	' 5200 /Applications/Safari.app/Contents/MacOS/Safari --automation',
	' 6100 /usr/bin/safaridriver --port 4444',
	' 6200 /usr/bin/safaridriver-helper',
	''
].join('\n');

describe('프로세스 읽기', () => {
	it('Safari 본체만 골라 자동화 Safari 인지 가르고, safaridriver 를 따로 센다', () => {
		expect(parseProcesses(PS)).toEqual({
			safari: [
				{ pid: 4100, automation: false },
				{ pid: 4200, automation: false },
				{ pid: 5100, automation: true },
				{ pid: 5200, automation: true }
			],
			drivers: [6100]
		});
	});

	it('Safari 도 드라이버도 없으면 시작한다', () => {
		expect(refuseToStart({ safari: [], drivers: [] })).toBeNull();
	});

	it('쓰던 Safari 가 떠 있으면 건드리지 않고 까닭을 적어 멈춘다', () => {
		const reason = refuseToStart({ safari: [{ pid: 4100, automation: false }], drivers: [] });
		expect(reason).toMatch(/쓰던 Safari/);
		expect(reason).toMatch(/4100/);
	});

	it('이 시험이 띄우지 않은 자동화 Safari 나 safaridriver 가 있어도 멈춘다', () => {
		expect(refuseToStart({ safari: [{ pid: 5100, automation: true }], drivers: [] })).toMatch(/5100/);
		expect(refuseToStart({ safari: [], drivers: [6100] })).toMatch(/safaridriver.*6100/);
	});

	it('정리할 것은 시작한 뒤에 새로 생긴 자동화 Safari 뿐이다', () => {
		const after = parseProcesses(PS);
		expect(ownedAutomationSafari([5100], after)).toEqual([5200]);
		expect(ownedAutomationSafari([], after)).toEqual([5100, 5200]);
	});
});
