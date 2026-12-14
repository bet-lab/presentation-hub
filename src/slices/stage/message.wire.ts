// 경계. 허브 화면과 플레이어가 주고받는 메시지, 장면 청크의 모듈, 구운 HTML 의 매체 표를 읽고 쓴다.
import type { Mount, SceneInput } from '@presentation-hub/scene-kit/core';
import * as v from 'valibot';
import {
	ChunkUrl,
	FieldName,
	InvalidCanvas,
	InvalidValue,
	LoadSeq,
	LogicalCanvas,
	MediaHash,
	Mode,
	Phase,
	Progress,
	SceneName,
	SceneProps,
	SceneTime,
	Seed
} from './canvas.values.ts';
import { Load, LoadRejected, NoReplyTarget, ReplyTarget, SceneChunks, StageInput } from './load.model.ts';

// ---------- 꼴 ----------

/** 세대의 장면 청크와 구운 셸의 boot 가 받는 장면의 꼴 */
export type SceneModule = {
	mount: Mount;
	scene: unknown;
	configureMedia(resolver: (ref: string) => string): void;
};
/** 구운 셸의 boot(scenes) 인자. 열쇠는 장면 id 다 */
export type BootScenes = Record<string, SceneModule>;
/** 구운 HTML 의 ph-data.media. 열쇠는 매체의 sha256 이다 */
export type BakedMediaJson = Record<string, { url: string } | { type: string; base64: string }>;

/** 플레이어가 허브 화면에 보내는 답 */
export type PlayerReplyJson =
	| { type: 'mounted'; seq: number; scene: string }
	| { type: 'failed'; seq: number; scene: string; message: string };

// ---------- load 읽기 ----------

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 읽은 칸은 값으로, 못 읽은 칸은 이름을 wrong 에 더하고 null 로 돌려준다 */
const field =
	(wrong: FieldName[]) =>
	<T>(name: string, parsed: T | InvalidValue): T | null => {
		if (parsed instanceof InvalidValue) {
			wrong.push(FieldName.of(name));
			return null;
		}
		return parsed;
	};

const readCanvas = (raw: unknown): LogicalCanvas | InvalidValue => {
	if (!isRecord(raw)) return new InvalidValue();
	const canvas = LogicalCanvas.parse(raw.width, raw.height);
	return canvas instanceof InvalidCanvas ? new InvalidValue() : canvas;
};

const readCss = (raw: unknown, base: string): ChunkUrl[] | InvalidValue => {
	if (!Array.isArray(raw)) return new InvalidValue();
	const urls: ChunkUrl[] = [];
	for (const item of raw) {
		const url = ChunkUrl.parse(item, base);
		if (url instanceof InvalidValue) return url;
		urls.push(url);
	}
	return urls;
};

/**
 * 허브 화면이 보낸 load. base 는 플레이어 문서의 주소다. 장면 주소가 그 문서와 출처가 같고 /g/<세대 id>/ 아래가 아니면
 * 거절한다. 거절은 틀린 칸을 모두 담고, 번호와 장면을 읽었으면 답할 곳을 함께 담는다.
 */
export function readLoad(data: unknown, base: string): Load | LoadRejected {
	if (!isRecord(data) || data.type !== 'load') return new LoadRejected([FieldName.of('type')], new NoReplyTarget());
	const wrong: FieldName[] = [];
	const read = field(wrong);

	const seq = read('seq', LoadSeq.parse(data.seq));
	const scene = isRecord(data.scene) ? data.scene : null;
	if (scene === null) wrong.push(FieldName.of('scene'));
	const name = scene === null ? null : read('scene.id', SceneName.parse(scene.id));
	const js = scene === null ? null : read('scene.js', ChunkUrl.parse(scene.js, base));
	const css = scene === null ? null : read('scene.css', readCss(scene.css, base));

	const input = isRecord(data.input) ? data.input : null;
	if (input === null) wrong.push(FieldName.of('input'));
	const progress = input === null ? null : read('input.progress', Progress.parse(input.progress));
	const time = input === null ? null : read('input.time', SceneTime.parse(input.time));
	const props = input === null ? null : read('input.props', SceneProps.parse(input.props));
	const phase = input === null ? null : read('input.phase', Phase.parse(input.phase));
	const mode = input === null ? null : read('input.mode', Mode.parse(input.mode));
	const seed = input === null ? null : read('input.seed', Seed.parse(input.seed));
	const canvas = input === null ? null : read('input.canvas', readCanvas(input.canvas));

	if (
		seq !== null && name !== null && js !== null && css !== null &&
		progress !== null && time !== null && props !== null && phase !== null && mode !== null && seed !== null && canvas !== null
	) {
		return new Load(
			seq,
			new SceneChunks(name, js, css),
			new StageInput(progress, time, props, phase, mode, seed, canvas)
		);
	}
	const replyTo = seq !== null && name !== null ? new ReplyTarget(seq, name) : new NoReplyTarget();
	return new LoadRejected(wrong, replyTo);
}

