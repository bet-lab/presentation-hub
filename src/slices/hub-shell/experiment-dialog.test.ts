/** 실험 창이 서버의 답을 어떻게 보이고, 닫은 뒤 어디에 남기는지 본다. 실제 저장소를 고치는 흐름은 tests/e2e/editor-workspaces.spec.ts 가 본다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showExperiment } from './experiment-harness.client.ts';

vi.mock('$app/state', () => ({ page: { route: { id: '/(hub)/w/[name]/decks' }, url: new URL('http://hub.test/w/paper/decks') } }));
const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));

const managed = {
	state: 'managed', name: 'paper', owner: 'hub', live: 'a'.repeat(40), commit: 'b'.repeat(40), dirty: false, parent: null, items: [],
	unlanded: 3, decks: 1
};

let close: (() => Promise<void>) | undefined;
const onclose = vi.fn();
/** 다음 요청들에 차례로 줄 답 */
let answers: Response[];

const status = (data: object) => Response.json(data, { headers: { etag: `"${'c'.repeat(64)}"` } });

beforeEach(() => {
	answers = [];
	// 시험의 문서에는 배치가 없다
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('fetch', vi.fn(async () => {
		const next = answers.shift();
		if (!next) throw new Error('받지 않은 요청이다');
		return next;
	}));
});

afterEach(async () => {
	await close?.();
	close = undefined;
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const show = (current: string | null, available = ['paper']) => {
	close = showExperiment({ mode: 'manage', current, available, onclose });
};
const dialog = () => document.querySelector('[role=dialog]')?.textContent ?? '';
const press = async (name: string) => {
	const button = await vi.waitFor(() => {
		const found = [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find((one) => one.textContent.trim() === name);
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
	[{ unlanded: 3, decks: 2 }, '라이브에 없는 저장 3개, 바뀐 덱 2개', true],
	[{ unlanded: 1, decks: 0 }, '라이브에 없는 저장 1개, 바뀐 덱 없음', true],
	[{ unlanded: 0, decks: 0 }, '라이브에 없는 저장이 없습니다.', false]
])('커밋 번호 대신 라이브에 합칠 것이 얼마나 있는지 보이고, 없으면 합치기를 두지 않는다: %o', async (ahead, text, landable) => {
	answers.push(status({ ...managed, ...ahead }));
	show('paper');
	await vi.waitFor(() => expect(document.querySelector('[data-testid="experiment-ahead"]')?.textContent.trim()).toBe(text));
	expect(dialog()).not.toMatch(/a{9}|b{9}/);
	expect(dialog().includes('라이브에 합치기')).toBe(landable);
	expect(dialog()).toContain('라이브 변경 가져오기');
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
