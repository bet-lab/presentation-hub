import { describe, expect, it } from 'vitest';
import {
	COMMAND_LIMIT_MS,
	KILL_LIMIT_MS,
	PS_LIMIT_MS,
	QUIT_LIMIT_MS,
	SESSION_LIMIT_MS,
	WebDriver,
	claimAutomationSafari,
	commandLimit,
	keyValue,
	parseProcessList,
	presence,
	readProcessList,
	refuseToStart,
	signalWith,
	type DriverProcess,
	type Host,
	type ProcessInfo
} from '../safari/webdriver.ts';

// 실제 Safari 시험의 WebDriver 도움 함수. Safari 없이 모의 프로세스 목록과 모의 HTTP 로 실제 start()·quit() 를 돌린다.
// 모의 신호는 운영체제로 보내지 않고 적기만 한다. 규칙은 하나다. 이 실행의 것임을 증명한 Safari 에만 신호를 보낸다.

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

const SAFARI = '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari';
const T1 = 'Sun Dec 13 11:00:00 2026';
const T2 = 'Sun Dec 13 11:05:00 2026';
const T3 = 'Sun Dec 13 11:06:00 2026';

const proc = (pid: number, args: string, startedAt = T1): ProcessInfo => ({ pid, startedAt, args });
const everyday = (pid: number, at = T1) => proc(pid, `${SAFARI} -psn_0_1`, at);
const AUTOMATION_ARGS = `${SAFARI} -ApplePersistenceIgnoreStateQuietly YES --automation`;
const automation = (pid: number, at = T1) => proc(pid, AUTOMATION_ARGS, at);
const driverProc = (pid: number) => proc(pid, '/usr/bin/safaridriver --port 4444');
/** 증명 시험의 이 실행의 드라이버: 핸들 pid 6000, 끝나지 않았다. 그 줄(MY_DRIVER)은 세션 전후 목록에 모두 있다 */
const ME = { pid: 6000, exited: false };
const MY_DRIVER = driverProc(6000);

