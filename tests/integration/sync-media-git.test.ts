/** 매체를 콘텐츠의 Git 원격으로 주고받는 허브의 회차를 실제 Git과 쓰기 큐에서 본다. 저장소의 연산과 묶음은 media-git.test.ts가 맡는다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkContentMedia } from '../../src/slices/media/content-check.server.ts';
import { MEDIA_FILE_LIMIT, type MediaObjectJson } from '../../src/slices/media/store.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { listFiles } from '../helpers/build.ts';
import { manualClock, post, syncService } from '../helpers/sync-service.ts';

/** 너비마다 바이트가 다른 그림이다. */
function picture(width: number) {
	const bytes = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="17"/>`);
	const object: MediaObjectJson = {
		sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, type: 'image/svg+xml'
	};
	return { bytes, object };
}

const deviceFile = (root: string, { sha256 }: MediaObjectJson) => join(root, '.git/hub/media/objects', sha256.slice(0, 2), sha256);

/** 매체를 넣은 허브의 기기 폴더처럼 바이트를 놓는다. */
async function placeOn(root: string, { bytes, object }: ReturnType<typeof picture>) {
	const file = deviceFile(root, object);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, bytes);
}

/** 콘텐츠에 메타 파일을 등록해 커밋한다. 바이트가 있는지는 보지 않는다. */
async function register(root: string, git: (...args: string[]) => Promise<string>, object: MediaObjectJson) {
	const file = join(root, 'media/meta', object.sha256.slice(0, 2), object.sha256 + '.json');
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, JSON.stringify(object));
	await git('add', 'media');
	await git('commit', '-qm', '매체 등록');
	return (await git('rev-parse', 'HEAD')).trim();
}

it('다른 허브가 아직 올리지 않은 매체를 쓰는 변경은 기다리며 저장은 받고, 매체가 올라오면 손대지 않아도 받는다', async () => {
	const { open, ports, first, second, b, base, head } = await syncService('git');
	const drawing = picture(321);
	const tip = await register(second, b, drawing.object);
	await b('push', '-q', 'origin', 'main');
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	expect(await server.run()).toMatchObject({ state: 'stopped', stage: 'download', problem: 'absent', retry: 'next', head: base });
	expect((await server.experiment(post({ action: 'try', name: 'local' }))).status).toBe(200);
	expect(await head()).toBe(base);

	await placeOn(second, drawing);
	await ports(second).media.upload([drawing.object]);
	expect([...ticks.values()]).toEqual([300_000]);
	expire();
	await expect.poll(server.status, { timeout: 40_000 }).toMatchObject({ sync: { running: false, report: { state: 'synced' } } });
	expect(await head()).toBe(tip);
	expect(await readFile(deviceFile(first, drawing.object))).toEqual(drawing.bytes);
});

it.each(['git', 'folder'] as const)('서로의 매체를 가진 두 허브가 매체 없이 커밋만 올려 두었어도 %s 저장소에 가진 것부터 올려 함께 풀린다', async (place) => {
	const { open, first, second, a, b, head } = await syncService(place);
	const [mine, theirs] = [picture(31), picture(32)];
	await placeOn(first, mine);
	await placeOn(second, theirs);
	await register(first, a, mine.object);
	await a('push', '-q', 'origin', 'main');
	await b('pull', '-q', 'origin', 'main');
	const tip = await register(second, b, theirs.object);
	await b('push', '-q', 'origin', 'main');
	const [one, two] = [open(), open({}, undefined, second)];
	expect(await one.run()).toMatchObject({ state: 'stopped', stage: 'download', problem: 'absent', retry: 'next' });
	expect(await two.run()).toMatchObject({ state: 'synced', head: tip });
	expect(await one.run()).toMatchObject({ state: 'synced', head: tip });
	expect(await head()).toBe(tip);
	expect(await readFile(deviceFile(first, theirs.object))).toEqual(theirs.bytes);
	expect(await readFile(deviceFile(second, mine.object))).toEqual(mine.bytes);
});

it.each([
	['아직 보내지 않은 커밋에 100 MiB를 넘는 매체가 있어도', 'oversize', { ...picture(1).object, size: MEDIA_FILE_LIMIT + 1 }, null],
	['기기의 파일 하나가 기록과 달라도', 'transfer', picture(33).object, Buffer.alloc(picture(33).bytes.length, 65)]
] as const)('%s 다른 허브가 기다리는 매체는 올린다', async (_, problem, object, bytes) => {
	const { open, first, second, a, b } = await syncService('git');
	const [mine, theirs] = [picture(31), picture(32)];
	await placeOn(first, mine);
	await register(first, a, mine.object);
	await a('push', '-q', 'origin', 'main');
	await b('pull', '-q', 'origin', 'main');
	await placeOn(second, theirs);
	const tip = await register(second, b, theirs.object);
	await b('push', '-q', 'origin', 'main');
	if (bytes) await placeOn(first, { bytes, object });
	await register(first, a, object);
	const [one, two] = [open(), open({}, undefined, second)];
	expect(await one.run()).toMatchObject({ state: 'stopped', stage: 'download', problem: 'absent', retry: 'next' });
	expect(await two.run()).toMatchObject({ state: 'synced', head: tip });
	expect(await readFile(deviceFile(second, mine.object))).toEqual(mine.bytes);
	// 받을 것을 다 받은 뒤에도 자기 커밋은 그 매체 때문에 보내지 못한다. 그사이 원격 main에 더해진 것도 올린다.
	const again = picture(34);
	await placeOn(first, again);
	await register(second, b, again.object);
	await b('push', '-q', 'origin', 'main');
	expect(await one.run()).toMatchObject({ state: 'unpublished', stage: 'upload', problem, retry: 'next' });
	expect(await two.run()).toMatchObject({ state: 'synced' });
	expect(await readFile(deviceFile(second, again.object))).toEqual(again.bytes);
});

it('다른 허브가 100 MiB를 넘는 매체를 뺀 커밋을 받으면 그 회차에서 바로 풀린다', async () => {
	const { open, first, second, a, b, head } = await syncService('git');
	const { sha256 } = picture(1).object;
	await register(first, a, { ...picture(1).object, size: MEDIA_FILE_LIMIT + 1 });
	await a('push', '-q', 'origin', 'main');
	await b('pull', '-q', 'origin', 'main');
	await rm(join(second, 'media/meta', sha256.slice(0, 2)), { recursive: true });
	await b('commit', '-qam', '큰 매체를 뺀다');
	await b('push', '-q', 'origin', 'main');
	expect(await open().run()).toMatchObject({ state: 'synced', head: (await b('rev-parse', 'HEAD')).trim() });
	expect(await head()).toBe((await b('rev-parse', 'HEAD')).trim());
});

it('원격 main에 이미 100 MiB를 넘는 매체가 등록돼 있어도, 그 매체를 뺀 커밋을 반영하면 다시 올린다', async () => {
	const { open, first, a, bare, head } = await syncService('git');
	const bytes = Buffer.alloc(MEDIA_FILE_LIMIT + 1);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
	const large = { bytes, object: { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, type: 'image/png' } };
	const drawing = picture(41);
	await placeOn(first, large);
	await placeOn(first, drawing);
	await register(first, a, large.object);
	await a('push', '-q', 'origin', 'main');
	const server = open();
	expect(await server.run()).toMatchObject({ state: 'unpublished', stage: 'upload', problem: 'oversize' });
	await rm(join(first, 'media/meta', large.object.sha256.slice(0, 2)), { recursive: true });
	const fixed = await register(first, a, drawing.object);
	expect(await server.run()).toMatchObject({ state: 'synced', head: fixed });
	expect((await bare('rev-parse', 'main')).trim()).toBe(await head());
	expect((await bare('for-each-ref', '--format=%(refname:lstrip=3)', 'refs/hub')).trim()).toBe(drawing.object.sha256);
});

it('첫 매체를 올리는 사이에 넣은 둘째 매체도 쓰기 차례를 비운 채 올린다', async () => {
	const { open, ports, first, a, bare } = await syncService('git');
	const [early, late] = [picture(51), picture(52)];
	await placeOn(first, early);
	await register(first, a, early.object);
	const { media } = ports();
	const [one, two] = [early, late].map(({ object }) => ({
		sha256: object.sha256, started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>()
	}));
	const waiting = [one, two];
	onTestFinished(() => { for (const { release } of [one, two]) release.resolve(); });
	const server = open({ media: { ...media, upload: async (objects) => {
		// 매체가 처음 나타난 전송에서만 문을 지킨다.
		const at = waiting.findIndex(({ sha256 }) => objects.some((object) => object.sha256 === sha256));
		if (at >= 0) {
			const [gate] = waiting.splice(at, 1);
			gate.started.resolve();
			await gate.release.promise;
		}
		await media.upload(objects);
	} } });
	const round = server.run();
	await one.started.promise;
	await placeOn(first, late);
	const tip = await register(first, a, late.object);
	one.release.resolve();
	await two.started.promise;
	const saved = server.experiment(post({ action: 'try', name: 'meanwhile' })).then(({ status }) => status);
	const late20 = new Promise((resolve) => { setTimeout(resolve, 20_000, '저장이 회차를 기다린다'); });
	expect(await Promise.race([saved, late20])).toBe(200);
	two.release.resolve();
	expect(await round).toMatchObject({ state: 'synced', head: tip });
	expect((await bare('for-each-ref', 'refs/hub')).trim().split('\n')).toHaveLength(2);
}, 60_000);

it('매체를 올리는 사이에 다른 허브가 보낸 새 매체도 쓰기 차례를 비운 채 받는다', async () => {
	const { open, ports, first, second, a, b } = await syncService('git');
	const [early, late] = [picture(51), picture(52)];
	await placeOn(first, early);
	await register(first, a, early.object);
	const { media } = ports();
	const gate = () => ({ started: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() });
	const [up, down] = [gate(), gate()];
	onTestFinished(() => { for (const { release } of [up, down]) release.resolve(); });
	const server = open({ media: {
		...media,
		upload: async (objects) => {
			up.started.resolve();
			await up.release.promise;
			await media.upload(objects);
		},
		download: async (objects) => {
			if (objects.some(({ sha256 }) => sha256 === late.object.sha256)) {
				down.started.resolve();
				await down.release.promise;
			}
			await media.download(objects);
		}
	} });
	const round = server.run();
	await up.started.promise;
	await placeOn(second, late);
	const theirs = await register(second, b, late.object);
	await ports(second).media.upload([late.object]);
	await b('push', '-q', 'origin', 'main');
	up.release.resolve();
	await down.started.promise;
	const saved = server.experiment(post({ action: 'try', name: 'meanwhile' })).then(({ status }) => status);
	const waited = new Promise((resolve) => { setTimeout(resolve, 20_000, '저장이 회차를 기다린다'); });
	expect(await Promise.race([saved, waited])).toBe(200);
	down.release.resolve();
	expect(await round).toMatchObject({ state: 'synced' });
	expect((await a('merge-base', theirs, 'HEAD')).trim()).toBe(theirs);
	expect(await readFile(deviceFile(first, late.object))).toEqual(late.bytes);
}, 60_000);

it('이 기기에만 있는 원격 main의 매체는 쓰기 차례를 잡기 전에 올려 둔다', async () => {
	const { open, ports, first, second, b, bare } = await syncService('git');
	const drawing = picture(61);
	await placeOn(first, drawing);
	const tip = await register(second, b, drawing.object);
	await b('push', '-q', 'origin', 'main');
	const { media } = ports();
	const landed: string[] = [];
	const server = open({ media: { ...media, upload: async (objects) => {
		if (objects.length) landed.push((await bare('for-each-ref', '--format=%(refname:lstrip=3)', 'refs/hub')).trim());
		await media.upload(objects);
	} } });
	expect(await server.run()).toMatchObject({ state: 'synced', head: tip });
	// 매체를 반영한 뒤의 올리기는 차례 안에서 한 번뿐이고, 그때는 이미 원격에 있다.
	expect(landed).toEqual([drawing.object.sha256]);
});

it('올릴 때마다 새 매체가 저장돼도 세 번까지만 다시 나르고 회차를 끝낸다', async () => {
	const { open, ports, first, a, bare } = await syncService('git');
	const { media } = ports();
	const commits: string[] = [];
	const save = async () => {
		const drawing = picture(70 + commits.length);
		await placeOn(first, drawing);
		commits.push(await register(first, a, drawing.object));
	};
	await save();
	const server = open({ media: { ...media, upload: async (objects) => {
		if (commits.length < 9) await save();
		await media.upload(objects);
	} } });
	expect(await server.run()).toMatchObject({ state: 'unpublished', stage: 'push', problem: 'changed', retry: 'next' });
	// 처음과 다시 나르기 세 번에 하나씩, 마지막 차례 안에서 하나를 더 저장했다. 보낸 것은 그 직전까지다.
	expect(commits).toHaveLength(5);
	expect((await bare('rev-parse', 'main')).trim()).toBe(commits[3]);
}, 60_000);

it.each(['download', 'upload'] as const)('%s가 오래 걸려도 저장과 조회는 기다리지 않고, 그사이에 넣은 매체까지 같은 회차가 올린다', async (direction) => {
	const { open, ports, first, a, bare, head } = await syncService('git');
	const { media } = ports();
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	onTestFinished(() => release.resolve());
	const carry = media[direction];
	const server = open({ media: { ...media, [direction]: async (objects: Parameters<typeof carry>[0]) => {
		started.resolve();
		await release.promise;
		await carry(objects);
	} } });
	const round = server.run();
	await started.promise;
	expect((await server.experiment(post({ action: 'try', name: 'local' }))).status).toBe(200);
	expect(await server.status()).toMatchObject({ sync: { running: true } });
	const drawing = picture(654);
	await placeOn(first, drawing);
	const tip = await register(first, a, drawing.object);
	release.resolve();
	expect(await round).toMatchObject({ state: 'synced', head: tip });
	expect(await head()).toBe(tip);
	expect((await bare('rev-parse', 'main')).trim()).toBe(tip);
	expect(await bare('cat-file', 'blob', 'refs/hub/media/' + drawing.object.sha256)).toBe(drawing.bytes.toString());
});

it.each(['git', 'folder'] as const)('커밋이 바이트까지 담은 매체는 %s 저장소로 따로 나르지 않고, 기기에만 있는 매체만 나른다', async (place) => {
	const { open, hubRoot, first, second, a, bare, store, head } = await syncService(place);
	const [tracked, drawing] = [picture(21), picture(22)];
	const file = join(first, 'media/objects', tracked.object.sha256.slice(0, 2), tracked.object.sha256);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, tracked.bytes);
	await register(first, a, tracked.object);
	await a('push', '-q', 'origin', 'main');
	const server = open();
	expect(await server.run()).toMatchObject({ state: 'synced', head: await head() });

	await placeOn(first, drawing);
	const tip = await register(first, a, drawing.object);
	expect(await server.run()).toMatchObject({ state: 'synced', head: tip });
	const sent = place === 'git'
		? (await bare('for-each-ref', '--format=%(refname:lstrip=3)', 'refs/hub')).split('\n').filter(Boolean)
		: (await listFiles(join(store, 'objects'))).map((path) => path.slice(3));
	expect(sent).toEqual([drawing.object.sha256]);
	// 받는 허브의 기기 폴더에는 커밋이 담은 매체가 없다. 저장·반영 검사는 커밋이 담은 파일에서 찾는다.
	expect(await open({}, undefined, second).run()).toMatchObject({ state: 'synced', head: tip });
	await expect(readFile(deviceFile(second, tracked.object))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readFile(deviceFile(second, drawing.object))).toEqual(drawing.bytes);
	const decks = { decks: [{ id: 'both', media: [tracked, drawing].map(({ object }) => ({ segment: null, sha256: object.sha256 })) }], unreadable: [] };
	const library = { ok: true as const, mediaUses: [], value: { items: [] } };
	expect(await checkContentMedia({ contentRoot: second, hubRoot }, decks, library, { readCheckout })).toMatchObject({ media: 2, issues: [], missing: [] });
});

it('Git 원격이 받지 않는 크기의 매체가 있으면 올리지 않고 까닭을 알리며, 다른 기기의 변경은 계속 받는다', async () => {
	const { open, first, a, bare, base, advance, head } = await syncService('git');
	const local = await register(first, a, { ...picture(1).object, size: MEDIA_FILE_LIMIT + 1 });
	const server = open();
	const refused = { state: 'unpublished', stage: 'upload', problem: 'oversize', retry: 'next' };
	expect(await server.run()).toMatchObject({ ...refused, head: local });
	expect((await bare('rev-parse', 'main')).trim()).toBe(base);
	const incoming = await advance('다른 기기의 변경');
	expect(await server.run()).toMatchObject(refused);
	for (const commit of [local, incoming]) expect((await a('merge-base', commit, await head())).trim()).toBe(commit);
	expect((await bare('rev-parse', 'main')).trim()).toBe(incoming);
	expect(await bare('for-each-ref', 'refs/hub')).toBe('');
});

it('커밋은 받았는데 매체에 닿지 못하면 그 까닭의 이름을 서버 로그에 남기고, 주소는 싣지 않는다', async () => {
	const { open, dir, second, b, base } = await syncService('git');
	await register(second, b, picture(61).object);
	await b('push', '-q', 'origin', 'main');
	const bin = join(dir, 'bin');
	await mkdir(bin);
	await writeFile(join(bin, 'git'), `#!/bin/sh
for arg; do
	if [ "$arg" = 'refs/hub/media/*' ]; then echo "fatal: Authentication failed for 'https://user:token@secret.invalid/'" >&2; exit 128; fi
done
PATH='${process.env.PATH}' exec git "$@"
`, { mode: 0o755 });
	vi.stubEnv('PATH', bin + delimiter + process.env.PATH);
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => warn.mockRestore());
	expect(await open().run()).toMatchObject({ state: 'stopped', stage: 'download', problem: 'offline', retry: 'next', head: base });
	expect(warn.mock.calls.map(([line]) => line)).toEqual(['[content-landing] failed: sync · git ls-remote REMOTE_LOGIN']);
});

it('매체를 올리던 서버를 끄면 전송을 끊고 바로 끝나며, 다시 켠 서버가 남은 것을 마저 올린다', async () => {
	const { open, dir, first, remote, a, bare, base } = await syncService('git');
	const drawing = picture(987);
	await placeOn(first, drawing);
	const tip = await register(first, a, drawing.object);
	// 읽기는 바로 답하고, 올리기는 문을 열 때까지 답하지 않는 ssh다.
	const at = (name: string) => join(dir, 'ssh', name);
	await mkdir(at('bin'), { recursive: true });
	await writeFile(at('bin/ssh'), `#!/bin/sh
for last; do :; done
service=\${last%% *}
if [ "$service" = git-receive-pack ]; then
	: > '${at('asked')}'
	while [ -d '${at('')}' ] && [ ! -e '${at('open')}' ]; do sleep 0.05; done
fi
exec git "\${service#git-}" '${remote}'
`, { mode: 0o755 });
	vi.stubEnv('PATH', at('bin') + delimiter + process.env.PATH);
	onTestFinished(() => writeFile(at('open'), ''));
	await a('remote', 'set-url', 'origin', 'ssh://hub.invalid/local.git');

	const warn = vi.spyOn(console, 'warn');
	onTestFinished(() => warn.mockRestore());
	const server = open();
	const round = server.run();
	await expect.poll(() => readFile(at('asked')).then(() => true, () => false), { timeout: 40_000 }).toBe(true);
	const began = Date.now();
	await server.close();
	// 끊지 않으면 전송 하나의 시한인 60초를 기다린다.
	expect(Date.now() - began).toBeLessThan(30_000);
	expect(await round).toMatchObject({ state: 'unpublished', stage: 'upload', head: tip });
	// 스스로 끊은 것은 실패로 적지 않는다.
	expect(warn.mock.calls.flat().filter((line) => String(line).includes('failed: sync'))).toEqual([]);
	expect((await bare('rev-parse', 'main')).trim()).toBe(base);

	await writeFile(at('open'), '');
	const resumed = open();
	await resumed.ready;
	expect(await resumed.status()).toMatchObject({ sync: { report: null } });
	expect(await resumed.run()).toMatchObject({ state: 'synced', head: tip });
	expect(await bare('cat-file', 'blob', 'refs/hub/media/' + drawing.object.sha256)).toBe(drawing.bytes.toString());
}, 120_000);
