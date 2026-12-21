/** Resolves local, direct HTTP video, and HTML page sources before cutting the requested interval. */
import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { temporaryCollection, trimRecording } from './effect-video.server.ts';
import { openWeb, webUrl, type WebCollectionOptions } from './site-network.server.ts';
import { recordSite } from './site.server.ts';

/** A clip file ready for media ingestion and its original time interval in seconds. */
export type EffectCollection = {
	url?: string; title: string; notes: string; recording: string;
	clip: { from: number; to: number };
};

const downloadLimit = 512 * 1024 * 1024;

/** Opens the announced source and stages only downloadable video bytes. HTML is rendered using a clean browser. */
async function effectSource(input: string, directory: string, options: WebCollectionOptions) {
	if (!URL.canParse(input)) {
		const recording = resolve(input);
		if (!(await stat(recording)).isFile()) throw new Error('동영상 파일을 넣는다.');
		return { title: basename(recording), notes: '', recording };
	}
	const url = webUrl(input);
	const source = await openWeb(url, options, 'GET', { accept: 'video/*,text/html,application/xhtml+xml,*/*;q=0.5' });
	const { response } = source;
	try {
		const mime = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
		if (mime === 'text/html' || mime === 'application/xhtml+xml') {
			return { url: url.href, ...await recordSite(source, directory, options) };
		}
		const recording = join(directory, 'source-video');
		if (Number(response.headers['content-length']) > downloadLimit) throw new Error('원본 동영상 크기 한도를 넘었다.');
		await pipeline(response, async function* (chunks: AsyncIterable<unknown>) {
			let total = 0;
			for await (const bytes of chunks) {
				if (!Buffer.isBuffer(bytes)) throw new Error('동영상 응답 본문을 읽지 못했다.');
				total += bytes.byteLength;
				if (total > downloadLimit) throw new Error('원본 동영상 크기 한도를 넘었다.');
				yield bytes;
			}
		}, createWriteStream(recording, { flags: 'wx' }));
		return { url: url.href, title: basename(url.pathname) || url.hostname, notes: '', recording };
	} finally {
		response.destroy();
	}
}

/** Validates seconds before opening a source. A successful clip remains readable until the caller disposes it. */
export async function collectEffect(
	input: string, from: number, to: number, options: WebCollectionOptions = {}
): Promise<EffectCollection & { dispose(): Promise<void> }> {
	if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) {
		throw new Error('시각은 0 이상이고 끝이 시작보다 큰 유한한 초 값이어야 한다.');
	}
	if (!input.trim()) throw new Error('동영상 파일이나 공개 HTTP(S) 주소를 넣는다.');
	return temporaryCollection(async (directory) => {
		const source = await effectSource(input, directory, options);
		const recording = join(directory, 'clip.mp4');
		await trimRecording(source.recording, from, to, recording);
		return { ...source, recording, clip: { from, to } };
	});
}