describe('프로세스 읽기', () => {
	const SELF = 777;
	const selfRow = ` ${SELF} Sun Dec 13 11:00:00 2026     /usr/local/bin/node vitest`;

	it('ps 의 pid·lstart·args 한 줄을 그대로 읽는다. 꼴이 다른 줄은 건너뛴다', () => {
		const text = [
			`  874 Sat Dec 12 15:00:12 2026     ${SAFARI.replace('MacOS/Safari', 'Extensions/W.appex/Contents/MacOS/W')} -x`,
			` 5100 Sun Dec  3 09:01:02 2026     ${AUTOMATION_ARGS}`,
			' 6100 Sun Dec 13 11:00:00 2026     safaridriver --port 4444',
			' 6200 Sun Dec 13 11:00:00 2026     (Safari)',
			' 7100 Sun Dec 13 11:00:00 2026     /Applications/My Tools/printf x',
			' 8100 only-args',
			''
		].join('\n');
		expect(parseProcessList(text)).toEqual([
			{ pid: 874, startedAt: 'Sat Dec 12 15:00:12 2026', args: `${SAFARI.replace('MacOS/Safari', 'Extensions/W.appex/Contents/MacOS/W')} -x` },
			{ pid: 5100, startedAt: 'Sun Dec  3 09:01:02 2026', args: AUTOMATION_ARGS },
			{ pid: 6100, startedAt: T1, args: 'safaridriver --port 4444' },
			{ pid: 6200, startedAt: T1, args: '(Safari)' },
			{ pid: 7100, startedAt: T1, args: '/Applications/My Tools/printf x' }
		]);
	});

	it('자기 pid 가 든 목록만 읽은 것으로 본다', () => {
		expect(readProcessList(selfRow, SELF).map((p) => p.pid)).toEqual([SELF]);
		expect(() => readProcessList('', SELF)).toThrow(/프로세스 목록을 읽지 못했다/);
		expect(() => readProcessList(selfRow, SELF + 1)).toThrow(/프로세스 목록을 읽지 못했다/);
	});

	it('한국어 로캘의 ps 출력은 빈 목록이 아니라 조회 실패다', () => {
		const text = [
			` ${SELF} 2026년 12월 13일 일요일 12시 27분 52초     /usr/local/bin/node vitest`,
			` 5100 2026년 12월 13일 일요일 12시 20분 01초     ${SAFARI} -psn_0_1`
		].join('\n');
		expect(() => readProcessList(text, SELF)).toThrow(/프로세스 목록을 읽지 못했다/);
	});

	it('Safari 는 첫 낱말이 앱 경로인 것뿐이다. 다른 프로그램의 인자에 든 Safari 경로는 Safari 가 아니다', () => {
		expect(refuseToStart([])).toBeNull();
		expect(refuseToStart([proc(4400, `/usr/bin/other ${SAFARI} --automation`)])).toBeNull();
		expect(refuseToStart([proc(4400, `/usr/bin/printf ${SAFARI}`)])).toBeNull();
		// 이름에 Safari 가 든 도우미는 넘긴다
		expect(refuseToStart([proc(5200, '/System/Library/PrivateFrameworks/Safari.framework/SafariLaunchAgent')])).toBeNull();
	});

	it('표시가 온전하지 않은 Safari 는 쓰던 Safari 이거나 잘려 보이는 자동화 Safari 일 수 있다고 알리고 건드리지 않는다', () => {
		const reason = refuseToStart([proc(5100, `${SAFARI} --automat`)]);
		expect(reason).toMatch(/쓰던 Safari 이거나 명령줄이 잘려 보이는 자동화 Safari.*5100.*건드리지 않는다/);
		expect(reason).toMatch(/쓰던 Safari 이면 직접 끄고\(Safari > Safari 종료\).*아니면 docs\/checks\/safari-manual\.md/);
	});

	it('자동화 표시는 따로 선 --automation 낱말뿐이다', () => {
		// 잘린 표시나 다른 낱말에 붙은 표시는 자동화 Safari 가 아니다(쓰던 Safari 로 본다)
		expect(refuseToStart([proc(5100, `${SAFARI} --automat`)])).toMatch(/쓰던 Safari.*5100/);
		expect(refuseToStart([proc(5100, `${SAFARI} x--automation`)])).toMatch(/쓰던 Safari.*5100/);
		expect(refuseToStart([proc(5100, `${SAFARI} --automation`)])).toMatch(/이 실행 전부터.*자동화 Safari.*5100/);
	});

	it('safaridriver 는 첫 낱말의 이름으로 가린다', () => {
		expect(refuseToStart([driverProc(6100)])).toMatch(/safaridriver.*6100/);
		expect(refuseToStart([proc(6100, 'safaridriver --port 1')])).toMatch(/safaridriver.*6100/);
		expect(refuseToStart([proc(6100, '/usr/bin/other safaridriver')])).toBeNull();
	});

	it('쓰던 Safari 는 직접 끄고, 전부터 있던 자동화 Safari·safaridriver 는 쓰는 것을 확인하고 기다리라고 한다', () => {
		const everydayReason = refuseToStart([everyday(4100)]);
		expect(everydayReason).toMatch(/쓰던 Safari.*4100.*건드리지 않는다.*Safari 종료.*다시 돌린다/);
		const leftover = refuseToStart([automation(5100), driverProc(6100)]);
		expect(leftover).toMatch(/이 실행 전부터.*자동화 Safari\(pid 5100\).*safaridriver\(pid 6100\)/);
		expect(leftover).toMatch(/다른 Safari 시험이나 다른 프로그램.*기다렸다가 다시 돌린다.*확실할 때만 끈다/);
	});

	it('명령줄을 읽을 수 없는 Safari 같은 줄이 있으면 잠시 기다렸다가 다시 돌리라고 멈춘다', () => {
		for (const args of ['(Safari)', 'Safari', 'Safari -x', '(safaridriver)'])
			expect(refuseToStart([proc(5300, args)]), args).toMatch(/명령줄을 읽을 수 없는.*5300.*잠시 기다렸다가.*ps -p/);
	});

	it('괄호 없는 safaridriver 는 보통 드라이버 줄이고, 비어 있는 pid 목록은 말에 넣지 않는다', () => {
		const before = [proc(6000, 'safaridriver --port 4444')];
		for (const args of ['Safari', '(Safari)', 'safaridriver', '(safaridriver)', 'safaridriver --port 4446', `${SAFARI} --automat`, AUTOMATION_ARGS]) {
			const row = proc(4100001, args);
			const refused = refuseToStart([row]);
			const claim = claimAutomationSafari(before, [...before, row], ME);
			expect(`${refused ?? ''} ${claim.unclear ?? ''}`, args).not.toMatch(/\(pid \)/);
		}
		expect(refuseToStart([proc(4100001, 'safaridriver')])).toMatch(/이 실행 전부터 safaridriver\(pid 4100001\)/);
		expect(refuseToStart([proc(4100001, 'safaridriver')])).not.toMatch(/명령줄을 읽을 수 없는/);
		// 새로 뜬 다른 드라이버만 있고 Safari 후보가 없으면 가질 것도 알 수 없는 것도 없다
		expect(claimAutomationSafari(before, [...before, proc(4100001, 'safaridriver')], ME)).toEqual({ owned: null, unclear: null });
	});

	it('끝나는 다른 프로그램의 괄호 줄은 Safari 같은 줄이 아니다(실제 Safari 실행에서 본 꼴)', () => {
		for (const args of ['(node)', '(sh)', '(esbuild)']) {
			expect(refuseToStart([proc(5300, args)]), args).toBeNull();
			expect(claimAutomationSafari([MY_DRIVER], [MY_DRIVER, automation(5100), proc(5300, args)], ME).owned?.pid, args).toBe(5100);
		}
	});

	it('세션 전후 목록에서 새로 생긴 자동화 Safari 가 하나이고 다른 드라이버가 없을 때만 이 실행의 후보로 고른다', () => {
		const before = [everyday(4300), MY_DRIVER];
		const mine = automation(5100, T2);
		expect(claimAutomationSafari(before, [...before, mine], ME)).toEqual({ owned: mine, unclear: null });
		// 아무것도 생기지 않았다
		expect(claimAutomationSafari(before, before, ME)).toEqual({ owned: null, unclear: null });
		// pid 가 같아도 시작 시각이 다르면 새 프로세스다
		const reused = automation(4300, T2);
		expect(claimAutomationSafari(before, [reused, MY_DRIVER], ME).owned).toEqual(reused);
	});

	it('새 자동화 Safari 가 둘 이상이거나, 다른 safaridriver 가 돌거나, 읽을 수 없는 줄이 새로 생기면 아무것도 갖지 않는다', () => {
		const two = claimAutomationSafari([MY_DRIVER], [MY_DRIVER, automation(5100), automation(5200)], ME);
		expect(two.owned).toBeNull();
		expect(two.unclear).toMatch(/5100.*5200/);
		const foreignDriver = claimAutomationSafari([MY_DRIVER], [MY_DRIVER, automation(5100), driverProc(6100)], ME);
		expect(foreignDriver.owned).toBeNull();
		expect(foreignDriver.unclear).toMatch(/6100/);
		const unreadable = claimAutomationSafari([MY_DRIVER], [MY_DRIVER, automation(5100), proc(5300, '(Safari)')], ME);
		expect(unreadable.owned).toBeNull();
		expect(unreadable.unclear).toMatch(/명령줄을 읽을 수 없는.*5300/);
		// 표시가 잘렸거나 없는 새 Safari 도 후보다. 후보가 하나여도 자동화 Safari 가 아니면 갖지 않는다
		const short = claimAutomationSafari([MY_DRIVER], [MY_DRIVER, proc(5100, `${SAFARI} --automat`), automation(5200)], ME);
		expect(short.owned).toBeNull();
		expect(short.unclear).toMatch(/후보\(pid 5100, 5200\).*--automation 이 온전히 보이지 않는 줄\(pid 5100\)/);
		expect(claimAutomationSafari([MY_DRIVER], [MY_DRIVER, proc(5100, `${SAFARI} --automat`)], ME).owned).toBeNull();
		expect(claimAutomationSafari([MY_DRIVER], [MY_DRIVER, everyday(5100), automation(5200)], ME).owned).toBeNull();
		// 다른 드라이버가 돌면 후보가 하나여도 그 pid 를 함께 알린다
		expect(claimAutomationSafari([MY_DRIVER], [MY_DRIVER, automation(5100), driverProc(6100)], ME).unclear).toMatch(/후보\(pid 5100\).*safaridriver\(pid 6100\)/);
		// 요청 전부터 있던 읽을 수 없는 줄은 상관없다
		const old = proc(5300, '(Safari)');
		expect(claimAutomationSafari([old, MY_DRIVER], [old, MY_DRIVER, automation(5100)], ME).owned?.pid).toBe(5100);
	});

	it('이 실행의 드라이버는 요청 앞 목록에서 읽은 pid·시작 시각·명령줄로 가린다. 그 셋이 함께 맞지 않는 드라이버는 다른 드라이버다', () => {
		// 이 실행의 드라이버 40000(11:00:00, 포트 4444)과 그 Safari 가 세션 답 뒤에 끝나고, 다른 드라이버와 그 Safari 42002 가 떴다
		const own = proc(40000, 'safaridriver --port 4444');
		const NEXT = 'Sun Dec 13 11:01:10 2026';
		const theirs = automation(42002, 'Sun Dec 13 11:01:11 2026');
		for (const [pid, port] of [
			[45004, 4446],
			[40000, 4446],
			[40000, 4444]
		] as const) {
			const claim = claimAutomationSafari([own], [proc(pid, `safaridriver --port ${port}`, NEXT), theirs], { pid: 40000, exited: false });
			expect(claim.owned, `${pid}:${port}`).toBeNull();
			expect(claim.unclear, `${pid}:${port}`).toMatch(new RegExp(`후보\\(pid 42002\\).*다른 safaridriver\\(pid ${pid}\\)`));
		}
		// 요청 앞 목록에 이 실행의 드라이버 줄이 없으면 그 시작 시각을 몰라 증명하지 않는다
		const unseen = claimAutomationSafari([], [own, automation(5100, T2)], { pid: 40000, exited: false });
		expect(unseen.owned).toBeNull();
		expect(unseen.unclear).toMatch(/safaridriver\(pid 40000\) 가 요청 앞 목록에 보이지 않/);
		// 증명하는 때에 드라이버 핸들이 이미 끝났으면 증명하지 않는다
		const exited = claimAutomationSafari([own], [own, automation(5100, T2)], { pid: 40000, exited: true });
		expect(exited.owned).toBeNull();
		expect(exited.unclear).toMatch(/safaridriver\(pid 40000\) 가 이미 끝났다/);
		// 핸들은 끝나지 않았다는데 세션 뒤 목록에 같은 시작 시각으로 보이지 않아도 증명하지 않는다
		const vanished = claimAutomationSafari([own], [automation(5100, T2)], { pid: 40000, exited: false });
		expect(vanished.owned).toBeNull();
		expect(vanished.unclear).toMatch(/safaridriver\(pid 40000, 시작 Sun Dec 13 11:00:00 2026\) 가 세션 뒤 목록에 보이지 않/);
		// 셋이 모두 맞으면 갖는다
		expect(claimAutomationSafari([own], [own, automation(5100, T2)], { pid: 40000, exited: false }).owned?.pid).toBe(5100);
	});

	it('pid 와 시작 시각이 같아도 명령줄이 요청 앞과 다르면 이 실행의 드라이버로 보지 않는다', () => {
		const own = proc(40000, 'safaridriver --port 4444');
		for (const args of ['safaridriver --port 4446', '(safaridriver)', '/usr/bin/other']) {
			const claim = claimAutomationSafari([own], [proc(40000, args), automation(5100, T2)], { pid: 40000, exited: false });
			expect(claim.owned, args).toBeNull();
			expect(claim.unclear, args).toMatch(/safaridriver\(pid 40000, 시작 Sun Dec 13 11:00:00 2026\) 가 세션 뒤 목록에 보이지 않/);
		}
	});

	it('증명한 Safari 는 pid 와 시작 시각으로만 다시 찾는다(gone·same·unknown)', () => {
		const mine = automation(5100, T2);
		expect(presence([], mine)).toBe('gone');
		expect(presence([automation(5100, T3)], mine)).toBe('gone');
		expect(presence([automation(5100, T2)], mine)).toBe('same');
		// 같은 pid·시작 시각인데 자동화 Safari 임을 보이지 못하면 모른다. 내려간 것으로도, 그대로인 것으로도 보지 않는다
		for (const args of ['(Safari)', `${SAFARI} --automat`, `${SAFARI} -psn_0_1`, '/usr/bin/other --automation'])
			expect(presence([proc(5100, args, T2)], mine), args).toBe('unknown');
	});
});

describe('신호 보내기', () => {
	const failWith = (code: string) => () => {
		throw Object.assign(new Error(`kill ${code}`), { code });
	};

	it('이미 없는 프로세스(ESRCH)는 내려간 것으로 보고, 권한 오류(EPERM)와 다른 오류는 던진다', () => {
		expect(() => signalWith(failWith('ESRCH'))(4100001, 'SIGTERM')).not.toThrow();
		expect(() => signalWith(failWith('EPERM'))(4100001, 'SIGTERM')).toThrow(/EPERM/);
		expect(() => signalWith(failWith('EINVAL'))(4100001, 'SIGTERM')).toThrow(/EINVAL/);
		const sent: [number, string][] = [];
		signalWith((pid, sig) => void sent.push([pid, String(sig)]))(4100001, 'SIGTERM');
		expect(sent).toEqual([[4100001, 'SIGTERM']]);
	});
});

