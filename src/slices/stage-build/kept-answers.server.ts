/**
 * 쓰기 검사가 기억하는 빌더의 답을 허브의 캐시 폴더에도 남긴다. 서버를 다시 켠 뒤의 첫 저장이 같은 내용을 다시 빌드하지 않게 한다.
 * 기록은 캐시다. 없거나 깨졌거나 쓰지 못하면 다시 빌드할 뿐이다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as v from 'valibot';
import type { PinnedGeneration } from './build-memory.server.ts';
import { readBuildJson } from './generation.wire.ts';

/** 답 하나는 1MB 남짓이다. 라이브와 실험들의 답이 서로를 밀어내지 않을 만큼 둔다. */
const LIMIT = 16;
const SIZE_LIMIT = 32 * 1024 * 1024;
/** 앞은 빌더 입력의 열쇠이고, 뒤는 그 세대에 넣은 묶은 장면이다. 이 이름이 아닌 파일은 읽지도 치우지도 않는다. */
const NAME = /^([0-9a-f]{64})\.[0-9a-f]{16}\.(?:json|[0-9a-f-]{36}\.tmp)$/;

/** 이름이 바뀐 파일의 답을 다른 내용에 쓰지 않도록 열쇠를 안에도 적는다. */
const StoredShape = v.object({ inputs: v.string(), answer: v.unknown() });

const folderIn = (cacheDir: string) => join(cacheDir, 'builder-answers');

/** 입력이 같은 답을 모두 읽는다. 오래 쓰지 않은 것부터다. 읽은 답은 방금 쓴 것으로 친다. */
export async function readAnswers(cacheDir: string | undefined, inputs: string): Promise<PinnedGeneration[]> {
	if (!cacheDir) return [];
	const answers: PinnedGeneration[] = [];
	for (const { name, path } of await listed(folderIn(cacheDir))) {
		if (NAME.exec(name)?.[1] !== inputs || !name.endsWith('.json')) continue;
		const answer = await readAnswer(path, inputs);
		if (answer) answers.push(answer);
	}
	return answers;
}

async function readAnswer(path: string, inputs: string): Promise<PinnedGeneration | null> {
	try {
		const info = await lstat(path);
		if (!info.isFile() || info.size > SIZE_LIMIT) return null;
		const stored = v.parse(StoredShape, JSON.parse(await readFile(path, 'utf8')));
		if (stored.inputs !== inputs) return null;
		const answer = readBuildJson(stored.answer);
		if (!answer?.ok || !answer.sourcePins || answer.themeErrors.length) return null;
		const now = new Date();
		await utimes(path, now, now);
		return { ...answer, sourcePins: answer.sourcePins };
	} catch {
		return null;
	}
}

/** 임시 파일에 다 쓴 뒤 이름을 바꾼다. 넘친 만큼 오래 쓰지 않은 것부터 지운다. 쓰다 끊긴 임시 파일도 함께 센다. */
export async function keepAnswer(
	cacheDir: string | undefined, inputs: string, { manifest, themeErrors, sourcePins, drawing }: PinnedGeneration
): Promise<void> {
	if (!cacheDir || themeErrors.length) return;
	const folder = folderIn(cacheDir);
	const pins = createHash('sha256').update(JSON.stringify(manifest.pins ?? [])).digest('hex').slice(0, 16);
	const file = join(folder, `${inputs}.${pins}.json`);
	const temporary = join(folder, `${inputs}.${pins}.${randomUUID()}.tmp`);
	try {
		await mkdir(folder, { recursive: true });
		// 세대 폴더는 후보와 함께 지워진다. 읽을 때 꼴을 그대로 검사하도록 빈 자리만 둔다.
		const answer = { ok: true, dir: '', manifest, themeErrors, sourcePins, drawing };
		await writeFile(temporary, JSON.stringify({ inputs, answer }), { flag: 'wx', mode: 0o600 });
		await rename(temporary, file);
		for (const { path } of (await listed(folder)).slice(0, -LIMIT)) await unlink(path).catch(() => undefined);
	} catch {
		await unlink(temporary).catch(() => undefined);
		console.warn('[content-landing] 빌더의 답을 캐시에 남기지 못했다. 서버를 다시 켠 뒤의 첫 저장이 다시 빌드한다');
	}
}

/** 오래 쓰지 않은 것부터. 폴더가 없거나 그 사이에 사라진 파일은 건너뛴다. */
async function listed(folder: string): Promise<{ name: string; path: string }[]> {
	const names = (await readdir(folder).catch(() => [])).filter((name) => NAME.test(name));
	const found = await Promise.all(names.map(async (name) => {
		const path = join(folder, name);
		const info = await lstat(path).catch(() => null);
		return info ? [{ name, path, used: info.mtimeMs }] : [];
	}));
	return found.flat().sort((a, b) => a.used - b.used);
}
