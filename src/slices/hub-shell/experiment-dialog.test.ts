/** 실험 창이 서버의 답을 어떻게 보이고, 닫은 뒤 어디에 남기는지 본다. 실제 저장소를 고치는 흐름은 tests/e2e/editor-workspaces.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showExperiment } from './experiment-harness.client.ts';
import { experimentNameProblem, validExperiment } from './experiment.wire.ts';
import { showWorkspaceMenu } from './workspace-menu-harness.svelte.ts';

const state = vi.hoisted((): { page: { route: object; params: { name?: string }; url: URL; shallow: null }; navigating: { to: object | null } } =>
	({ page: { route: {}, params: {}, url: new URL('http://hub.test/'), shallow: null }, navigating: { to: null } }));
vi.mock('$app/state', () => state);
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
const showResult = vi.hoisted(() => vi.fn());
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const managed = {
	state: 'managed', name: 'paper', owner: 'hub', live: 'a'.repeat(40), commit: 'b'.repeat(40), dirty: false, parent: null, items: [],
	unlanded: 3, decks: 1
};

let close: (() => Promise<void>) | undefined;
const onclose = vi.fn();
/** 다음 요청들에 차례로 줄 답 */
let answers: Response[];
let scope: Response | Promise<Response> | undefined;
const summary = (more: object = {}) => Response.json({
	tag: `"${'c'.repeat(64)}"`, live: managed.live, head: managed.commit, owner: managed.owner,
	files: ['notes.txt'], setup: [], blocks: [], decks: [], ...more
});

const status = (data: object) => Response.json(data, { headers: { etag: `"${'c'.repeat(64)}"` } });

const at = (route: string, path: string, name?: string) =>
	Object.assign(state.page, { route: { id: route }, params: { name }, url: new URL('http://hub.test' + path) });

beforeEach(() => {
	answers = [];
	scope = undefined;
	at('/(hub)/w/[name]/decks', '/w/paper/decks', 'paper');
	state.navigating.to = null;
	// 시험의 문서에는 배치가 없다
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('fetch', vi.fn(async (url: string) => {
		if (url.endsWith('/changes')) return scope ?? summary();
		const next = answers.shift();
		if (!next) throw new Error('받지 않은 요청이다');
		return next;
	}));
});

