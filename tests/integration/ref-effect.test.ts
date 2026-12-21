/** Tests real frame-accurate video cuts from files, direct URLs, and rendered web pages. */
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { collectEffect } from '../../src/slices/references/effect.server.ts';

/** Encodes four one-second colors with a single long GOP so input keyframe cuts would be visibly wrong. */
async function withVideo(run: (path: string) => Promise<void>): Promise<void> {
	const directory = await mkdtemp(join(tmpdir(), 'ref-effect-input-'));
	try {
		const path = join(directory, 'colors.mp4');
		execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64:r=20:d=4',
			'-vf', "drawbox=c=lime:t=fill:enable='between(t,1,1.99)',drawbox=c=blue:t=fill:enable='between(t,2,2.99)',drawbox=c=white:t=fill:enable='gte(t,3)'",
			'-c:v', 'libx264', '-g', '120', '-threads', '2', path]);
		await run(path);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

/** Verifies duration and first/last colors from a decoded cut within the source GOP. */
function expectGreenToBlue(path: string): void {
	const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], { encoding: 'utf8' }));
	expect(seconds).toBeCloseTo(1.5, 2);
	for (const [seek, channel] of [[[], 1], [['-sseof', '-0.08'], 2]] satisfies [string[], number][]) {
		const frame = execFileSync('ffmpeg', ['-v', 'error', ...seek, '-i', path, '-vf', 'scale=1:1', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-threads', '1', 'pipe:1']);
		expect(frame[channel]).toBeGreaterThan(235);
		expect([...frame].filter((_, index) => index !== channel).every((value) => value < 12)).toBe(true);
	}
}

test('cuts fractional seconds from the local recording and preserves the original', async () => {
	await withVideo(async (source) => {
		const cut = await collectEffect(source, 1.25, 2.75);
		try {
			expect(cut.clip).toEqual({ from: 1.25, to: 2.75 });
			expectGreenToBlue(cut.recording);
		} finally {
			await cut.dispose();
		}
		await expect(access(source)).resolves.toBeUndefined();
		await expect(access(cut.recording)).rejects.toMatchObject({ code: 'ENOENT' });
		await expect(collectEffect(source, 1.25, 4.01)).rejects.toThrow('4초 이하');
	});
});

test('distinguishes an HTML page from an extensionless video behind an HTTP redirect', async () => {
	await withVideo(async (source) => {
		const video = await readFile(source);
		const server = createServer(({ url }, response) => {
			if (url === '/go') response.writeHead(302, { location: '/download' }).end();
			else if (url === '/download') response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(video);
			else if (url === '/page') response.writeHead(302, { location: '/view' }).end();
			else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
				.end('<!doctype html><title>Field Notes</title><style>body{margin:0;background:#592c7b;min-height:721px}h1{margin:0}</style><h1>Field Notes</h1>');
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		try {
			const address = server.address();
			if (!address || typeof address === 'string') throw new Error('TCP 시험 주소가 필요하다.');
			const localOrigin = `http://127.0.0.1:${address.port}`;
			const direct = await collectEffect(`${localOrigin}/go`, 1.25, 2.75, { localOrigin });
			try {
				expectGreenToBlue(direct.recording);
			} finally {
				await direct.dispose();
			}
			const page = await collectEffect(`${localOrigin}/page`, 0.25, 0.75, { localOrigin });
			try {
				expect(page.title).toBe('Field Notes');
				expect(page.notes).toContain('721px');
				const duration = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', page.recording], { encoding: 'utf8' });
				expect(Number(duration)).toBeCloseTo(0.5, 2);
			} finally {
				await page.dispose();
			}
		} finally {
			server.close();
		}
	});
});

test('rejects invalid times before opening the recording', async () => {
	for (const [from, to] of [[-1, 2], [2, 2], [2, 1], [Number.NaN, 3], [0, Infinity]]) {
		await expect(collectEffect('missing.mp4', from, to)).rejects.toThrow('유한한 초');
	}
});