// ---------- 실제 start()·quit() 를 모의 호스트로 ----------

type Mode =
	| 'normal'
	| 'everyday'
	| 'missing'
	| 'disabled'
	| 'failed-late'
	| 'failed-after-session'
	| 'failed-delete'
	| 'concurrent'
	| 'lone-foreign-failed'
	| 'claim-read-failed'
	| 'after-read-failed'
	| 'pre-post'
	| 'exit-pre-post'
	| 'foreign-during'
	| 'missed'
	| 'replaced'
	| 'hang'
	| 'stubborn'
	| 'stubborn-replaced'
	| 'driver-stuck'
	| 'driver-fault'
	| 'eperm'
	| 'relookup-failed'
	| 'invalid-200'
	| 'invalid-200-error'
	| 'invalid-missing-caps'
	| 'invalid-empty-id'
	| 'driver-eperm'
	| 'args-incomplete'
	| 'exiting'
	| 'exiting-unknown'
	| 'split-identity'
	| 'incomplete-flag'
	| 'late-same'
	| 'late-gone'
	| 'slow-reads'
	| 'exit-during-stop'
	| 'late-start'
	| 'late-before'
	| 'late-claim'
	| 'late-report'
	| 'during-sleep'
	| 'resume-much-later'
	| 'split-at-5000'
	| 'short-claim-realistic-time'
	| 'unclear-then-unreadable'
	| 'invalid-then-unreadable'
	| 'fault-gone-exit'
	| 'fault-during-safari'
	| 'delete-exit-during-stop'
	| 'driver-eperm-fault'
	| 'driver-exited-at-claim'
	| 'reused-driver'
	| 'short-valid'
	| 'short-invalid'
	| 'mixed-short'
	| 'exit-release-fails'
	| 'session-gap'
	| 'session-gap-delete-ok'
	| 'port-reused-empty'
	| 'port-reused-value'
	| 'empty-handle'
	| 'no-value-url';

/** 세션 요청에 꼴이 다른 성공 답을 주는 길과 그 답 */
const INVALID_SESSION: Partial<Record<Mode, unknown>> = {
	'invalid-200': null,
	'invalid-200-error': { error: 'session not created' },
	'invalid-missing-caps': { sessionId: 'mock' },
	'invalid-empty-id': { sessionId: '', capabilities: {} }
};
/** 늦은 ps 가 답하는 데 걸리는 시간(ms). 모의 ps 는 준 제한 시간을 따르지 않는다. ps 한 번의 기한보다 길다 */
const LATE_PS_MS = PS_LIMIT_MS + 100;
/** slow-reads 의 ps 한 번이 걸리는 시간(ms) */
const STEADY_PS_MS = 1_300;
/** 몇째 ps 읽기가 제 기한(PS_LIMIT_MS)을 넘겨 답하는지. 1 시작 전, 2 요청 바로 앞, 3 세션 뒤(또는 실패 뒤 알림) */
const LATE_READ: Partial<Record<Mode, number>> = { 'late-start': 1, 'late-before': 2, 'late-claim': 3, 'late-report': 3 };

const DRIVER_PID = 4000000;
const MINE = 4100001;
const OTHER = 4200002;
const EVERYDAY = 4300003;
const OTHER_DRIVER = 4500004;

type Request = { command: string; signal: AbortSignal | null | undefined };
type Timeout = { ms: number; signal: AbortSignal };

type Fake = {
	host: Host;
	signals: [number, string][];
	timeouts: Timeout[];
	requests: Request[];
	commands(): string[];
	hooks: Set<() => void>;
	/** 훅을 모두 부른다. 그동안의 신호와 ps 읽기를 따로 적는다 */
	runHooks(): void;
	/** 훅이 도는 동안 보낸 신호와 읽은 ps 의 수 */
	hookSignals: [number, string][];
	hookReads(): number;
	processes(): ProcessInfo[];
	lockHeld(): boolean;
	/** 신호와 잠금 놓기의 차례 */
	order: string[];
	/** ps 에 준 제한 시간 */
	psLimits: number[];
	/** 내 Safari 에 SIGTERM 을 보낸 뒤의 ps 에 준 제한 시간 */
	limitsAfterTerm: number[];
	/** 끝날 때 훅이 알린 줄 */
	exitLines: string[];
};

