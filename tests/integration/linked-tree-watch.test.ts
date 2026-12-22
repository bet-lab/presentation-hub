import { existsSync, mkdirSync, readdirSync, renameSync, symlinkSync, unlinkSync, utimesSync, watch, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { sourceStamp } from '../../src/slices/stage-build/scene-source.server.ts';
import { sourceChanges } from '../../src/slices/stage-build/source-check.server.ts';
import { DEFAULT_WATCH_MODE, watchTree, type WatchMode } from '../../src/slices/stage-build/tree-watch.server.ts';
import { tempDir } from '../helpers/build.ts';

vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<typeof import('node:fs')>();
	return { ...fs, watch: vi.fn(fs.watch), readdirSync: vi.fn(fs.readdirSync) };
});

const file = 'one/label.ts';
const modulePath = 'scenes/' + file;
const common = 'content/themes/common.css';
const wait = { timeout: 5000 };

it.each(['ENOENT', 'ENOTDIR'])('게시 전 대조 중 폴더가 사라져도 그 아래 원본만 변경으로 센다 (%s)', async (code) => {
	const tmp = await tempDir('ph-vanished-');
	onTestFinished(tmp.cleanup);
	const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
	const folder = join(tmp.dir, 'scenes/other/assets');
	const file = 'scenes/other/assets/note.txt';
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(tmp.dir, file), 'x');
	const compare = sourceChanges({ hubRoot: tmp.dir, contentRoot: tmp.dir, cacheDir: tmp.dir }, [
		['content', file, sourceStamp(fs.statSync(join(tmp.dir, file), { bigint: true }))]
	]);
	expect(compare()).toEqual([]);
	// 부모 목록은 이미 읽었다. 해당 폴더를 여는 순간에만 실제 파일시스템을 바꾼다.
	vi.mocked(readdirSync).mockImplementation(new Proxy(fs.readdirSync, {
		apply(read, self, args) {
			if (args[0] === folder) {
				renameSync(folder, join(tmp.dir, 'moved'));
				if (code === 'ENOTDIR') writeFileSync(folder, 'file');
			}
			return Reflect.apply(read, self, args);
		}
	}));
	try {
		expect(compare()).toEqual([{ base: 'content', path: file, build: true }]);
	} finally {
		vi.mocked(readdirSync).mockReset();
	}
});

