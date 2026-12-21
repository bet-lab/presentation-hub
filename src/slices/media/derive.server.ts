import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { DerivedRole } from './derived.values.ts';

// 영상은 ffmpeg 로, 그림은 sharp 로 만든다. 설정이 곧 인코딩 정책이다. 아래 인자를 바꿔 파생본이 달라지면 ENCODING 의 판을 올린다.
// 그래야 다시 들일 때 새 파생본을 만들고, 새 관계 파일이 옛 것을 대신한다(옛 관계 파일은 지우지 않는다).
// - 재생용(play): H.264(libx264, yuv420p), 소리는 AAC, 색인을 파일 앞에 둔다(faststart). 키프레임은 0.5초마다 둔다. 발표는
//   영상을 정지 자리마다 되감으므로 가까운 키프레임에서 바로 그리게 하려는 것이다. 해상도와 프레임 속도는 원본 그대로다
//   (yuv420p 는 짝수 크기만 받으므로 홀수 변은 한 화소 줄인다).
// - 포스터(poster): 첫 프레임의 JPEG.
// 원본의 메타데이터는 옮기지 않고 인코더 판 글자도 적지 않는다. 같은 ffmpeg 로 같은 원본을 다시 인코딩하면 같은 바이트가 나온다.

/** 인코딩 정책. ffmpeg 는 부를 명령(이름이면 PATH 에서 찾는다)이고 version 은 영상, imageVersion 은 그림 정책의 판(1 이상의 정수)이다 */
export type EncodingJson = { ffmpeg: string; version: number; imageVersion?: number };

/** 지금 정책 */
export const ENCODING = { ffmpeg: 'ffmpeg', version: 1, imageVersion: 1 } satisfies EncodingJson;

const run = promisify(execFile);

// 입력은 이 기기의 파일 하나만 읽는다. 영상 파일이 가리키는 다른 주소를 따라가지 않는다
const INPUT = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file'];
const EXACT = ['-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact'];

// 0:V:0 은 표지 그림이 아닌 첫 영상 트랙이다. 없으면 ffmpeg 가 NO_VIDEO 의 글로 실패한다
const PLAY = [
	...['-map', '0:V:0', '-map', '0:a:0?'],
	...['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p'],
	...['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p'],
	...['-force_key_frames', 'expr:gte(t,n_forced*0.5)'],
	...['-c:a', 'aac', '-b:a', '160k'],
	...['-movflags', '+faststart', ...EXACT, '-flags:a', '+bitexact', '-f', 'mp4']
];
const POSTER = ['-map', '0:V:0', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '2', ...EXACT, '-f', 'mjpeg'];

const NO_VIDEO = /matches no streams/;

// ffmpeg 가 남긴 글에서 알림에 싣는 줄 수
const TAIL_LINES = 6;

/** ffmpeg 를 부를 수 있는가 */
export async function hasFfmpeg(ffmpeg: string): Promise<boolean> {
	try {
		await run(ffmpeg, ['-version']);
		return true;
	} catch {
		return false;
	}
}

const outputOf = (role: DerivedRole): string[] | null => {
	if (role.equals(DerivedRole.PLAY)) return PLAY;
	return role.equals(DerivedRole.POSTER) ? POSTER : null;
};

/** 만들지 못한 까닭. noVideo 는 영상 트랙이 없는 파일(소리만 든 파일)이고, detail 은 ffmpeg 가 남긴 글의 끝이다 */
export type DeriveFailedJson = { noVideo: boolean; detail: string };

/**
 * 그림은 방향을 적용한 뒤 무손실로 인코딩한다. sharp 의 기본 엄격도로 해독하거나 인코딩하지 못하면 이 후보만 생략한다.
 * 파일 입출력은 호출자가 맡아 읽기·쓰기 실패가 인코딩 경고에 섞이지 않도록 한다.
 */
export async function encodeImage(role: DerivedRole, bytes: Buffer): Promise<Buffer | null> {
	const image = sharp(bytes).autoOrient();
	// exact 는 투명한 픽셀의 RGB 도 보존한다
	if (role.equals(DerivedRole.WEBP)) image.webp({ lossless: true, exact: true });
	else if (role.equals(DerivedRole.AVIF)) image.avif({ lossless: true });
	else throw new Error(`그림 파생본의 역할이 아니다: ${role.text}`);
	return image.toBuffer().catch(() => null);
}

/**
 * 영상 원본(input)에서 그 역할의 파생본을 output 에 만든다. output 은 부르는 쪽이 차지한 임시 파일이다.
 * 만들었으면 null, 만들지 못했으면 그 까닭이다. 만들지 못했을 때 output 에 남은 것은 부르는 쪽이 지운다
 */
export async function deriveVideo(ffmpeg: string, role: DerivedRole, input: string, output: string): Promise<DeriveFailedJson | null> {
	const args = outputOf(role);
	if (args === null) throw new Error(`만들 줄 모르는 파생본의 역할이다: ${role.text}`);
	try {
		await run(ffmpeg, [...INPUT, '-i', input, ...args, output]);
		return null;
	} catch (error) {
		const stderr = error instanceof Error && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
		const lines = stderr.split('\n').filter((line) => line.trim() !== '');
		const detail = lines.length > 0 ? lines.slice(-TAIL_LINES).join('\n') : error instanceof Error ? error.message : String(error);
		return { noVideo: NO_VIDEO.test(stderr), detail };
	}
}
