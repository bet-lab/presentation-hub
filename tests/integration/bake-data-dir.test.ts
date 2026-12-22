import { createHash } from 'node:crypto';
import { existsSync, renameSync } from 'node:fs';
import { mkdir, readFile, readdir, readlink, realpath, symlink, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { expect, it, type TestContext } from 'vitest';
import { liveBakeSettings, readHubSettings } from '../../src/platform/settings.server.ts';
import { publicationStamp, restoreBake, withBakeStaging, type BakeResultJson, type BakeStoreInput } from '../../src/slices/stage-build/bake-store.server.ts';
import { tempDir } from '../helpers/build.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function setup({ onTestFinished }: TestContext) {
	const tmp = await tempDir('ph-data-dir-');
	onTestFinished(tmp.cleanup);
	const root = tmp.dir;
	const bridge = join(root, 'bridge');
	const parts = join(root, 'volume/parts');
	await mkdir(parts, { recursive: true });
	await symlink('volume/parts', bridge, 'dir');
	await mkdir(join(root, 'content'));
	const env = { PRESENTATION_CONTENT: './content', HUB_CACHE_DIR: './cache' };
	const settings = readHubSettings(env, root);
	const input = (path: string, cwd = root): BakeStoreInput => ({
		hubRoot: settings.hubRoot, contentRoot: settings.contentRoot, cacheDir: settings.cacheDir, sources: [],
		dataDir: liveBakeSettings({ ...env, HUB_DATA_DIR: path }, settings, cwd).dataDir,
		id: 'demo', inputHash: hash('input'), segmentIds: ['one'], hasPlaceholder: false,
		version: { engine: 'chromium', browser: '123', comparator: '1' }
	});
	const raw = bridge + sep + '../new/data';
	return { input, root, bridge, parts, raw, target: join(root, 'volume/new/data'), other: join(root, 'new/data') };
}

async function writePair(dir: string, input: BakeStoreInput): Promise<BakeResultJson> {
	await writeFile(join(dir, 'deck.html'), 'html');
	await writeFile(join(dir, 'deck.zip'), 'zip');
	const check = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
	return {
		htmlHash: hash('html'), zipHash: hash('zip'), verdict: {
			hasPlaceholder: false, comparison: {
				ok: true, version: input.version, failures: [],
				checks: [
					{ ...check, format: 'hub', phase: 'repaint' },
					{ ...check, format: 'inline', phase: 'repaint' },
					{ ...check, format: 'inline', phase: 'compare' },
					{ ...check, format: 'folder', phase: 'repaint' },
					{ ...check, format: 'folder', phase: 'compare' }
				]
			}
		}
	};
}

const publish = (input: BakeStoreInput) => withBakeStaging(input, (dir) => writePair(dir, input), () => true);
const stamp = (input: BakeStoreInput) => publicationStamp(input, input.id);

it('원본 폴더에서 실행해도 앞의 ..로 빠져나와 지정한 형제 폴더를 쓴다', async (ctx) => {
	const { input, root, target, other } = await setup(ctx);
	const cwd = join(root, 'content');
	const plain = input('../new/data', cwd);
	expect(await publish(plain)).not.toBeNull();
	expect(plain.dataDir).toBe(other);
	const linked = input('./../bridge/../new/data', cwd);
	const first = await publish(linked);
	expect(first).not.toBeNull();
	expect(await restoreBake(input(target))).toEqual(first);
	expect(await readdir(cwd)).toEqual([]);
});

it('데이터 경로의 링크 뒤 ..를 따라간 폴더에서만 게시하고 복원한다', async (ctx) => {
	const { input, raw, target, other } = await setup(ctx);
	const linked = input('bridge/../new/data');
	const direct = input(target);
	const separate = { ...input('./new/data'), inputHash: hash('separate') };
	expect(separate.dataDir).toBe(other);
	const old = await publish(separate);
	const before = stamp(separate);
	const first = await publish(linked);
	expect(first).not.toBeNull();
	expect(await realpath(raw)).toBe(target);
	expect(await restoreBake(direct)).toEqual(first);
	expect(await restoreBake(input(raw))).toEqual(first);
	expect(stamp(separate)).toBe(before);
	expect(await restoreBake(separate)).toEqual(old);
	const deck = join(target, 'bakes/demo');
	expect(await realpath(join(deck, 'last-passed'))).toBe(await realpath(join(deck, 'latest')));
});

it('게시 감시는 같은 실제 데이터 폴더를 보고 다른 보관본의 변화는 건너뛴다', async (ctx) => {
	const { input, raw, target, other } = await setup(ctx);
	const linked = { ...input(target), dataDir: raw };
	const empty = stamp(linked);
	expect(await restoreBake(linked)).toBeNull();
	expect(stamp(linked)).toBe(empty);
	await publish(input(target));
	const saved = stamp(linked);
	expect(saved).not.toBe(empty);
	expect(saved).toBe(stamp(input(target)));
	await publish(input(other));
	expect(stamp(linked)).toBe(saved);
	const zip = join(target, 'bakes/demo/latest/deck.zip');
	await writeFile(zip, 'bad');
	expect(stamp(linked)).not.toBe(saved);
	expect(await restoreBake(linked)).toBeNull();
	await writeFile(zip, 'zip');
	expect(await restoreBake(linked)).not.toBeNull();
});

it('링크 뒤 .. 앞에서 원본이나 캐시를 지나면 바깥에도 폴더를 만들지 않는다', async (ctx) => {
	const { input, parts, raw, root } = await setup(ctx);
	const guard = join(parts, 'original');
	await writeFile(guard, '원본');
	for (const paths of [{ sources: [parts] }, { cacheDir: parts }, { contentRoot: parts }, { hubRoot: parts }]) {
		const next = { ...input(raw), ...paths };
		await expect(restoreBake(next)).rejects.toThrow('소스');
		await expect(publish(next)).rejects.toThrow('소스');
	}
	expect(await readFile(guard, 'utf8')).toBe('원본');
	expect(await readdir(join(root, 'volume'))).toEqual(['parts']);
	expect(existsSync(join(root, 'new'))).toBe(false);
});

it('없는 경로나 파일을 거친 ..는 새 데이터 폴더로 취급하지 않는다', async (ctx) => {
	const { input, root } = await setup(ctx);
	await writeFile(join(root, 'file'), '원본');
	for (const path of ['missing/../data', 'file/../data']) {
		await expect(restoreBake(input(path))).rejects.toThrow();
	}
	expect(existsSync(join(root, 'data'))).toBe(false);
});

it.for(['굽는 도중', '게시 직전'])('%s 데이터 링크가 다른 저장소를 가리키면 앞 판을 덮지 않는다', async (when, ctx) => {
	const { input, raw, target, bridge, root, other } = await setup(ctx);
	const previous = await publish(input(target));
	const pointer = join(target, 'bakes/demo/.current');
	const saved = await readlink(pointer);
	const next = { ...input(target), dataDir: raw, inputHash: hash('next') };
	const replacement = join(root, 'replacement');
	await mkdir(join(root, 'second'));
	await symlink('second', replacement, 'dir');
	const result = await withBakeStaging(next, (dir) => {
		if (when === '굽는 도중') renameSync(replacement, bridge);
		return writePair(dir, next);
	}, () => true, () => {
		if (when === '게시 직전') renameSync(replacement, bridge);
		return true;
	});
	expect(result).toBeNull();
	expect(await readlink(pointer)).toBe(saved);
	expect(await restoreBake(input(target))).toEqual(previous);
	expect(existsSync(other)).toBe(false);
});
