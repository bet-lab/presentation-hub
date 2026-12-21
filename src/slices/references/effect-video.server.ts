/** FFmpeg boundary for encoding page recordings and trimming a local video. */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import * as v from 'valibot';

const execute = promisify(execFile);
const videoInput = [
	'-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts,flv,ogg,gif'
];
const videoOutput = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-threads', '2', '-movflags', '+faststart'];
const probeOutput = v.object({
	format: v.object({ duration: v.optional(v.string()) }),
	streams: v.array(v.object({ duration: v.optional(v.string()) }))
});

/** Owns a unique staging directory until the consuming callback succeeds and transfers its disposal function. */
export async function temporaryCollection<T>(
	run: (directory: string) => Promise<T>
): Promise<T & { dispose(): Promise<void> }> {
	const directory = await mkdtemp(join(tmpdir(), 'presentation-ref-'));
	const dispose = () => rm(directory, { recursive: true, force: true });
	try {
		return { ...await run(directory), dispose };
	} catch (error) {
		await dispose();
		throw error;
	}
}

/** Runs a bounded local child process and surfaces diagnostic text for actionable failures. */
async function runVideo(tool: 'ffmpeg' | 'ffprobe', args: string[]): Promise<string> {
	try {
		return (await execute(tool, args, { timeout: 180_000, maxBuffer: 1_048_576, killSignal: 'SIGKILL' })).stdout;
	} catch (cause) {
		throw new Error(`${tool} 실행 실패. 설치 상태와 동영상 형식을 확인한다.`, { cause });
	}
}

/** Reads duration in seconds from the first non-cover video stream, falling back to the container duration. */
export async function videoDuration(path: string): Promise<number> {
	const output: unknown = JSON.parse(await runVideo('ffprobe', [
		'-v', 'error', ...videoInput, '-select_streams', 'V:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', '-i', path
	]));
	const { streams, format } = v.parse(probeOutput, output);
	const stream = streams[0];
	const streamDuration = Number(stream?.duration);
	const duration = Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : Number(format.duration);
	if (!stream || !Number.isFinite(duration) || duration <= 0) throw new Error('길이를 알 수 있는 동영상 트랙이 필요하다.');
	return duration;
}

/** Makes an MP4 from numbered JPEG viewport frames at a fixed rate, with a half-second hold at both ends. */
export async function encodeScrollFrames(frames: string, fps: number, output: string): Promise<void> {
	await runVideo('ffmpeg', [
		'-nostdin', '-hide_banner', '-loglevel', 'error', '-framerate', String(fps), '-i', frames,
		'-vf', 'tpad=start_mode=clone:start_duration=0.5:stop_mode=clone:stop_duration=0.5',
		'-an', ...videoOutput, output
	]);
}

/** Decodes and re-encodes the selected time interval so cuts work between input keyframes. */
export async function trimRecording(input: string, from: number, to: number, output: string): Promise<void> {
	const duration = await videoDuration(input);
	if (to > duration) throw new Error(`끝 시각은 원본의 영상 길이 ${duration}초 이하여야 한다.`);
	await runVideo('ffmpeg', [
		'-nostdin', '-hide_banner', '-loglevel', 'error', ...videoInput, '-i', input,
		'-ss', from.toFixed(6), '-t', (to - from).toFixed(6),
		'-map', '0:V:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
		'-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', ...videoOutput, '-c:a', 'aac', output
	]);
	await videoDuration(output);
}
