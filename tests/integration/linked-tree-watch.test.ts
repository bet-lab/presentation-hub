import { mkdirSync, readdirSync, renameSync, symlinkSync, unlinkSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { watchTree, type WatchMode } from '../../src/slices/stage-build/tree-watch.server.ts';
import { tempDir } from '../helpers/build.ts';

vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	return { ...fs, watch: vi.fn(fs.watch), readdirSync: vi.fn(fs.readdirSync) };
});

const file = 'one/label.ts';
const modulePath = 'scenes/' + file;
const wait = { timeout: 5000 };

async function fixture(mode: WatchMode, linked = true) {
	const tmp = await tempDir('ph-tree-links-');
	onTestFinished(tmp.cleanup);
	const path = (name: string) => join(tmp.dir, name);
	const put = (name: string, value = 'before') => {
		mkdirSync(dirname(path(name)), { recursive: true });
		writeFileSync(path(name), value);
	};
	const link = (to: string, name: string) => symlinkSync(path(to), path(name), 'dir');
	mkdirSync(path('content'));
	put('first/' + file);
	put('second/' + file);
	if (linked) link('first', 'content/scenes');
	else put('content/' + modulePath);
	put('content/themes/_base/theme.css');
	link('content/themes/_base', 'content/themes/ink');
	const changes: (string | null)[] = [];
	const errors: unknown[] = [];
	const tree = watchTree(path('content'), 'content', mode, (name) => changes.push(name), (error) => errors.push(error));
	onTestFinished(() => {
		tree.close();
		vi.useRealTimers();
		vi.clearAllMocks();
	});
	const observe = async (name: string, save: () => void) => {
		changes.length = 0;
		save();
		await expect.poll(() => changes, wait).toContain(name);
	};
	return { path, put, link, changes, errors, observe, close: tree.close };
}

it.each(['native', 'poll'] as const)('%s 장면 뿌리 링크의 대상 저장·교체·삭제·복구와 같은 이름의 링크 교체를 따라간다', async (mode) => {
	const { path, put, observe, link, errors } = await fixture(mode);
	const target = 'first/' + file;
	await observe(modulePath, () => put(target, 'edited'));
	await observe(modulePath, () => {
		put('new', 'atomic');
		renameSync(path('new'), path(target));
	});
	await observe(modulePath, () => unlinkSync(path(target)));
	await observe(modulePath, () => put(target, 'restored'));
	await observe('scenes', () => renameSync(path('first'), path('away')));
	await observe('scenes', () => renameSync(path('away'), path('first')));
	await observe(modulePath, () => put(target, 'again'));
	await observe('scenes', () => {
		link('second', 'replacement');
		renameSync(path('replacement'), path('content/scenes'));
	});
	await observe(modulePath, () => put('second/' + file, 'changed'));
	await observe('themes/_base/theme.css', () => put('content/themes/_base/theme.css', 'changed'));
	expect(errors).toEqual([]);
});

it.each(['native', 'poll'] as const)('%s 일반 폴더에서 링크로 바뀌고 끊긴 대상이 뒤늦게 생겨도 다시 감시한다', async (mode) => {
	const { path, put, link, observe, errors } = await fixture(mode, false);
	await observe('scenes', () => {
		renameSync(path('content/scenes'), path('old'));
		link('late', 'content/scenes');
	});
	await observe('scenes', () => put('late/' + file));
	await observe(modulePath, () => put('late/' + file, 'again'));
	await observe('scenes', () => {
		unlinkSync(path('content/scenes'));
		renameSync(path('old'), path('content/scenes'));
	});
	await observe(modulePath, () => put('content/' + modulePath, 'restored'));
	expect(errors).toEqual([]);
});

it.each(['native', 'poll'] as const)('%s 내용 패키지 파일의 외부 링크는 추적하고 거절되는 테마 뿌리는 따라가지 않는다', async (mode) => {
	const { path, put, link, observe, changes, errors } = await fixture(mode);
	renameSync(path('content/themes'), path('inactive'));
	put('external/ink/theme.css');
	link('external', 'content/themes');
	put('pkg');
	symlinkSync(path('pkg'), path('content/package.json'));
	await observe('package.json', () => put('pkg', 'changed'));
	put('external/ink/theme.css', 'outside');
	await observe('package.json', () => put('pkg', 'again'));
	expect(changes).not.toContain('themes/ink/theme.css');
	expect(errors).toEqual([]);
});

function handleAt(path: string) {
	const mock = vi.mocked(watch).mock;
	const index = mock.calls.findIndex(([name]) => name === path);
	const result = mock.results[index];
	if (result?.type !== 'return') throw new Error('감시가 설치되지 않았다');
	return result.value;
}

it('재귀 감시 중단 뒤에도 이전 저장과 새 저장 모두 대조하고 닫으면 훑기를 중단한다', async () => {
	const { path, put, changes, errors, observe, close } = await fixture('native');
	const handle = handleAt(path('first'));
	const stopped = vi.spyOn(handle, 'close');
	const failure = new Error('감시 중단');
	put('first/' + file, 'missed');
	handle.emit('error', failure);
	await expect.poll(() => changes, wait).toContain(null);
	expect(stopped).toHaveBeenCalledOnce();
	expect(errors).toEqual([failure]);
	await observe(modulePath, () => put('first/' + file, 'recovered'));
	close();
	close();
	changes.length = 0;
	handle.emit('change', 'rename', file);
	expect(changes).toEqual([]);
});