async function fixture(mode: WatchMode, linked = true, beforeWatch?: (path: (name: string) => string) => void) {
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
	beforeWatch?.(path);
	// 감시 직후 같은 크기로 덮어쓰는 원본은 생성과 저장이 같은 시각 눈금에 들어가도 mtime으로 구별한다.
	for (const name of ['first/' + file, common]) {
		if (existsSync(path(name))) utimesSync(path(name), 1, 1);
	}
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

it('훑기는 같은 뿌리의 새 장면은 그 이름으로, 뿌리 자체의 교체는 뿌리로 알린다', async () => {
	const { path, observe, changes } = await fixture('poll', false);
	await observe('scenes/_real', () => mkdirSync(path('content/scenes/_real')));
	expect(changes).not.toContain('scenes');
	await observe('scenes', () => {
		renameSync(path('content/scenes'), path('previous'));
		renameSync(path('first'), path('content/scenes'));
	});
});

it.each(['native', 'poll'] as const)('%s 장면 뿌리 링크의 대상 저장·교체·삭제·복구와 같은 이름의 링크 교체를 따라간다', async (mode) => {
	// Linux의 Node 재귀 감시는 원자 교체 뒤에도 이전 inode를 감시한다. 이 감시를 강제한 경우에만
	// 이웃 파일로 삭제·복구를 확인한다. 각 기기의 기본 감시에서는 같은 파일에 네 동작을 이어 간다.
	const removed = mode === 'native' && DEFAULT_WATCH_MODE === 'poll' ? 'one/sibling.ts' : file;
	const { path, put, observe, link, errors } = await fixture(mode, true, (at) => {
		if (removed !== file) writeFileSync(at('first/' + removed), 'before');
	});
	const target = 'first/' + file;
	await observe(modulePath, () => put(target, 'edited'));
	await observe(modulePath, () => {
		put('new', 'atomic');
		renameSync(path('new'), path(target));
	});
	await observe('scenes/' + removed, () => unlinkSync(path('first/' + removed)));
	await observe('scenes/' + removed, () => put('first/' + removed, 'restored'));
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

it.each(['native', 'poll'] as const)('%s 바깥에서 장면·테마 폴더 링크만 교체해도 원래의 이름으로 알린다', async (mode) => {
	const { path, observe, errors } = await fixture(mode, false, (at) => {
		for (const area of ['themes', 'scenes']) {
			mkdirSync(at(`content/${area}/next`));
			symlinkSync(at(`content/${area}/next`), at(area), 'dir');
			symlinkSync(at(area), at(`content/${area}/alias`), 'dir');
		}
	});
	for (const [area, target] of [['themes', '_base'], ['scenes', 'one']]) {
		await observe(`${area}/alias`, () => {
			symlinkSync(path(`content/${area}/${target}`), path('replacement'), 'dir');
			renameSync(path('replacement'), path(area));
		});
	}
	expect(errors).toEqual([]);
});

it('테마 파일을 지우는 훑기는 테마 뿌리 전체나 편집 문서까지 빌드 대상으로 넓히지 않는다', async () => {
	const { path, observe, changes } = await fixture('poll', true, (at) => {
		writeFileSync(at(common), 'before');
		unlinkSync(at('content/themes/_base/theme.css'));
		symlinkSync('../common.css', at('content/themes/_base/theme.css'));
	});
	await observe('themes/ink', () => unlinkSync(path(common)));
	expect(changes).not.toContain('themes');
	expect(changes.filter((entry) => entry === 'themes/ink')).toHaveLength(1);
	await observe('themes/_base/theme.json', () => writeFileSync(path('content/themes/_base/theme.json'), '{}'));
	expect(changes).toEqual(['themes/_base/theme.json']);
});

it('공유 폴더의 한 파일을 빼고 넣어도 형제 파일에 연결된 테마는 그대로 둔다', async () => {
	const shared = 'content/themes/_shared';
	const { path, observe, changes, put } = await fixture('poll', false, (at) => {
		mkdirSync(at(shared));
		mkdirSync(at('content/themes/other'));
		writeFileSync(at(shared + '/first.css'), 'first');
		writeFileSync(at(shared + '/second.css'), 'second');
		unlinkSync(at('content/themes/_base/theme.css'));
		symlinkSync('../_shared/first.css', at('content/themes/_base/theme.css'));
		symlinkSync('../_shared/second.css', at('content/themes/other/theme.css'));
	});
	await observe('themes/ink', () => unlinkSync(path(shared + '/first.css')));
	expect(changes).not.toContain('themes/other/theme.css');
	await observe('themes/ink', () => put(shared + '/first.css', 'again'));
	expect(changes).not.toContain('themes/other/theme.css');
});

it.each(['native', 'poll'] as const)('%s 테마 밖 중간 링크만 바꿔도 연결된 폴더와 파일의 교체·삭제·복구를 알린다', async (mode) => {
	const css = 'content/themes/_base/theme.css';
	const bridge = 'style.css';
	const { path, put, observe, changes, errors } = await fixture(mode, true, (at) => {
		writeFileSync(at(common), 'before');
		writeFileSync(at('content/themes/next.css'), 'next');
		symlinkSync(common, at(bridge));
		unlinkSync(at(css));
		symlinkSync(at(bridge), at(css));
		mkdirSync(at('content/themes/other'));
		writeFileSync(at('content/themes/other/theme.css'), 'other');
	});
	await observe('themes/ink', () => put(common, 'edit'));
	await observe('themes/ink', () => {
		symlinkSync('content/themes/next.css', path('replacement'));
		renameSync(path('replacement'), path(bridge));
	});
	await observe('themes/ink', () => unlinkSync(path(bridge)));
	await observe('themes/ink', () => symlinkSync(common, path(bridge)));
	await observe('themes/ink', () => put(common, 'restored'));
	expect(changes).not.toContain('themes/other');
	expect(changes).not.toContain('themes');
	expect(errors).toEqual([]);
});

function linkTheme(path: (name: string) => string) {
	symlinkSync(path('content/themes'), path('alias'), 'dir');
	writeFileSync(path(common), 'before');
	unlinkSync(path('content/themes/_base/theme.css'));
	symlinkSync(path('alias/common.css'), path('content/themes/_base/theme.css'));
}

it.each(['native', 'poll'] as const)('%s 테마 뿌리까지의 경로에 별도 링크가 있어도 실제 뿌리 안의 대상만 알린다', async (mode) => {
	const { path, put, observe, errors } = await fixture(mode);
	linkTheme(path);
	await observe('themes/ink', () => put(common, 'edited'));
	for (let n = 0; n < 3; n++) {
		await observe('themes/ink', () => unlinkSync(path(common)));
		await observe('themes/ink', () => put(common, 'restored-' + n));
	}
	expect(errors).toEqual([]);
});

it.each(['저장', '삭제', '복원'])('재귀 감시 직후 테마 %s 알림이 없어도 첫 대조에서 링크까지 알리고 훑기를 끝낸다', async (change) => {
	vi.useFakeTimers();
	const { path, put, changes, errors } = await fixture('native', true, (at) => {
		linkTheme(at);
		if (change === '복원') unlinkSync(at(common));
	});
	// 같은 실행 차례에서 파일을 바꾸고 첫 주기를 진행해 운영체제 콜백이 오지 않은 경우를 만든다.
	if (change === '삭제') unlinkSync(path(common));
	else put(common, 'edited');
	expect(changes).toEqual([]);
	vi.advanceTimersByTime(250);
	expect(changes).toContain('themes/common.css');
	expect(changes).toContain('themes/ink');
	changes.length = 0;
	vi.advanceTimersByTime(1000);
	expect(changes).toEqual([]);
	expect(errors).toEqual([]);
});

it('첫 재귀 알림이 다른 파일만 가리켜도 함께 바뀐 테마를 찾아 그 뒤에 다시 알리지 않는다', async () => {
	vi.useFakeTimers();
	const { path, put, changes } = await fixture('native', true, linkTheme);
	put(common, 'edited');
	put('content/marker');
	handleAt(path('content')).emit('change', 'rename', 'marker');
	expect(changes).toContain('marker');
	expect(changes).toContain('themes/common.css');
	expect(changes).toContain('themes/ink');
	changes.length = 0;
	vi.advanceTimersByTime(500);
	expect(changes).toEqual([]);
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
