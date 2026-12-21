/** 검증기가 읽는 것은 빌더의 ZIP 한 가지다. 경로, 별도 파일 바이트, 디렉터리와 본문의 불일치를 거절한다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { expect, it } from 'vitest';
import { unpackBake } from '../../src/slices/capture/bake-archive.server.ts';
import { tempDir } from '../helpers/build.ts';

/** 빌더처럼 자료 기술자를 쓰는 ZIP을 만든다. 같은 이름을 둘 넣을 수도 있다. */
function pack(names: string[]) {
	const chunks: Uint8Array[] = [];
	const zip = new Zip((error, bytes) => {
		if (error) throw error;
		chunks.push(bytes);
	});
	for (const name of names) {
		const file = name === 'index.html' ? new ZipDeflate(name) : new ZipPassThrough(name);
		zip.add(file);
		file.push(Buffer.from('내용'), true);
	}
	zip.end();
	return Buffer.concat(chunks);
}

it('안전한 이름의 본문과 옆 매체만 복원하고, 중복·변조·경로 이탈·끝이 잘린 파일은 거부한다', async () => {
	const temp = await tempDir('ph-bake-archive-');
	try {
		const file = join(temp.dir, 'deck.zip');
		const hash = createHash('sha256').update('내용').digest('hex');
		const side = 'media/' + hash + '.png';
		const good = pack(['index.html', side]);
		let n = 0;
		const unpack = async (bytes: Uint8Array) => {
			await writeFile(file, bytes);
			const dir = join(temp.dir, String(n++));
			await mkdir(dir);
			await unpackBake(file, dir, new AbortController().signal);
			return dir;
		};
		const dir = await unpack(good);
		expect(await readFile(join(dir, side), 'utf8')).toBe('내용');
		expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe('내용');

		const different = Buffer.from(good);
		different.write('other.html', 30);
		const link = Buffer.from(good);
		link.writeUInt32LE(0xa1ff0000, link.indexOf('PK\x01\x02') + 38);
		const corrupt = Buffer.from(good);
		corrupt[corrupt.indexOf('내용')] = 0;
		for (const bytes of [link, different, corrupt, good.subarray(0, -1), pack([side]), pack(['index.html', 'index.html'])]) {
			await expect(unpack(bytes)).rejects.toThrow();
		}
		for (const name of ['../escape', '/escape', 'media/../escape', side + '\\', 'media/' + '0'.repeat(64) + '.png', 'extra', side + '.js']) {
			await expect(unpack(pack(['index.html', name]))).rejects.toThrow();
		}
		await expect(readFile(join(temp.dir, 'escape'))).rejects.toMatchObject({ code: 'ENOENT' });
	} finally {
		await temp.cleanup();
	}
});