afterEach(async () => {
	await close?.();
	close = undefined;
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const show = (current: string | null, mode: 'manage' | 'create' | 'restore' = 'manage') => {
	close = showExperiment({ mode, current, available: ['paper'], onclose });
};
const dialog = () => document.querySelector('[role=dialog]')?.textContent ?? '';
/** 단추에 보이는 글. 오른쪽 위의 「닫기」는 글이 없는 아이콘이라 읽어 주는 이름을 쓴다 */
const nameOf = (one: Element) => one.textContent.trim() || one.getAttribute('aria-label');
const press = async (name: string) => {
	const button = await vi.waitFor(() => {
		const found = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((one) => nameOf(one) === name);
		if (!found || found.disabled) throw new Error(name + ' 단추가 없다: ' + dialog());
		return found;
	});
	button.click();
};
/** 실험을 버리는 데까지 간다 */
const drop = async () => {
	answers.push(
		Response.json({ state: 'preview', token: 'd'.repeat(64), unlanded: 1, changed: 0, remote: null }),
		Response.json({ state: 'dropped', remote: 'kept' })
	);
	await press('버리기');
	await press('보관하고 버리기');
	await vi.waitFor(() => expect(dialog()).toContain('실험을 보관했습니다.'));
};

it.each([
	['「라이브로 돌아가기」를 누르면', () => press('라이브로 돌아가기')],
	['Esc 로 닫아도', async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }]
])('보던 실험을 버린 뒤 %s 라이브로 가고, 없어진 실험의 주소를 기록에 남기지 않는다', async (_, leave) => {
	answers.push(status(managed));
	show('paper');
	await drop();
	expect(goto).not.toHaveBeenCalled();
	await leave();
	await vi.waitFor(() => expect(onclose).toHaveBeenCalledOnce());
	expect(goto).toHaveBeenCalledExactlyOnceWith('/(hub)/(live)/decks', { replace: true });
});

it.each([
	[3, { files: [] }, '라이브에 반영할 변경이 없습니다', false],
	[1, { files: ['tsconfig.json'], setup: ['tsconfig.json'] }, '자동 설정만 추가되었습니다', false],
	[0, { files: ['tsconfig.json'] }, '파일 1개가 바뀌었습니다', true],
	[1, { blocks: [{ code: 'both', message: '실험 관리에서 라이브 변경을 가져오세요.' }] }, '실험 관리에서 라이브 변경을 가져오세요.', false],
	[1, { blocks: [{ code: 'readonly', message: '읽기 전용입니다.' }] }, '읽기 전용입니다.', false],
	[1, { tag: 'old' }, '실험 상태가 바뀌었습니다.', false],
	[1, { live: 'another' }, '실험 상태가 바뀌었습니다.', false],
	[1, { head: 'another' }, '실험 상태가 바뀌었습니다.', false]
])('저장 횟수 %i개와 관계없이 같은 판의 반영 범위로 합치기를 판단한다 · %o', async (unlanded, more, text, landable) => {
	answers.push(status({ ...managed, unlanded }));
	scope = summary(more);
	show('paper');
	await vi.waitFor(() => expect(dialog()).toContain(text));
	expect(dialog()).not.toMatch(/a{9}|b{9}/);
	expect(dialog().includes('라이브에 합치기')).toBe(landable);
	expect(dialog()).toContain('라이브 변경 가져오기');
});

it('범위 조회 중이나 실패 뒤에도 다른 관리는 열고, 다시 확인한 전 범위를 합치기 전에 보인다', async () => {
	const wait = Promise.withResolvers<Response>();
	scope = wait.promise;
	answers.push(status(managed));
	show('paper');
	await vi.waitFor(() => expect(dialog()).toContain('합칠 범위를 확인하고 있습니다.'));
	expect(dialog()).not.toContain('라이브에 합치기');
	expect(dialog()).toContain('라이브 변경 가져오기');
	wait.resolve(new Response(null, { status: 503 }));
	await vi.waitFor(() => expect(dialog()).toContain('합칠 범위를 읽지 못했습니다.'));
	expect(dialog()).not.toContain('라이브에 합치기');
	scope = summary({
		decks: [
			{ title: '책', id: 'book', kind: 'changed', settings: ['title'], segments: [{ now: null, next: { number: 3 } }] },
			{ title: '옛 책', id: 'old', kind: 'removed', settings: [], segments: [{ now: { number: 1 }, next: null }] }
		],
		files: ['decks/book/deck.json', 'decks/old/deck.json', 'notes.txt', 'tsconfig.json'], setup: ['tsconfig.json']
	});
	answers.push(status(managed));
	await press('상태 다시 확인');
	await press('라이브에 합치기');
	await vi.waitFor(() => expect(dialog()).toContain('반영할 파일 4개'));
	for (const part of ['책', '덱 설정 1개 변경', '슬라이드 3번', '옛 책', '덱 삭제', '삭제할 슬라이드 1번',
		'decks/book/deck.json', 'decks/old/deck.json', 'notes.txt', 'tsconfig.json', '타입 검사']) expect(dialog()).toContain(part);
	expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

const unopened = { code: 'build', waiting: true, message: '컴포넌트를 아직 읽지 못했습니다. 잠시 뒤 다시 확인하세요.' };
const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/changes')).length;
/** 읽는 중이라 막힌 창을 가짜 시계로 연다 */
const showWaiting = async (blocks: object[] = [unopened]) => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	answers.push(status(managed));
	scope = summary({ blocks });
	vi.mocked(fetch).mockImplementation(async (url) => {
		if (!String(url).endsWith('/changes')) return answers.shift() ?? Promise.reject(new Error('받지 않은 요청이다'));
		return (await (scope ?? summary())).clone();
	});
	show('paper');
	await vi.waitFor(() => expect(dialog()).toContain('수정한 덱'));
};

it('읽는 중이라 막혔으면 누르지 않아도 다시 확인하고, 그동안 초점과 펼친 목록을 그대로 둔다', async () => {
	await showWaiting();
	expect(dialog()).toContain('자동으로 다시 확인합니다.');
	expect(dialog()).not.toContain('잠시 뒤 다시 확인하세요.');
	const list = document.querySelector<HTMLDetailsElement>('[role=dialog] details');
	const title = list?.querySelector('summary');
	if (!list || !title) throw new Error('변경 파일 목록이 없다');
	list.open = true;
	title.focus();
	await vi.advanceTimersByTimeAsync(3000);
	expect(reads()).toBe(2);
	expect(dialog()).not.toContain('상태를 확인하고 있습니다.');
	// 한 번 읽지 못해도 이어 간다.
	scope = new Response(null, { status: 503 });
	await vi.advanceTimersByTimeAsync(3000);
	expect(dialog()).toContain('자동으로 다시 확인합니다.');
	scope = summary();
	await vi.advanceTimersByTimeAsync(3000);
	expect(dialog()).toContain('라이브에 합치기');
	expect(dialog()).not.toContain('자동으로 다시 확인합니다.');
	expect(list.isConnected && list.open).toBe(true);
	expect(document.activeElement).toBe(title);
	const done = reads();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(reads()).toBe(done);
});

it('2분이 지나도 풀리지 않으면 멈추고 직접 확인하게 한다', async () => {
	await showWaiting();
	await vi.advanceTimersByTimeAsync(130_000);
	expect(dialog()).toContain(unopened.message);
	expect(dialog()).not.toContain('자동으로 다시 확인합니다.');
	const done = reads();
	expect(done).toBeGreaterThan(30);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(reads()).toBe(done);
	answers.push(status(managed));
	scope = summary();
	await press('상태 다시 확인');
	await vi.waitFor(() => expect(dialog()).toContain('라이브에 합치기'));
});

it('다른 작업을 확인받는 동안과 창을 닫은 뒤에는 다시 확인하지 않는다', async () => {
	await showWaiting();
	await press('파일로 편집하기');
	await vi.waitFor(() => expect(dialog()).toContain('파일로 편집하기 확인'));
	const before = reads();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(reads()).toBe(before);
	await press('취소');
	await vi.advanceTimersByTimeAsync(3000);
	expect(reads()).toBeGreaterThan(before);
	await close?.();
	close = undefined;
	const closed = reads();
	await vi.advanceTimersByTimeAsync(10_000);
	expect(reads()).toBe(closed);
});

it.each([
	['고쳐야 풀리는 까닭이면', [{ code: 'build', message: '실험의 마지막 빌드가 실패했습니다.' }]],
	['고쳐야 풀리는 까닭이 함께 있으면', [unopened, { code: 'both', message: '라이브 변경을 가져오세요.' }]]
])('%s 다시 확인하지 않고 까닭을 모두 보인다', async (_, blocks) => {
	await showWaiting(blocks);
	for (const { message } of blocks) expect(document.body.textContent).toContain(message);
	await vi.advanceTimersByTimeAsync(10_000);
	expect(reads()).toBe(1);
});

it('다른 화면에서 버렸으면 보던 화면에 남는다', async () => {
	answers.push(status(managed));
	show(null);
	await press('paper');
	await drop();
	await press('닫기');
	await vi.waitFor(() => expect(onclose).toHaveBeenCalledOnce());
	expect(goto).not.toHaveBeenCalled();
});

const live = {
	state: 'live', base: 'e'.repeat(64), archives: [{ id: 'f'.repeat(64), name: 'spring-talk', commit: 'b'.repeat(40), archivedAt: 1 }]
};
it('겹치는 이름과 끝 하이픈을 알려 주고 쓰지 않은 이름을 제안한다', async () => {
	answers.push(status({ ...live, archives: [{ ...live.archives[0], name: 'trial-1' }] }));
	show(null, 'create');
	const input = await nameField();
	for (const value of ['paper', 'paper-']) {
		input.value = value;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await vi.waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
	}
	await press('trial-2 사용');
	await vi.waitFor(() => expect(input.value).toBe('trial-2'));
	expect(input.getAttribute('aria-invalid')).toBe('false');
});

it('실험을 읽을 때의 서버 오류를 연결 실패와 구분한다', async () => {
	answers.push(new Response(null, { status: 503 }));
	show(null, 'create');
	await vi.waitFor(() => expect(dialog()).toContain('서버 오류(503)'));
});

/** 새 실험의 이름을 적는 칸 */
const nameField = () => vi.waitFor(() => {
	const found = document.querySelector<HTMLInputElement>('[role=dialog] input');
	if (!found) throw new Error('이름 칸이 없다: ' + dialog());
	return found;
});
/** 라이브의 덱 목록에서 실험을 만들거나 복원한다. 서버의 답은 answer 를 부를 때 온다 */
const begin = async (mode: 'create' | 'restore') => {
	at('/(hub)/(live)/decks', '/decks?view=table');
	answers.push(status(live));
	show(null, mode);
	await vi.waitFor(() => expect(answers).toEqual([]));
	const waiting = Promise.withResolvers<Response>();
	const done = { answer: () => waiting.resolve(Response.json(mode === 'create'
		? { state: 'created', name: 'spring-talk' } : { state: 'restored', name: 'spring-talk', commit: 'b'.repeat(40) })) };
	if (mode === 'create') {
		const input = await nameField();
		input.value = 'spring-talk';
		input.dispatchEvent(new Event('input', { bubbles: true }));
	}
	vi.mocked(fetch).mockImplementationOnce(() => waiting.promise);
	await press(mode === 'create' ? '실험 만들기' : '복원');
	await vi.waitFor(() => expect(dialog()).toContain('처리하고 있습니다.'));
	return done;
};
const THERE = '/(hub)/w/[name]/decks?view=table';
const arrives = () => goto.mockImplementation(async () => { state.page.params = { name: 'spring-talk' }; });

it.each(['create', 'restore'] as const)('%s 가 끝나면 창을 닫고 보던 조건을 지킨 채 그 실험으로 간다', async (mode) => {
	arrives();
	const { answer } = await begin(mode);
	expect(goto).not.toHaveBeenCalled();
	answer();
	await vi.waitFor(() => expect(goto).toHaveBeenCalledExactlyOnceWith(THERE));
	expect(onclose).toHaveBeenCalledOnce();
	expect(showResult).not.toHaveBeenCalled();
});

it.each([
	['다른 화면으로 옮겼으면', () => { at('/(hub)/(live)/slides', '/slides'); }],
	['다른 화면을 여는 중이면', () => { state.navigating.to = {}; }],
	['편집 화면으로 옮겨 저장이 끝났는지 모르면', () => { at('/(hub)/(live)/decks/[id]/edit', '/decks'); }],
	['창이 사라졌으면', async () => { await close?.(); close = undefined; }]
])('만드는 사이에 %s 데려가지 않고, 알림에서 열게 한다', async (_, leave) => {
	arrives();
	const { answer } = await begin('create');
	await leave();
	answer();
	await vi.waitFor(() => expect(showResult).toHaveBeenCalledOnce());
	expect(goto).not.toHaveBeenCalled();
	const [message, { action }] = showResult.mock.calls[0];
	expect(message).toBe('「spring-talk」 실험을 만들었습니다.');
	expect(action.label).toBe('실험 열기');
	action.run();
	expect(goto).toHaveBeenCalledOnce();
});

it('쓸 수 없는 이름을 적는 동안 까닭을 안내 글 앞에 붉게 적고, 고치면 거둔다', async () => {
	answers.push(status(live));
	show(null, 'create');
	const input = await nameField();
	const help = document.getElementById(input.getAttribute('aria-describedby') ?? '');
	if (!help) throw new Error('이름 칸의 안내 글이 없다');
	const type = async (value: string) => {
		input.value = value;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await Promise.resolve();
		return { invalid: input.getAttribute('aria-invalid'), red: help.classList.contains('text-destructive'), text: help.textContent.trim() };
	};
	const rule = /영문 소문자와 숫자를 하이픈으로 이을 수 있습니다\. 최대 64자이며 main은 사용할 수 없습니다\.$/;
	expect(await type('')).toEqual({ invalid: 'false', red: false, text: expect.stringMatching(new RegExp('^' + rule.source)) });
	expect(await type('봄 발표')).toEqual({ invalid: 'true', red: true, text: expect.stringMatching(/^한글과 띄어쓰기는 쓸 수 없습니다\. 예: spring-talk/) });
	expect(help.textContent.trim()).toMatch(rule);
	expect(await type('spring-talk')).toMatchObject({ invalid: 'false', red: false });
});

it.each([
	['ㅂ', '한글과 띄어쓰기는'], ['spring talk', '한글과 띄어쓰기는'], ['Spring', '대문자는'], ['spring_talk', '하이픈이 아닌 기호는'],
	['-spring', '하이픈은'], ['spring--talk', '하이픈은'], ['main', 'main은'],
	// 아직 적는 중인 것과 쓸 수 있는 것
	['', null], ['spring-', null], ['spring-talk-2026', null], ['main-talk', null]
])('실험 이름 「%s」의 까닭: %s', (value, start) => {
	const problem = experimentNameProblem(value);
	if (start === null) expect(problem).toBeNull();
	else expect(problem).toMatch(new RegExp(`^${start} .*예: spring-talk$`));
	// 까닭이 있으면 만들 수 없는 이름이다
	if (problem !== null) expect(validExperiment(value)).toBe(false);
});

it('떠나지 않기로 해 실험에 이르지 못했으면 알림에서 다시 열 수 있다', async () => {
	goto.mockImplementation(async () => {});
	const { answer } = await begin('create');
	answer();
	await vi.waitFor(() => expect(showResult).toHaveBeenCalledOnce());
	expect(goto).toHaveBeenCalledOnce();
});

const conflicted = { ...managed, parent: 'a'.repeat(40), items: [{ id: '1'.repeat(64), label: '덱 paper', kind: 'text' }] };
const caught = [{ state: 'updated' }, { ...managed, commit: 'c'.repeat(40) }] as const;

it.each([
	['가져온 것이 있으면', ...caught, '라이브의 변경을 가져왔습니다.'],
	['가져올 것이 없으면', { state: 'unchanged', commit: managed.commit }, managed, '새로 가져올 것이 없습니다.'],
	['고를 것이 남으면', { state: 'updated' }, conflicted, '라이브와 실험이 같은 곳을 다르게 고쳤습니다.']
])('라이브 변경을 가져온 뒤 %s 그렇게 적는다', async (_, result, after, text) => {
	answers.push(status(managed));
	show('paper');
	await vi.waitFor(() => expect(answers).toEqual([]));
	answers.push(Response.json(result), status(after));
	await press('라이브 변경 가져오기');
	const told = () => [...document.querySelectorAll('[role=dialog] [role=status]')].map((one) => one.textContent.trim());
	await vi.waitFor(() => expect(told()).toEqual([text]));
});

it('합치거나 버리는 것을 확인받는 동안에는 「취소」와 실행 단추만 두고, 취소하면 「닫기」가 돌아온다', async () => {
	const names = () => [...document.querySelectorAll('[role=dialog] :is(button, a)')].map(nameOf);
	answers.push(status(managed));
	show('paper');
	await press('라이브에 합치기');
	await vi.waitFor(() => expect(names()).toEqual(['취소', '라이브에 합치기 확인']));
	await press('취소');
	await vi.waitFor(() => expect(names()).toContain('닫기'));
	answers.push(Response.json({ state: 'preview', token: 'd'.repeat(64), unlanded: 1, changed: 0, remote: null }));
	await press('버리기');
	await vi.waitFor(() => expect(names()).toEqual(['취소', '보관하고 버리기']));
	expect(dialog()).toContain('라이브에 없는 저장 1개와 저장하지 않은 파일 변경 0개를 보관하고');
	await press('취소');
	await vi.waitFor(() => expect(names()).toContain('닫기'));
});

it('관리 창을 연 채 명령 팔레트에서 새 실험을 고르면 이름을 적는 창으로 바뀐다', async () => {
	answers = [status(managed), status({ state: 'live', base: 'e'.repeat(64), archives: [] })];
	const menu = showWorkspaceMenu('paper', 'manage');
	close = menu.close;
	await vi.waitFor(() => { expect(dialog()).toContain('라이브에 합치기'); });
	menu.turn('create');
	await vi.waitFor(() => { expect(document.querySelector('[role=dialog] input')).not.toBeNull(); });
	expect(dialog()).toContain('새 실험');
	expect(dialog()).not.toContain('라이브에 합치기');
});

it('합치는 동안 새 실험을 골라도 창을 바꾸지 않아 거절된 까닭이 보이고, 그 뒤에 고르면 바뀐다', async () => {
	const refused = Promise.withResolvers<Response>();
	const message = '라이브와 겹치는 변경이 있어 합치지 않았습니다.';
	vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => url.endsWith('/changes') ? summary() : init?.method === 'POST' ? refused.promise : answers.shift()));
	answers = [status(managed)];
	const menu = showWorkspaceMenu('paper', 'manage');
	close = menu.close;
	await press('라이브에 합치기');
	await press('라이브에 합치기 확인');
	menu.turn('create');
	await new Promise((resolve) => setTimeout(resolve));
	expect(dialog()).toContain('실험 관리');
	refused.resolve(Response.json({ message }, { status: 409 }));
	await vi.waitFor(() => { expect(dialog()).toContain(message); });
	expect(dialog()).toContain('실험 관리');
	answers = [status({ state: 'live', base: 'e'.repeat(64), archives: [] })];
	menu.turn('create');
	await vi.waitFor(() => { expect(document.querySelector('[role=dialog] input')).not.toBeNull(); });
	expect(dialog()).not.toContain(message);
});

it('메뉴에서 연 창도 실험을 만들면 닫히고 그 실험으로 간다', async () => {
	answers = [status({ state: 'live', base: 'e'.repeat(64), archives: [] }), Response.json({ state: 'created', name: 'draft' }, { status: 201 })];
	const menu = showWorkspaceMenu('paper', 'create');
	close = menu.close;
	const input = await vi.waitFor(() => {
		const found = document.querySelector<HTMLInputElement>('[role=dialog] input');
		if (!found) throw new Error('이름 칸이 없다');
		return found;
	});
	input.value = 'draft';
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await press('실험 만들기');
	await vi.waitFor(() => { expect(goto).toHaveBeenCalled(); });
	await vi.waitFor(() => { expect(document.querySelector('[role=dialog]')).toBeNull(); });
});