it.each([false, true])('재귀 감시가 안정되면 장면·테마를 다시 훑지 않고 닫을 때 모든 감시와 타이머를 걷는다 (링크 %s)', async (linked) => {
	vi.useFakeTimers();
	const baseline = vi.getTimerCount();
	const { path, changes, close } = await fixture('native', linked);
	const handles = [handleAt(path('content'))];
	if (linked) handles.push(handleAt(path('first')));
	const stops = handles.map((handle) => vi.spyOn(handle, 'close'));
	vi.advanceTimersByTime(500);
	vi.mocked(readdirSync).mockClear();
	vi.advanceTimersByTime(5000);
	expect(readdirSync).not.toHaveBeenCalled();
	close();
	close();
	for (const stop of stops) expect(stop).toHaveBeenCalledOnce();
	for (const handle of handles) handle.emit('change', 'rename', file);
	expect(vi.getTimerCount()).toBe(baseline);
	expect(changes).toEqual([]);
});

it('첫 저장 알림이 빠져도 대조하고 링크 교체 뒤 옛 대상에서 뒤늦게 오는 알림은 버린다', async () => {
	vi.useFakeTimers();
	const { path, put, changes, link, errors } = await fixture('native');
	const old = handleAt(path('first'));
	const stopped = vi.spyOn(old, 'close');
	put('first/' + file, 'first save');
	vi.advanceTimersByTime(250);
	expect(changes).toContain(modulePath);
	link('second', 'replacement');
	renameSync(path('replacement'), path('content/scenes'));
	vi.advanceTimersByTime(500);
	expect(stopped).toHaveBeenCalledOnce();
	changes.length = 0;
	old.emit('change', 'rename', file);
	old.emit('error', new Error('이미 교체된 감시'));
	expect(errors).toEqual([]);
	expect(changes).toEqual([]);
	handleAt(path('second')).emit('change', 'rename', file);
	expect(changes).toEqual([modulePath]);
});

it('장면 대상에 감시를 설치하지 못하면 첫 빌드부터 훑어서 복구하고 닫은 뒤는 대조하지 않는다', async () => {
	vi.useFakeTimers();
	const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
	const failure = new Error('감시 설치 실패');
	vi.mocked(watch).mockImplementationOnce(fs.watch).mockImplementationOnce(() => { throw failure; });
	const count = vi.getTimerCount();
	const { errors, put, changes, close } = await fixture('native');
	expect(errors).toEqual([failure]);
	put('first/' + file, 'retry');
	vi.advanceTimersByTime(500);
	expect(changes).toContain(modulePath);
	close();
	expect(vi.getTimerCount()).toBe(count);
	changes.length = 0;
	put('first/' + file, '닫은 뒤');
	vi.advanceTimersByTime(500);
	expect(changes).toEqual([]);
});

it.each(['native', 'poll'] as const)('%s 같은 테마 뿌리의 폴더와 파일 링크를 겹쳐도 대상 저장·삭제·복구를 사용 테마에 알린다', async (mode) => {
	const { put, path, link, observe, changes, errors } = await fixture(mode);
	const target = 'content/themes/common.css';
	const css = 'content/themes/_base/theme.css';
	put(target);
	unlinkSync(path(css));
	symlinkSync('../common.css', path(css));
	put('content/themes/_other/theme.css');
	link('content/themes/_other', 'content/themes/unrelated');
	await observe('themes/ink', () => put(target, 'edited'));
	await observe('themes/ink', () => unlinkSync(path(target)));
	await observe('themes/ink', () => put(target, 'restored'));
	expect(changes).not.toContain('themes/unrelated');
	expect(errors).toEqual([]);
});

it.each(['native', 'poll'] as const)('%s 테마 뿌리까지의 경로에 별도 링크가 있어도 실제 뿌리 안의 대상만 알린다', async (mode) => {
	const { path, put, observe, errors, link } = await fixture(mode);
	link('content/themes', 'alias');
	const target = 'content/themes/common.css';
	put(target);
	unlinkSync(path('content/themes/_base/theme.css'));
	symlinkSync(path('alias/common.css'), path('content/themes/_base/theme.css'));
	await observe('themes/ink', () => put(target, 'edited'));
	await observe('themes/ink', () => unlinkSync(path(target)));
	await observe('themes/ink', () => put(target, 'restored'));
	expect(errors).toEqual([]);
});

it.each(['native', 'poll'] as const)('%s 다른 경로로 연결된 테마 대상의 부모가 사라지면 전체를 확인하고 복구 뒤 다시 범위를 좁힌다', async (mode) => {
	const { path, put, link, changes, observe, errors } = await fixture(mode);
	link('content/themes', 'alias');
	link('alias', 'second-alias');
	const parent = 'content/themes/_common/styles';
	const target = parent + '/main.css';
	put(target);
	const css = path('content/themes/_base/theme.css');
	await observe('themes/ink', () => {
		unlinkSync(css);
		symlinkSync(path('second-alias/_common/styles/main.css'), css);
	});

	// 뿌리 바로 아래를 옮기면 훑기가 뿌리 자체의 변경도 알린다. 한 단계 안쪽을 옮겨 링크 조사만 시험한다.
	await observe('themes', () => renameSync(path(parent), path('away')));
	await observe('themes/ink', () => renameSync(path('away'), path(parent)));
	await observe('themes', () => renameSync(path(parent), path('old')));
	await observe('themes/ink', () => put(target, 'new'));
	await observe('themes/ink', () => put(target, 'edited'));
	expect(changes).not.toContain('themes');
	expect(errors).toEqual([]);
});