function fakeHost(mode: Mode): Fake {
	let list: ProcessInfo[] = mode === 'everyday' ? [everyday(EVERYDAY)] : [];
	const signals: [number, string][] = [];
	const hookSignals: [number, string][] = [];
	const timeouts: Timeout[] = [];
	const requests: Request[] = [];
	const hooks = new Set<() => void>();
	let inHook = false;
	let hookReads = 0;
	let exitedDuringStop = false;
	let locked = false;
	let now = 1_000_000;
	let posted = false;
	let deleted = false;
	let failedReads = 0;
	let mineTermAt: number | null = null;
	let mineKilled = false;
	let mineTermed = false;
	let exitingReads = 0;
	let reads = 0;
	const order: string[] = [];
	const psLimits: number[] = [];
	const limitsAfterTerm: number[] = [];
	let swapped = false;
	const exitLines: string[] = [];
	const remove = (pid: number) => (list = list.filter((p) => p.pid !== pid));
	const replace = (pid: number, by: ProcessInfo) => (list = list.map((p) => (p.pid === pid ? by : p)));
	const runHooks = () => {
		inHook = true;
		try {
			for (const hook of [...hooks]) hook();
		} finally {
			inHook = false;
		}
	};
	const record = (pid: number, sig: string) => {
		signals.push([pid, sig]);
		if (inHook) hookSignals.push([pid, sig]);
		order.push(`signal ${pid} ${sig}`);
	};

	let driverExited = mode === 'missing';
	// 드라이버가 뜬 뒤 신호 밖에서 낸 오류
	const driverFaults: Error[] = ['driver-fault', 'fault-gone-exit', 'driver-eperm-fault'].includes(mode) ? [new Error('read ECONNRESET')] : [];
	const spawnDriver = (): DriverProcess => {
		let output = '';
		if (!driverExited) list.push(proc(DRIVER_PID, 'safaridriver --port 4444'));
		return {
			pid: mode === 'missing' ? undefined : DRIVER_PID,
			// 띄우지 못한 까닭은 실제처럼 다음 차례에야 온다
			spawned: async () => {
				await Promise.resolve();
				if (mode === 'missing') output = 'spawn safaridriver ENOENT';
			},
			exited: () => driverExited,
			output: () => output,
			faults: () => driverFaults,
			kill(sig) {
				record(DRIVER_PID, sig);
				// exit-during-stop: 정리의 SIGTERM 만 실패한다. 훅의 SIGTERM 은 보낸다(훅이 모은 실패를 알리는지 가리려고)
				if (mode === 'driver-eperm' || mode === 'driver-eperm-fault' || (mode === 'exit-during-stop' && !inHook))
					throw new Error(`safaridriver(pid ${DRIVER_PID}) 에 ${sig} 을 보내지 못했다: kill EPERM`);
				if (mode === 'driver-stuck' || inHook) return;
				driverExited = true;
				remove(DRIVER_PID);
			}
		};
	};

	const respond = async (url: string, init: RequestInit): Promise<Response> => {
		const path = new URL(url).pathname;
		const method = init.method ?? 'GET';
		requests.push({ command: `${method} ${path}`, signal: init.signal });
		if (path === '/status') {
			if (mode === 'exit-release-fails') {
				// 드라이버가 오류 없이 스스로 끝났고, 세션을 요청하기 전에 프로세스가 끝난다. 잠금을 놓는 일만 실패한다
				driverExited = true;
				remove(DRIVER_PID);
				runHooks();
				throw new Error('driver unavailable');
			}
			if (mode === 'fault-gone-exit') {
				// 드라이버가 오류를 낸 뒤 스스로 끝났고, 세션을 요청하기 전에 프로세스가 끝난다
				driverExited = true;
				remove(DRIVER_PID);
				runHooks();
				throw new Error('driver unavailable');
			}
			if (mode === 'pre-post' || mode === 'exit-pre-post') {
				// 세션을 요청하기 전에 다른 실행의 자동화 Safari 가 뜨고 내 드라이버가 끝났다
				list.push(automation(OTHER, T2));
				if (mode === 'exit-pre-post') runHooks();
				driverExited = true;
				remove(DRIVER_PID);
				throw new Error('driver unavailable');
			}
			return Response.json({ value: { ready: true } });
		}
		if (method === 'POST' && path === '/session') {
			posted = true;
			if (mode === 'hang')
				return new Promise((_, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
				});
			if (mode === 'disabled')
				return Response.json({ value: { error: 'session not created', message: 'Remote Automation is off' } }, { status: 500 });
			if (mode === 'concurrent' || mode === 'claim-read-failed') {
				// 다른 실행이 같은 사이에 세션을 얻었다
				list.push(automation(OTHER, T2), driverProc(OTHER_DRIVER));
				return Response.json({ value: { error: 'session not created', message: 'busy' } }, { status: 500 });
			}
			if (mode === 'lone-foreign-failed') {
				list.push(automation(OTHER, T2));
				return Response.json({ value: { error: 'session not created', message: 'busy' } }, { status: 500 });
			}
			if (mode in INVALID_SESSION) {
				// 요청하는 사이 다른 실행의 자동화 Safari 가 떴고, 답은 성공이지만 꼴이 다르다
				list.push(automation(OTHER, T2));
				return Response.json({ value: INVALID_SESSION[mode] });
			}
			// 세션 사이 뜬 Safari 가 명령줄을 읽을 수 없는 줄로 보이고, 정리 때도 그대로다
			// 세션 사이 뜬 Safari 가 앱 경로는 보이지만 표시가 잘려(--automat) 보이고, 끝까지 그대로다. mixed-short 는 온전한
			// 자동화 Safari 도 하나 함께 떴다
			if (mode === 'short-valid' || mode === 'short-invalid' || mode === 'mixed-short') {
				list.push(proc(MINE, `${SAFARI} --automat`, T2));
				if (mode === 'mixed-short') list.push(automation(OTHER, T2));
				return Response.json({ value: mode === 'short-invalid' ? null : { sessionId: 'mock', capabilities: {} } });
			}
			if (mode === 'unclear-then-unreadable' || mode === 'invalid-then-unreadable') {
				list.push(proc(MINE, '(Safari)', T2));
				return Response.json({ value: mode === 'invalid-then-unreadable' ? null : { sessionId: 'mock', capabilities: {} } });
			}
			// 세션 답을 낸 뒤, 세션 뒤 목록을 읽기 전에 이 실행의 드라이버가 끝났다
			if (mode === 'driver-exited-at-claim') {
				list.push(automation(MINE, T2));
				driverExited = true;
				remove(DRIVER_PID);
				return Response.json({ value: { sessionId: 'mock', capabilities: {} } });
			}
			// 이 실행의 드라이버와 그 Safari 가 끝나고, 같은 pid 를 받은 다른 드라이버(다른 시작 시각, 포트 4446)와 그 Safari 가 떴다
			if (mode === 'reused-driver') {
				driverExited = true;
				remove(DRIVER_PID);
				list.push(proc(DRIVER_PID, 'safaridriver --port 4446', 'Sun Dec 13 11:01:10 2026'), automation(OTHER, 'Sun Dec 13 11:01:11 2026'));
				return Response.json({ value: { sessionId: 'mock', capabilities: {} } });
			}
			// 세션 답을 낸 뒤 호출자가 그 답을 읽기 전에 이 세션의 Safari 가 끝났다. 이 잠금을 쓰지 않는 다른 도구가 띄운
			// 자동화 Safari 가 남았고 그쪽 드라이버는 끝났다. 이 실행의 드라이버는 살아 있다
			if (mode === 'session-gap' || mode === 'session-gap-delete-ok' || mode === 'port-reused-empty' || mode === 'port-reused-value') {
				list.push(automation(OTHER, T2));
				return Response.json({ value: { sessionId: 'mock', capabilities: {} } });
			}
			if (mode !== 'missed') list.push(automation(MINE, T2));
			if (mode === 'failed-late' || mode === 'late-report')
				return Response.json({ value: { error: 'session not created', message: 'late error' } }, { status: 500 });
			if (mode === 'foreign-during') list.push(automation(OTHER, T2), everyday(EVERYDAY, T2));
			// 다른 실행의 자동화 Safari 가 먼저 떴고 그쪽 드라이버는 이미 끝났다. 이 세션의 Safari 는 표시가 잘려 보인다
			if (mode === 'short-claim-realistic-time') {
				replace(MINE, proc(MINE, `${SAFARI} --automat`, T2));
				list.push(automation(OTHER, T1));
			}
			return Response.json({ value: { sessionId: 'mock', capabilities: { browserName: 'Safari' } } });
		}
		if (method === 'GET' && path === '/session/mock/window') {
			// 세션을 연 뒤에 뜬 내 Safari(missed: 세션 뒤 목록이 그것을 놓쳤다)
			if (mode === 'missed') list.push(automation(MINE, T2));
			if (mode === 'failed-after-session')
				return Response.json({ value: { error: 'no such window', message: 'window failed' } }, { status: 404 });
			if (mode === 'session-gap' || mode === 'session-gap-delete-ok')
				return Response.json({ value: { error: 'invalid session id', message: 'session gone' } }, { status: 404 });
			if (mode === 'empty-handle') return Response.json({ value: '' });
			// 세션 뒤 목록을 읽은 다음 이 실행의 드라이버가 끝나고, 다른 프로그램이 그 포트를 받아 WebDriver 가 아닌 JSON 으로 답한다
			if (mode === 'port-reused-empty' || mode === 'port-reused-value') {
				driverExited = true;
				remove(DRIVER_PID);
				return Response.json(mode === 'port-reused-empty' ? {} : { value: 'w1' });
			}
		}
		if (mode === 'no-value-url' && method === 'POST' && path === '/session/mock/url') return Response.json({});
		if (method === 'DELETE' && path === '/session/') throw new Error('빈 세션 id 로 DELETE 했다');
		if (method === 'DELETE' && path === '/session/mock') {
			deleted = true;
			// 15 초 뒤 정리 때는 두 Safari 모두 온전한 자동화 표시로 보인다
			if (mode === 'short-claim-realistic-time') replace(MINE, automation(MINE, T2));
			// 내 Safari 가 내려가고 그 pid 를 다른 시작 시각의 다른 프로그램이 받았다
			if (mode === 'replaced') replace(MINE, proc(MINE, '/usr/bin/other', T3));
			if (mode === 'failed-delete' || mode === 'delete-exit-during-stop')
				return Response.json({ value: { error: 'unknown error', message: 'delete failed' } }, { status: 500 });
			if (mode === 'session-gap') return Response.json({ value: { error: 'invalid session id', message: 'session gone' } }, { status: 404 });
			if (mode === 'port-reused-empty' || mode === 'port-reused-value') return Response.json({}, { status: 404 });
		}
		return Response.json({ value: 'ok' });
	};

	const withMine = (args: string) => list.map((p) => (p.pid === MINE ? { ...p, args } : { ...p }));
	const read = (limit?: number): ProcessInfo[] => {
		if (inHook) hookReads++;
		if (limit !== undefined) psLimits.push(limit);
		if (limit !== undefined && mineTermed) limitsAfterTerm.push(limit);
		// 부른 뒤 제 기한을 넘겨 답한다(호출자가 오래 멈췄거나 ps 가 늦었다)
		if (!inHook && ++reads === LATE_READ[mode]) now += PS_LIMIT_MS + 100;
		// 드라이버를 정리한 뒤, Safari 를 정리하는 동안 드라이버가 오류를 낸다
		if (mode === 'fault-during-safari' && deleted && driverFaults.length === 0) driverFaults.push(new Error('fault after stopDriver'));
		// 정리하는 도중에 프로세스가 끝난다(드라이버 정리는 이미 EPERM 으로, 또는 세션 닫기가 실패했다)
		if ((mode === 'exit-during-stop' || mode === 'delete-exit-during-stop') && deleted && !exitedDuringStop) {
			exitedDuringStop = true;
			runHooks();
		}
		// SIGTERM 뒤(late-same) 또는 SIGKILL 뒤(late-gone)의 ps 는 준 제한 시간을 넘겨 답한다
		if ((mode === 'late-same' && mineTermed) || (mode === 'late-gone' && mineKilled)) now += LATE_PS_MS;
		// SIGTERM 뒤의 ps 가 한 번에 1.3 초씩 걸린다. 넷째 읽기는 기한까지 1 초도 남지 않았을 때 시작한다
		if (mode === 'slow-reads' && mineTermed) now += STEADY_PS_MS;
		// SIGTERM 을 받은 내 Safari 가 끝나는 동안 ps 에 괄호 속 짧은 이름으로 보인다(실제 Safari 에서 본 꼴)
		if (mode === 'exiting' && mineTermed) {
			if (++exitingReads > 2) remove(MINE);
			return withMine('(Safari)');
		}
		if (mode === 'exiting-unknown' && mineTermed) return withMine('(Safari)');
		// 같은 pid·시작 시각인데 명령줄이 다른 프로그램이다(두 ps 를 잇던 때 생긴 꼴)
		if (mode === 'split-identity' && mineTermed) return withMine('/usr/bin/other --automation');
		// 자동화 표시가 잘려 보인다
		if (mode === 'incomplete-flag' && mineTermed) return withMine(`${SAFARI} -ApplePersistenceIgnoreStateQuietly YES --automat`);
		if (mode === 'args-incomplete' && deleted) return withMine('(Safari)');
		if (mode === 'claim-read-failed' && posted) throw new Error('ps unavailable');
		if (mode === 'after-read-failed' && posted && failedReads++ === 0) throw new Error('ps unavailable');
		if (mode === 'relookup-failed' && deleted) throw new Error('ps unavailable');
		// SIGTERM 을 견딘 내 Safari 가 기다림의 기한(5000ms)에 내려가고, 다른 시작 시각의 쓰던 Safari 가 그 pid 를 받았다
		if (mode === 'stubborn-replaced' && mineTermAt !== null && now - mineTermAt >= QUIT_LIMIT_MS)
			replace(MINE, everyday(MINE, T3));
		// 기한(5000ms)부터 같은 pid·시작 시각에 다른 프로그램의 명령줄이 보인다
		if (mode === 'split-at-5000' && mineTermAt !== null && now - mineTermAt >= QUIT_LIMIT_MS)
			return withMine('/usr/bin/other --automation');
		return list.map((p) => ({ ...p }));
	};

	const host: Host = {
		processes: async (limit) => read(limit),
		spawnDriver,
		signal(pid, sig) {
			record(pid, sig);
			if (pid !== MINE) return void remove(pid);
			if (mode === 'eperm') throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
			if (sig === 'SIGKILL') mineKilled = true;
			if (sig === 'SIGTERM') {
				mineTermed = true;
				mineTermAt ??= now;
			}
			if (mode === 'late-gone' && sig === 'SIGKILL') return void remove(pid);
			if (
				[
					'stubborn',
					'stubborn-replaced',
					'exiting',
					'exiting-unknown',
					'split-identity',
					'incomplete-flag',
					'late-same',
					'late-gone',
					'slow-reads',
					'during-sleep',
					'resume-much-later',
					'split-at-5000'
				].includes(mode)
			)
				return;
			remove(pid);
		},
		fetch: respond,
		timeout(ms) {
			// 응답하지 않는 요청은 이 신호로 끝난다. 시험을 오래 붙들지 않게 바로 울린다
			const signal = mode === 'hang' && ms === SESSION_LIMIT_MS ? AbortSignal.timeout(10) : new AbortController().signal;
			timeouts.push({ ms, signal });
			return signal;
		},
		freePort: async () => 4444,
		now: () => now,
		sleep: async (ms) => {
			now += ms;
			// 마지막 확인(4900ms) 뒤 잠든 사이, 기한(5000ms)에 내 Safari 가 내려가고 다른 프로그램이 그 pid 를 받는다.
			// resume-much-later 는 그 잠에서 30 분 뒤에야 깨어난다
			if ((mode === 'during-sleep' || mode === 'resume-much-later') && !swapped && mineTermAt !== null && now - mineTermAt >= QUIT_LIMIT_MS) {
				swapped = true;
				if (mode === 'resume-much-later') now += 1_800_000;
				replace(MINE, proc(MINE, '/usr/bin/other', T3));
			}
		},
		exitFailure: (lines) => void exitLines.push(...lines),
		lock: {
			async acquire() {
				if (locked) throw new Error('잠김');
				locked = true;
			},
			release() {
				order.push('release');
				if (mode === 'exit-release-fails') throw new Error('close EBADF');
				locked = false;
			}
		},
		onExit: (fn) => hooks.add(fn),
		offExit: (fn) => hooks.delete(fn)
	};
	return {
		host,
		signals,
		timeouts,
		requests,
		commands: () => requests.map((r) => r.command),
		hooks,
		runHooks,
		hookSignals,
		hookReads: () => hookReads,
		processes: () => list,
		lockHeld: () => locked,
		order,
		psLimits,
		limitsAfterTerm,
		exitLines
	};
}