// ---------- 장면에 넘기는 입력 ----------

export function sceneInputJson(input: StageInput): SceneInput {
	return {
		progress: input.progress.value,
		time: input.time.seconds,
		props: input.props.entries,
		phase: input.phase.name,
		mode: input.mode.name,
		seed: input.seed.value,
		canvas: { width: input.canvas.width, height: input.canvas.height }
	};
}

// ---------- 답 ----------

export function mountedJson(target: ReplyTarget): PlayerReplyJson {
	return { type: 'mounted', seq: target.seq.value, scene: target.scene.text };
}

export function failedJson(target: ReplyTarget, message: string): PlayerReplyJson {
	return { type: 'failed', seq: target.seq.value, scene: target.scene.text, message };
}

export function rejectionMessage(rejected: LoadRejected): string {
	return `load 메시지의 칸이 맞지 않다: ${rejected.fields.map((f) => f.text).join(', ')}`;
}

/** 던져진 값에서 화면에 적을 까닭 */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	return typeof error === 'string' ? error : '알 수 없는 오류';
}

// ---------- 장면 청크 ----------

const isMount = (value: unknown): value is Mount => typeof value === 'function';
const isConfigure = (value: unknown): value is SceneModule['configureMedia'] => typeof value === 'function';

/** import() 한 장면 청크. mount 와 configureMedia 가 함수가 아니면 null 이다. */
export function readSceneModule(value: unknown): SceneModule | null {
	if (typeof value !== 'object' || value === null) return null;
	if (!('mount' in value) || !isMount(value.mount)) return null;
	if (!('configureMedia' in value) || !isConfigure(value.configureMedia)) return null;
	return { mount: value.mount, scene: 'scene' in value ? value.scene : null, configureMedia: value.configureMedia };
}

/**
 * 장면 청크가 내보낸 scene 의 id. 없거나 글이 아니면 null 이다. 정적 검사는 defineScene 의 id 만 보므로, 플레이어는 이 값이
 * 불러온 장면과 같은지 다시 본다(선언 뒤에 scene.id 를 바꾼 청크).
 */
export function sceneIdOfModule(module: SceneModule): string | null {
	const scene = module.scene;
	if (typeof scene !== 'object' || scene === null || !('id' in scene)) return null;
	return typeof scene.id === 'string' ? scene.id : null;
}

// ---------- 구운 HTML 의 매체 표 ----------

const BakedEntry = v.union([
	v.strictObject({ url: v.pipe(v.string(), v.minLength(1)) }),
	v.strictObject({ type: v.pipe(v.string(), v.minLength(1)), base64: v.string() })
]);
const BakedTable = v.record(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)), BakedEntry);

/** 구운 HTML 의 매체 표를 해시마다 읽는다. 꼴이 맞지 않으면 null 이다. 바이트는 처음 쓸 때 푼다. */
export function readBakedMedia(table: unknown): Map<string, BakedMediaJson[string]> | null {
	const result = v.safeParse(BakedTable, table);
	return result.success ? new Map(Object.entries(result.output)) : null;
}

/** 장면이 넘긴 media:<sha256> 의 해시. 꼴이 맞지 않으면 던진다(장면의 mount 가 그 까닭으로 실패한다). */
export function mediaHashOf(ref: string): string {
	const hash = MediaHash.parseRef(ref);
	if (hash instanceof InvalidValue) throw new Error(`매체 참조 꼴이 맞지 않는다: ${ref}`);
	return hash.hex;
}
