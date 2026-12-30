/** 실제 비공개 파일의 수명과 Serve 로그인 경계를 확인한다. */
import { randomBytes } from 'node:crypto';
import {
	chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync,
	symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { editorAccount } from './editor-account.server.ts';

/** 서로 다른 허브의 관리 폴더를 준비한다. */
function folder() {
	const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'hub-editor-'));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const dir = join(root, '.git');
	mkdirSync(dir, { mode: 0o700 });
	return { root, dir, file: join(dir, 'hub-editor.key') };
}

/** 서로 다른 로그인도 같은 이름으로 보일 수 있다. */
const serve = (login: string, name = 'Reader') =>
	new Headers({ 'tailscale-user-login': login, 'x-forwarded-for': '100.64.0.1', 'tailscale-user-name': name });

it('로그인만 같으면 이름을 바꿔도 같은 번호다. 허브끼리는 키를 같이 설치한 경우에만 일치한다', () => {
	const a = folder();
	const b = folder();
	const c = folder();
	const account = editorAccount(serve('first@example.invalid'), a.dir);
	expect(account?.id).toMatch(/^[a-f0-9]{64}$/);
	expect(statSync(a.file).mode & 0o777).toBe(0o600);
	copyFileSync(a.file, b.file);
	const ids = new Set<string>();
	for (let seed = 1; seed <= 64; seed++) {
		const login = seed + '@example.invalid';
		const id = editorAccount(serve(login), a.dir)?.id;
		expect(id).toMatch(/^[a-f0-9]{64}$/);
		expect(editorAccount(serve(login, 'New'), b.dir)?.id).toBe(id);
		expect(editorAccount(serve(login), c.dir)?.id).not.toBe(id);
		if (id) ids.add(id);
	}
	expect(ids.size).toBe(64);
});

it('표시 이름이나 로그인 하나만으로는 식별하지 않고, 중복 헤더도 받지 않는다', () => {
	const { dir } = folder();
	for (const login of ['', '@', 'one@', 'one@@example.invalid', 'two words', 'a'.repeat(513)]) {
		expect(editorAccount(serve(login), dir)).toBeNull();
	}
	for (const key of ['tailscale-user-login', 'x-forwarded-for']) {
		const headers = serve('a@example.invalid');
		headers.append(key, 'other');
		expect(editorAccount(headers, dir)).toBeNull();
		headers.delete(key);
		expect(editorAccount(headers, dir)).toBeNull();
	}
});

it('링크나 지나치게 열린 키, 끊긴 파일을 덮어쓰지 않고 개인화만 중단한다', () => {
	const { dir, file, root } = folder();
	const target = join(root, 'existing');
	chmodSync(dir, 0o775);
	writeFileSync(target, randomBytes(32), { mode: 0o600 });
	const read = () => editorAccount(serve('first@example.invalid'), dir);
	symlinkSync(target, file);
	expect(read()).toBeNull();
	rmSync(file);
	linkSync(target, file);
	expect(read()).toBeNull();
	rmSync(file);
	copyFileSync(target, file);
	chmodSync(file, 0o644);
	expect(read()).toBeNull();
	chmodSync(file, 0o600);
	writeFileSync(file, '');
	expect(read()).toBeNull();
	expect(statSync(file).size).toBe(0);
});

it('그룹 쓰기가 열려 있는 실제 관리 폴더에서도 같은 0600 키를 만들고, 권한이 바뀌어도 그 키를 이어 쓴다', () => {
	const { dir, file } = folder();
	const read = () => editorAccount(serve('reader'), dir);
	chmodSync(dir, 0o775);
	const person = read();
	expect(person?.id).toMatch(/^[0-9a-f]{64}$/);
	const first = statSync(file);
	expect(first.mode & 0o777).toBe(0o600);
	expect(first.size).toBe(32);
	expect(first.nlink).toBe(1);
	expect(first.uid).toBe(process.getuid?.());
	chmodSync(dir, 0o755);
	expect(read()).toEqual(person);
	chmodSync(dir, 0o775);
	expect(read()).toEqual(person);
	expect(statSync(file).ino).toBe(first.ino);
});

it('기존 키의 그룹 쓰기 폴더를 허용해도 권한이 잘못된 키를 고치거나 사라진 키를 재발급하지 않는다', () => {
	const { dir, file, root } = folder();
	const read = () => editorAccount(serve('reader'), dir);
	const person = read();
	expect(person).not.toBeNull();
	chmodSync(dir, 0o775);
	expect(read()).toEqual(person);
	for (const mode of [0o644, 0o660, 0o700, 0o400]) {
		chmodSync(file, mode);
		expect(read()).toBeNull();
		expect(statSync(file).mode & 0o777).toBe(mode);
	}
	chmodSync(file, 0o600);
	renameSync(file, join(root, 'kept'));
	expect(read()).toBeNull();
	expect(existsSync(file)).toBe(false);
});

it('전체 쓰기와 관리 폴더 링크를 거절하고, 운영 로그에는 횟수가 제한된 고정 사유만 쓴다', () => {
	const { dir, file, root } = folder();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => warn.mockRestore());
	const read = () => editorAccount(serve('sensitive-login'), dir);
	chmodSync(dir, 0o777);
	for (let n = 0; n < 20; n++) expect(read()).toBeNull();
	expect(warn.mock.calls).toEqual([['[editor-account] key refused: unsafe-directory']]);
	expect(existsSync(file)).toBe(false);
	chmodSync(dir, 0o775);
	const uid = statSync(dir).uid;
	const other = vi.spyOn(process, 'getuid').mockReturnValue(uid + 1);
	try {
		expect(read()).toBeNull();
		expect(existsSync(file)).toBe(false);
	} finally {
		other.mockRestore();
	}
	const alias = join(root, 'alias');
	symlinkSync(root, alias);
	expect(editorAccount(serve('reader'), join(alias, '.git'))).toBeNull();
	const moved = join(root, 'moved');
	renameSync(dir, moved);
	symlinkSync(moved, dir);
	expect(read()).toBeNull();
	expect(existsSync(file)).toBe(false);
	expect(warn).toHaveBeenCalledTimes(1);
});

it('읽기 전용 확인은 키가 없으면 쓰지 않고, 안전하게 설치된 키가 있으면 같은 사람을 찾는다', () => {
	const { dir, file } = folder();
	chmodSync(dir, 0o775);
	const read = () => editorAccount(serve('reader'), dir, 'read');
	expect(read()).toBeNull();
	expect(existsSync(file)).toBe(false);
	const person = editorAccount(serve('reader'), dir);
	expect(person).not.toBeNull();
	expect(read()).toEqual(person);
	chmodSync(file, 0o644);
	expect(read()).toBeNull();
});