const message = (e: unknown): string =>
	e instanceof Error ? `${e.message} ${e.cause instanceof Error ? e.cause.message : ''}` : String(e);

/** 시험처럼 돈다. 시작하고 창을 묻고, 시작했으면 끝에 quit 한다. 실패는 모두 모은다 */
async function run(mode: Mode): Promise<Fake & { error: string }> {
	const fake = fakeHost(mode);
	const errors: string[] = [];
	let d: WebDriver | null = null;
	try {
		d = await WebDriver.start(fake.host);
		await d.handle();
	} catch (e) {
		errors.push(message(e));
	}
	if (d !== null) await d.quit().catch((e: unknown) => errors.push(message(e)));
	return { ...fake, error: errors.join(' | ') };
}

const signalled = (f: Fake): number[] => f.signals.map(([pid]) => pid);
const safariSignals = (f: Fake): [number, string][] => f.signals.filter(([pid]) => pid !== DRIVER_PID);
/** 증명하지 못한 Safari 를 알리는 말. 이 실행의 것이라고 하지 않고, 확인한 뒤 확실하지 않으면 두라고 한다 */
const NOT_SHOWN = /이 실행의 것으로 확인되지 않아 신호를 보내지 않았다.*확실하지 않으면 그대로 둔다/;
/** 증명한 Safari 에만 쓰는 말 */
const OWN = /이 실행이 띄운 자동화 Safari/;
/** 증명했는데 신원을 다시 확인하지 못했을 때의 말. 시작 시각과 표시를 보고, 아니면 두라고 한다 */
/** 끄기 전에 손으로 볼 셋: 첫 낱말이 Safari 실행 파일 경로로 끝나는지, --automation 이 따로 선 낱말인지, 시작 시각이 같은지 */
const IDENTITY =
	/ps -p 4100001 -o lstart=,args=.*첫 낱말이 \/Safari\.app\/Contents\/MacOS\/Safari 로 끝나고.*--automation 이 따로 선 낱말로 있고.*시작 시각이 Sun Dec 13 11:05:00 2026/;
const RECHECK = new RegExp(`${IDENTITY.source}.*아니면 그대로 둔다`);
/** 남은 드라이버를 끄기 전에 볼 것. 요청 바로 앞의 목록에서 읽은 시작 시각과 포트로 이 실행의 드라이버인지 본다 */
const DRIVER_HINT =
	/ps -p 4000000 -o lstart=,args= 로 safaridriver --port 4444 이고 시작 시각이 Sun Dec 13 11:00:00 2026 인지 본 뒤에만 kill 4000000 로 끈다\. 확실하지 않으면 그대로 둔다/;

describe('WebDriver.start()·quit() 의 정리', () => {
	it('보통은 세션을 닫고 이 실행의 드라이버와 자동화 Safari 만 내린다. 쓰던 Safari 는 건드리지 않는다', async () => {
		const r = await run('normal');
		expect(r.error).toBe('');
		expect(r.commands()).toEqual(['GET /status', 'POST /session', 'GET /session/mock/window', 'DELETE /session/mock']);
		expect(r.signals).toEqual([
			[DRIVER_PID, 'SIGTERM'],
			[MINE, 'SIGTERM']
		]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('쓰던 Safari 가 있으면 드라이버를 띄우지 않고 아무 신호도 보내지 않는다', async () => {
		const r = await run('everyday');
		expect(r.error).toMatch(/쓰던 Safari.*4300003/);
		expect(r.commands()).toEqual([]);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('safaridriver 가 없으면 띄우지 못한 까닭(ENOENT)을 적어 실패한다', async () => {
		const r = await run('missing');
		expect(r.error).toMatch(/safaridriver 가 돌지 않는다.*ENOENT/);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('자동화가 꺼져 있으면 켜는 법을 적어 실패하고 드라이버만 내린다', async () => {
		const r = await run('disabled');
		expect(r.error).toMatch(/safaridriver --enable.*Remote Automation is off/);
		expect(r.signals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
	});

	it('세션을 연 뒤 첫 명령이 실패하면 소유를 증명하지 못해, 새로 보인 자동화 Safari 를 신호 없이 알린다', async () => {
		const r = await run('failed-after-session');
		expect(r.error).toMatch(/window failed/);
		// 세션으로 창 식별자를 받지 못하면 그 Safari 가 이 세션의 것인지 증명하지 못한다. 신호 없이 pid 와 확인하는 법을 알린다
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(/창 식별자를 받지 못해.*4100001/);
		expect(r.error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it.each(['port-reused-empty', 'port-reused-value'] as const)(
		'후보를 고른 뒤 이 실행의 드라이버가 끝나고 다른 프로그램이 그 포트에서 답하면, 그 답으로 증명하지 않고 신호도 보내지 않는다(%s)',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([]);
			expect(r.error).toMatch(new RegExp(`4200002.*${NOT_SHOWN.source}`));
			expect(r.error).not.toMatch(OWN);
			expect(r.lockHeld()).toBe(false);
		}
	);

	it('quit() 을 부른 뒤에 온 창 조회의 답으로는 증명하지 않는다(조회를 먼저 보냈어도)', async () => {
		const f = fakeHost('normal');
		const d = await WebDriver.start(f.host);
		// 조회를 먼저 보내고 답이 오기 전에 quit() 을 부른다. 드라이버는 아직 돌고 있다
		const asked = d.handle().catch(() => undefined);
		const quitting = d.quit().then(
			() => '',
			(e: unknown) => message(e)
		);
		await asked;
		const error = await quitting;
		expect(safariSignals(f)).toEqual([]);
		expect(error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
	});

	it('빈 창 식별자로는 증명하지 않는다', async () => {
		const r = await run('empty-handle');
		expect(r.error).toMatch(/창 식별자/);
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
	});

	it('value 를 싣지 않은 답은 WebDriver 의 답이 아니라 실패다', async () => {
		const f = fakeHost('no-value-url');
		const d = await WebDriver.start(f.host);
		await d.handle();
		await expect(d.navigate('http://127.0.0.1/')).rejects.toThrow(/WebDriver 의 답이 아니다\(value 가 없다\)/);
		await d.quit();
	});

	it.each(['session-gap', 'session-gap-delete-ok'] as const)(
		'세션 답을 읽기 전에 이 세션의 Safari 가 끝나고 다른 도구의 자동화 Safari 가 남았으면, 세션으로 창 식별자를 받지 못해 갖지 않고 신호도 보내지 않는다(%s)',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([]);
			expect(r.error).toMatch(/session gone/);
			expect(r.error).toMatch(new RegExp(`4200002.*${NOT_SHOWN.source}`));
			expect(r.error).not.toMatch(OWN);
			expect(r.lockHeld()).toBe(false);
		}
	);

	it('세션 만들기가 늦게 실패하면 그 사이에 뜬 자동화 Safari 는 증명이 없어 pid 를 알리고 남긴다', async () => {
		const r = await run('failed-late');
		expect(r.error).toMatch(/late error/);
		// 이 실행의 것이라고 하지 않는다. pid 마다 확인하는 법을 주고, 확실하지 않으면 두라고 알린다
		expect(r.error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
		expect(r.error).toMatch(/ps -p 4100001 -o lstart=,args=/);
		expect(r.error).not.toMatch(OWN);
		expect(safariSignals(r)).toEqual([]);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션 닫기가 실패해도 드라이버와 자동화 Safari 를 내리고 그 실패를 알린다', async () => {
		const r = await run('failed-delete');
		expect(r.error).toMatch(/delete failed/);
		expect(signalled(r)).toEqual([DRIVER_PID, MINE]);
		expect(r.processes()).toEqual([]);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 얻지 못한 사이에 다른 실행의 자동화 Safari 가 뜨면 그것에 신호를 보내지 않고 pid 를 알린다', async () => {
		const r = await run('concurrent');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(new RegExp(`busy.*4200002.*${NOT_SHOWN.source}`));
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER, OTHER_DRIVER]);
	});

	it('세션이 거절되면 홀로 뜬 다른 자동화 Safari 에도 신호를 보내지 않는다(lone-foreign-failed)', async () => {
		const r = await run('lone-foreign-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(new RegExp(`busy.*4200002.*${NOT_SHOWN.source}`));
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
	});

	it('세션 거절과 목록 조회 실패가 겹치면 신호 없이 두 까닭을 모두 남기고, 찾으면 두라고 한다(claim-read-failed)', async () => {
		const r = await run('claim-read-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/busy/);
		expect(r.error).toMatch(/ps unavailable.*확실하지 않으면 그대로 둔다/);
	});

	it('세션을 연 뒤 목록을 읽지 못하면 소유를 정하지 않고, 남은 자동화 Safari 의 pid 를 알린다', async () => {
		const r = await run('after-read-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(new RegExp(`ps unavailable.*4100001.*${NOT_SHOWN.source}`));
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 요청하기 전에 실패하면 그 사이에 뜬 자동화 Safari 를 갖지 않는다(pre-post)', async () => {
		const r = await run('pre-post');
		expect(r.commands()).toEqual(['GET /status']);
		expect(r.error).toMatch(/safaridriver 가 돌지 않는다/);
		// 떠 있는 자동화 Safari 는 알리되 이 실행의 것이라고 하지 않는다
		expect(r.error).toMatch(new RegExp(`4200002.*${NOT_SHOWN.source}`));
		expect(r.error).not.toMatch(OWN);
		expect(safariSignals(r)).toEqual([]);
		expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
		expect(r.lockHeld()).toBe(false);
	});

	it('세션을 여는 동안 자동화 Safari 가 둘 뜨면 어느 것에도 신호를 보내지 않고 까닭을 알린다', async () => {
		const r = await run('foreign-during');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.error).toMatch(new RegExp(`4100001, 4200002.*${NOT_SHOWN.source}`));
		expect(r.processes().map((p) => p.pid)).toEqual([MINE, OTHER, EVERYDAY]);
	});

	it('세션 사이 표시가 잘린 새 Safari 와 다른 자동화 Safari 가 함께 보이면 어느 것도 갖지 않는다(short-claim-realistic-time)', async () => {
		const r = await run('short-claim-realistic-time');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/후보\(pid 4100001, 4200002\).*--automation 이 온전히 보이지 않는 줄\(pid 4100001\)/);
		expect(r.error).toMatch(new RegExp(`4100001, 4200002.*${NOT_SHOWN.source}`));
		expect(r.error).not.toMatch(OWN);
	});

	it.each(['short-valid', 'short-invalid', 'mixed-short'] as const)(
		'증명하지 못했을 때 표시가 온전하지 않은 Safari 도 pid·확인하는 법과 함께 알리고, 떠 있는 것이 없다고 하지 않는다(%s)',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([]);
			expect(r.error).toMatch(
				/Safari\(pid 4100001\) 는 쓰던 Safari 이거나 명령줄이 잘려 보이는 자동화 Safari 일 수 있어 신호를 보내지 않았다.*ps -p 4100001 -o lstart=,args=.*확실하지 않으면 그대로 둔다/
			);
			if (mode === 'mixed-short')
				expect(r.error).toMatch(/자동화 Safari\(pid 4200002\) 는 이 실행의 것으로 확인되지 않아.*ps -p 4200002 -o lstart=,args=.*확실하지 않으면 그대로 둔다/);
			expect(r.error).not.toMatch(/떠 있는 자동화 Safari 는 없다/);
			expect(r.error).not.toMatch(OWN);
		}
	);

	it.each(['unclear-then-unreadable', 'invalid-then-unreadable'] as const)(
		'증명하지 못했을 때 명령줄을 읽을 수 없는 Safari 같은 줄도 pid·확인하는 법과 함께 알리고 두라고 한다(%s)',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([]);
			expect(r.error).toMatch(
				/프로세스\(pid 4100001\) 는 명령줄을 읽을 수 없어 확인하지 못했고, 신호를 보내지 않았다.*ps -p 4100001 -o lstart=,args=.*확실하지 않으면 그대로 둔다/
			);
			expect(r.error).not.toMatch(/떠 있는 자동화 Safari 는 없다/);
			expect(r.error).not.toMatch(OWN);
		}
	);

	it('세션 뒤 목록을 읽을 때 이 실행의 드라이버가 이미 끝났으면 새 자동화 Safari 를 갖지 않는다(driver-exited-at-claim)', async () => {
		const r = await run('driver-exited-at-claim');
		expect(r.signals).toEqual([]);
		expect(r.error).toMatch(/후보\(pid 4100001\).*safaridriver\(pid 4000000\) 가 이미 끝났다/);
		expect(r.error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
		expect(r.error).not.toMatch(OWN);
	});

	it('끝난 드라이버의 pid 를 다른 시작 시각의 드라이버가 받았으면 그것과 그 Safari 를 이 실행의 것으로 보지 않는다(reused-driver)', async () => {
		const r = await run('reused-driver');
		expect(r.signals).toEqual([]);
		expect(r.error).toMatch(/후보\(pid 4200002\).*이미 끝났다.*다른 safaridriver\(pid 4000000\)/);
		expect(r.error).toMatch(new RegExp(`4200002.*${NOT_SHOWN.source}`));
		expect(r.error).not.toMatch(OWN);
	});

	it('세션을 연 뒤의 목록에서 새 자동화 Safari 를 찾지 못하면 성공으로 끝내지 않고 남은 pid 를 알린다', async () => {
		const r = await run('missed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(new RegExp(`찾지 못했다.*4100001.*${NOT_SHOWN.source}`));
	});

	it('내린 Safari 의 pid 를 다른 시작 시각의 프로세스가 받았으면 그 pid 에 신호를 보내지 않는다', async () => {
		const r = await run('replaced');
		expect(r.error).toBe('');
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes().map((p) => p.args)).toEqual(['/usr/bin/other']);
	});

	it('SIGTERM 을 견딘 Safari 는 다시 확인한 뒤 SIGKILL 하고, 그래도 남으면 pid 와 시작 시각을 알린다', async () => {
		const r = await run('stubborn');
		expect(safariSignals(r)).toEqual([
			[MINE, 'SIGTERM'],
			[MINE, 'SIGKILL']
		]);
		expect(r.error).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001, 시작 Sun Dec 13 11:05:00 2026\).*내려가지 않았다/);
		expect(r.error).toMatch(new RegExp(`⌘Q.*${IDENTITY.source}.*kill 4100001.*아니면 그대로 둔다`));
		expect(r.lockHeld()).toBe(false);
	});

	it('SIGTERM 뒤 기한(5000ms)에 그 pid 를 다른 시작 시각의 Safari 가 받았으면 SIGKILL 을 보내지 않는다', async () => {
		const r = await run('stubborn-replaced');
		expect(r.error).toBe('');
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
	});

	it.each(['during-sleep', 'resume-much-later'] as const)(
		'마지막 확인 뒤 잠든 사이 그 pid 를 다른 프로그램이 받았으면(%s) 예전 확인으로 SIGKILL 하지 않는다',
		async (mode) => {
			const r = await run(mode);
			expect(r.error).toBe('');
			expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
			expect(r.processes().map((p) => p.args)).toEqual(['/usr/bin/other']);
		}
	);

	it('기한(5000ms)부터 같은 pid·시작 시각에 다른 명령줄이 보이면 SIGKILL 하지 않고 실패한다(split-at-5000)', async () => {
		const r = await run('split-at-5000');
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
		expect(r.error).toMatch(/4100001.*확인하지 못해.*SIGTERM 을 보냈고.*다음 신호를 보내지 않았다/);
		expect(r.error).toMatch(RECHECK);
	});

	it('드라이버가 내려가지 않아도 Safari 정리를 끝까지 하고, 둘을 모아 알린 뒤 잠금을 놓는다', async () => {
		const r = await run('driver-stuck');
		expect(r.signals).toEqual([
			[DRIVER_PID, 'SIGTERM'],
			[DRIVER_PID, 'SIGKILL'],
			[MINE, 'SIGTERM']
		]);
		expect(r.error).toMatch(/safaridriver\(pid 4000000\).*내려가지 않았다/);
		expect(r.error).toMatch(DRIVER_HINT);
		expect(r.hooks.size).toBe(0);
		expect(r.lockHeld()).toBe(false);
	});

	it('뜬 뒤 드라이버에서 난 오류는 정리 때 알린다', async () => {
		const r = await run('driver-fault');
		expect(r.error).toMatch(/safaridriver\(pid 4000000\).*ECONNRESET/);
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
		expect(r.lockHeld()).toBe(false);
	});

	it('Safari 를 정리하는 동안 드라이버가 낸 오류도 알린다(fault-during-safari)', async () => {
		const r = await run('fault-during-safari');
		expect(r.error).toMatch(/safaridriver\(pid 4000000\) 에서 오류가 났다: fault after stopDriver/);
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
	});

	it('드라이버 신호가 실패해도(EPERM) 그 전에 난 드라이버 오류를 함께 알린다(driver-eperm-fault)', async () => {
		const r = await run('driver-eperm-fault');
		expect(r.error).toMatch(/safaridriver\(pid 4000000\) 에 SIGTERM 을 보내지 못했다: kill EPERM/);
		expect(r.error).toMatch(/safaridriver\(pid 4000000\) 에서 오류가 났다: read ECONNRESET/);
	});

	it('권한 오류(EPERM)는 내려간 것으로 보지 않고 실패로 알린다', async () => {
		const r = await run('eperm');
		expect(r.error).toMatch(/4100001.*SIGTERM.*EPERM/);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it('신호를 보내기 전에 신원을 다시 확인하지 못하면 신호를 보내지 않고, 확인하고 아니면 두라고 알린다', async () => {
		const r = await run('relookup-failed');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/4100001.*확인하지 못해.*ps unavailable.*신호를 보내지 않았다/);
		expect(r.error).toMatch(RECHECK);
		expect(r.lockHeld()).toBe(false);
	});

	it.each(['invalid-200', 'invalid-200-error', 'invalid-missing-caps', 'invalid-empty-id'] as const)(
		'꼴이 다른 세션 답(%s)은 세션 만들기 실패다. 소유를 정하지 않고, 빈 id 로 DELETE 하지 않는다',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([]);
			expect(r.commands()).toEqual(['GET /status', 'POST /session']);
			expect(r.error).toMatch(/세션 답의 꼴이 다르다/);
			expect(r.error).toMatch(new RegExp(`4200002.*${NOT_SHOWN.source}`));
			expect(r.processes().map((p) => p.pid)).toEqual([OTHER]);
			expect(r.lockHeld()).toBe(false);
		}
	);

	it('드라이버에 신호를 보내지 못하면(EPERM) 내려간 것으로 보지 않고, Safari 정리를 끝까지 한 뒤 함께 알린다', async () => {
		const r = await run('driver-eperm');
		expect(r.error).toMatch(/safaridriver\(pid 4000000\).*EPERM/);
		expect(r.error).toMatch(DRIVER_HINT);
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
		expect(r.order.at(-1)).toBe('release');
		expect(r.lockHeld()).toBe(false);
	});

	it('같은 pid·시작 시각인데 명령줄로 자동화 Safari 임을 보이지 못하면 신호 없이 실패한다(args-incomplete)', async () => {
		const r = await run('args-incomplete');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/4100001.*확인하지 못해.*신호를 보내지 않았다/);
		expect(r.error).toMatch(RECHECK);
		expect(r.processes().map((p) => p.pid)).toEqual([MINE]);
		expect(r.lockHeld()).toBe(false);
	});

	it.each(['exiting-unknown', 'split-identity', 'incomplete-flag'] as const)(
		'SIGTERM 뒤 기한까지 같은 pid·시작 시각에 자동화 Safari 임을 보이지 못하면(%s) SIGKILL 을 보내지 않고 실패한다',
		async (mode) => {
			const r = await run(mode);
			expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
			expect(r.error).toMatch(/4100001.*확인하지 못해.*SIGTERM 을 보냈고.*다음 신호를 보내지 않았다/);
			expect(r.error).toMatch(RECHECK);
			expect(r.order.at(-1)).toBe('release');
			expect(r.lockHeld()).toBe(false);
		}
	);

	it('SIGTERM 뒤 끝나는 동안 괄호 속 이름으로 보여도 기한 안에서 다시 보고, 내려갔으면 더 보내지 않고 성공한다', async () => {
		const r = await run('exiting');
		expect(r.error).toBe('');
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('기한을 넘겨 온 ps 의 답은 쓰지 않는다. 마지막 읽기가 늦으면 SIGKILL 없이 실패한다(late-same)', async () => {
		const r = await run('late-same');
		expect(safariSignals(r)).toEqual([[MINE, 'SIGTERM']]);
		expect(r.error).toMatch(/4100001.*기한을 넘겨.*SIGTERM 을 보냈고.*다음 신호를 보내지 않았다/);
		// 기다림의 읽기도, SIGKILL 앞의 새 확인(제 기한 5000ms)도 늦게 답해 쓰지 않는다
		expect(r.limitsAfterTerm).toEqual([QUIT_LIMIT_MS, PS_LIMIT_MS]);
		expect(r.order.at(-1)).toBe('release');
	});

	it('기다림의 ps 에는 기한까지 남은 시간만 준다. 1 초가 안 남았어도 늘리지 않는다(slow-reads)', async () => {
		const r = await run('slow-reads');
		// SIGTERM 뒤 기다림의 읽기는 0, 1400, 2800, 4200ms 에 시작한다. 넷째는 800ms 만 받고 늦게 답해 쓰지 않는다.
		// 그 뒤 SIGKILL 앞의 새 확인은 제 기한(5000ms)을 받고 제때 답해 같은 Safari 를 보인다
		expect(r.limitsAfterTerm.slice(0, 5)).toEqual([5000, 3600, 2200, 800, PS_LIMIT_MS]);
		expect(safariSignals(r)).toEqual([
			[MINE, 'SIGTERM'],
			[MINE, 'SIGKILL']
		]);
		expect(r.error).toMatch(/4100001.*SIGKILL 뒤에도 내려가지 않았다/);
	});

	it('SIGKILL 뒤 늦게 온 "내려갔다" 는 성공이 아니다(late-gone)', async () => {
		const r = await run('late-gone');
		expect(safariSignals(r)).toEqual([
			[MINE, 'SIGTERM'],
			[MINE, 'SIGKILL']
		]);
		expect(r.error).toMatch(/4100001.*기한을 넘겨.*SIGKILL 을 보낸 뒤/);
		// 기다림의 읽기(2000ms)와 마지막 확인(제 기한 5000ms) 모두 늦게 답했다
		expect(r.psLimits.slice(-2)).toEqual([KILL_LIMIT_MS, PS_LIMIT_MS]);
		expect(r.order.at(-1)).toBe('release');
		expect(r.lockHeld()).toBe(false);
	});

	it('시작 전 읽기가 기한을 넘겨 답하면 쓰지 않고 드라이버를 띄우지 않는다(late-start)', async () => {
		const r = await run('late-start');
		expect(r.error).toMatch(/ps 가 5000ms 기한을 넘겨 답했다/);
		expect(r.commands()).toEqual([]);
		expect(r.signals).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('요청 바로 앞의 읽기가 기한을 넘겨 답하면 세션을 요청하지 않는다(late-before)', async () => {
		const r = await run('late-before');
		expect(r.error).toMatch(/기한을 넘겨 답했다/);
		expect(r.commands()).toEqual(['GET /status']);
		expect(safariSignals(r)).toEqual([]);
	});

	it('세션 뒤의 읽기가 기한을 넘겨 답하면 소유를 정하지 않고 신호를 보내지 않는다(late-claim)', async () => {
		const r = await run('late-claim');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/세션을 연 뒤 프로세스 목록을 읽지 못했다: ps 가 5000ms 기한을 넘겨 답했다/);
		expect(r.error).toMatch(new RegExp(`4100001.*${NOT_SHOWN.source}`));
		expect(r.error).not.toMatch(OWN);
		expect(r.lockHeld()).toBe(false);
	});

	it('증명하지 못한 Safari 를 알리는 읽기도 기한을 넘긴 답은 쓰지 않는다(late-report)', async () => {
		const r = await run('late-report');
		expect(safariSignals(r)).toEqual([]);
		expect(r.error).toMatch(/late error.*떠 있는 자동화 Safari 를 확인하지 못했다\(ps 가 5000ms 기한을 넘겨 답했다\).*확실하지 않으면 그대로 둔다/);
	});

	it.each(['normal', 'failed-delete'] as const)('quit() 은 한 번만 돈다. 두 번째 부름은 세션 닫기를 다시 보내지 않고 같은 결과를 준다(second-quit, %s)', async (mode) => {
		const f = fakeHost(mode);
		const d = await WebDriver.start(f.host);
		// 세션으로 명령 하나가 성공해야 그 Safari 를 증명한다
		await d.handle();
		const outcome = (p: Promise<void>) =>
			p.then(
				() => 'resolved',
				(e: unknown) => `rejected: ${message(e)}`
			);
		const first = d.quit();
		const second = d.quit();
		expect(second).toBe(first);
		const once = await outcome(first);
		const again = await outcome(d.quit());
		expect(again).toBe(once);
		if (mode === 'normal') expect(once).toBe('resolved');
		else expect(once).toMatch(/^rejected: .*delete failed/);
		expect(f.commands().filter((c) => c.startsWith('DELETE'))).toEqual(['DELETE /session/mock']);
		expect(safariSignals(f)).toEqual([[MINE, 'SIGTERM']]);
	});

	it('잠금은 모든 신호 뒤에 놓는다', async () => {
		const r = await run('normal');
		expect(r.order).toEqual([`signal ${DRIVER_PID} SIGTERM`, `signal ${MINE} SIGTERM`, 'release']);
	});

	it('답하지 않는 세션 요청은 그 명령의 제한 시간 신호로 끝나고, 드라이버를 내린다', async () => {
		const r = await run('hang');
		expect(r.timeouts.map((t) => t.ms)).toContain(SESSION_LIMIT_MS);
		expect(r.error).toMatch(/세션을 열지 못했다/);
		expect(signalled(r)).toEqual([DRIVER_PID]);
		expect(r.processes()).toEqual([]);
		expect(r.lockHeld()).toBe(false);
	});

	it('요청마다 그 요청의 제한 시간 신호를 건다', async () => {
		const r = await run('normal');
		// /status 는 시작을 기다리는 남은 시간, 나머지는 commandLimit 이다
		expect(r.timeouts.map((t) => t.ms).slice(1)).toEqual([SESSION_LIMIT_MS, COMMAND_LIMIT_MS, COMMAND_LIMIT_MS]);
		expect(r.timeouts[0]?.ms).toBeGreaterThan(0);
		expect(r.requests).toHaveLength(r.timeouts.length);
		r.requests.forEach((request, i) => {
			expect(request.signal, request.command).toBe(r.timeouts[i]?.signal);
		});
	});
});

describe('프로세스가 끝날 때의 훅', () => {
	it('알리기만 한다. Safari 에 신호를 보내지 않고, ps 를 읽지 않고, 드라이버에 SIGTERM 하나만 보낸다', async () => {
		for (const mode of ['normal', 'foreign-during', 'after-read-failed'] as const) {
			const f = fakeHost(mode);
			await WebDriver.start(f.host);
			f.runHooks();
			expect(f.hookSignals, mode).toEqual([[DRIVER_PID, 'SIGTERM']]);
			expect(f.hookReads(), mode).toBe(0);
			expect(f.lockHeld(), mode).toBe(false);
			expect(f.exitLines.join('\n'), mode).toMatch(/safaridriver\(pid 4000000\) 에 SIGTERM 을 보냈지만 내려갔는지 확인하지 못했다/);
			expect(f.exitLines.join('\n'), mode).toMatch(DRIVER_HINT);
		}
	});

	it('증명한 Safari 는 끄지 않고, pid·시작 시각과 확인하는 법을 알린다', async () => {
		const f = fakeHost('normal');
		const d = await WebDriver.start(f.host);
		await d.handle();
		f.runHooks();
		const text = f.exitLines.join('\n');
		expect(text).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001, 시작 Sun Dec 13 11:05:00 2026\) 를 끄지 않고 끝났다/);
		expect(text).toMatch(RECHECK);
	});

	it('세션으로 창 식별자를 받지 못했으면 새로 보인 자동화 Safari 를 이 실행의 것이라 하지 않는다', async () => {
		const f = fakeHost('normal');
		await WebDriver.start(f.host);
		f.runHooks();
		const text = f.exitLines.join('\n');
		expect(f.hookSignals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(text).toMatch(/창 식별자를 받지 못해.*4100001.*확인하지 못했다.*신호를 보내지 않았다.*알 수 없으면 그대로 둔다/);
		expect(text).not.toMatch(OWN);
	});

	it('증명하지 못했으면 보지 않았다고 하고, 찾아 확인하되 알 수 없으면 두라고 한다', async () => {
		for (const mode of ['foreign-during', 'after-read-failed'] as const) {
			const f = fakeHost(mode);
			await WebDriver.start(f.host);
			f.runHooks();
			const text = f.exitLines.join('\n');
			expect(text, mode).toMatch(/떠 있는 자동화 Safari 를 보지 않았다.*신호를 보내지 않았다.*알 수 없으면 그대로 둔다/);
			expect(text, mode).not.toMatch(OWN);
		}
	});

	it('세션을 요청하기 전에 끝나면 Safari 에 관해서는 알릴 것이 없다(exit-pre-post)', async () => {
		const r = await run('exit-pre-post');
		expect(r.hookSignals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(r.hookReads()).toBe(0);
		expect(r.exitLines.join('\n')).not.toMatch(/자동화 Safari/);
		// 요청 바로 앞의 목록을 읽기 전이라 드라이버의 시작 시각을 모른다. 그렇다고 말하고 포트로 보게 한다
		expect(r.exitLines.join('\n')).toMatch(
			/시작 시각을 읽지 못했다\. ps -p 4000000 -o lstart=,args= 로 safaridriver --port 4444 인지 본 뒤에만 kill 4000000 로 끈다\. 확실하지 않으면 그대로 둔다/
		);
	});

	it('드라이버가 오류를 내고 스스로 끝난 뒤 세션 전에 끝나도 그 오류를 알린다(fault-gone-exit)', async () => {
		const r = await run('fault-gone-exit');
		expect(r.hookSignals).toEqual([]);
		expect(r.hookReads()).toBe(0);
		expect(r.exitLines.join('\n')).toMatch(/safaridriver\(pid 4000000\) 에서 오류가 났다: read ECONNRESET/);
	});

	it('잠금을 놓지 못한 것만 실패해도 알리고 실패로 끝낸다(exit-release-fails)', async () => {
		const r = await run('exit-release-fails');
		expect(r.hookSignals).toEqual([]);
		expect(r.hookReads()).toBe(0);
		expect(r.exitLines).toEqual(['잠금을 놓지 못했다(close EBADF). 프로세스가 끝나면 운영체제가 놓는다']);
	});

	it('정리 도중에 끝나면 먼저 실패한 세션 닫기도 알린다(delete-exit-during-stop)', async () => {
		const r = await run('delete-exit-during-stop');
		expect(r.exitLines.join('\n')).toMatch(/unknown error: delete failed/);
		expect(r.exitLines.join('\n')).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001/);
	});

	it('정리가 끝나기 전에 끝나면 정리가 이미 모은 실패도 알린다(exit-during-stop)', async () => {
		const r = await run('exit-during-stop');
		expect(r.hookSignals).toEqual([[DRIVER_PID, 'SIGTERM']]);
		expect(r.exitLines.join('\n')).toMatch(/safaridriver\(pid 4000000\) 에 SIGTERM 을 보내지 못했다: kill EPERM/);
		expect(r.exitLines.join('\n')).toMatch(/이 실행이 띄운 자동화 Safari\(pid 4100001/);
	});
});
