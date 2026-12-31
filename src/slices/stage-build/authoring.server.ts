import { startCaptureServer, type ServeCaptureMedia } from '../../platform/capture-server.server.ts';
import { sceneMetasOf, type BuiltGenerationJson, type SceneMetaListJson } from './generation.wire.ts';
import type { FailedPinJson } from './pinned-scene.values.ts';
import type { CandidatePorts } from './ports.ts';
import { writeCandidateShot } from './shot.server.ts';
import { thumbnailSource } from './thumbnail.server.ts';
import { withBuiltCandidate, type CandidateInput, type CheckedCandidate } from './write-candidate.server.ts';

type Input = CandidateInput & { cacheDir: string };
type Shot = { action: 'shot'; deck: string; stop: number };
export type AuthoringCommand = { action: 'check' | 'scenes' | 'themes' } | Shot;
export type AuthoringResult =
	| { state: 'checked'; commit: string; errors: string[] }
	| { state: 'shot'; commit: string; file: string }
	| { state: 'scenes'; commit: string; scenes: SceneMetaListJson['scenes']; failedPins: FailedPinJson[]; samePins: string[] }
	| { state: 'themes'; commit: string; themes: string[]; themeErrors: BuiltGenerationJson['themeErrors'] }
	| { state: 'rejected'; commit: string; code: string; message: string };

type Ports = {
	readCheckout: CandidatePorts['readCheckout'];
	withValidated(input: CandidateInput, use: (checked: CheckedCandidate) => Promise<void>): Promise<boolean>;
	forShot(checked: CheckedCandidate, scenes: SceneMetaListJson): Parameters<typeof thumbnailSource>[4] & { serveMedia: ServeCaptureMedia };
	capture(request: {
		url: string; canvas: { w: number; h: number }; stops: number; steps: { at: number; inspect: boolean }[];
	}): Promise<{ ok: true; shots: { png: Uint8Array }[] } | { ok: false; stop: number | null; message: string }>;
};

const rejected = (commit: string, code: string, message: string): AuthoringResult =>
	({ state: 'rejected', commit, code, message });

/** 지금 세대를 다시 묻거나 썸네일 캐시를 읽지 않고 검사한 세대의 한 자리를 직접 찍는다. */
async function shoot(input: Input, command: Shot, checked: CheckedCandidate, ports: Ports): Promise<AuthoringResult> {
	const { commit, commonDir, generation } = checked;
	const snapshot = { generation, lastBuild: null };
	const media = ports.forShot(checked, sceneMetasOf(snapshot));
	const target = { deck: command.deck, stop: String(command.stop) };
	const source = await thumbnailSource(snapshot, target, new URLSearchParams(), true, media);
	if ('status' in source) return rejected(commit, 'shot-input', source.message);
	if (source.html === null) return rejected(commit, 'shot-failed', '캡처 문서를 만들지 못했습니다.');
	const server = await startCaptureServer({
		generationDir: source.dir, generationId: source.generation, serveMedia: media.serveMedia
	});
	let result;
	try {
		result = await ports.capture({
			url: server.add(source.html), canvas: source.canvas, stops: source.stops, steps: [{ at: source.index, inspect: false }]
		});
	} catch {
		return rejected(commit, 'shot-failed', '촬영 브라우저를 열거나 화면을 찍지 못했습니다.');
	} finally {
		await server.close();
	}
	if (!result.ok) {
		const where = result.stop === null ? '덱 열기' : '정지 자리 ' + result.stop;
		return rejected(commit, 'shot-failed', where + ' 촬영 실패. ' + result.message);
	}
	const shot = result.shots[0];
	if (!shot) return rejected(commit, 'shot-failed', '촬영한 그림이 없습니다.');
	const sources = [input.hubRoot, input.contentRoot, input.contentRoot + '.workspaces', commonDir];
	try {
		const file = await writeCandidateShot(input.cacheDir, sources, shot.png);
		return { state: 'shot', commit, file };
	} catch {
		return rejected(commit, 'shot-output', '허브 캐시의 exports 폴더에 그림을 저장하지 못했습니다.');
	}
}

/** 저장·소유 확인은 호출자가 쓰기 큐 안에서 끝냈다. 도는 동안 실험이 더 저장돼도 모든 결과에 그때 고정한 커밋을 돌려준다. */
export async function authorCandidate(input: Input, command: AuthoringCommand, ports: Ports): Promise<AuthoringResult> {
	const { commit } = input;
	const errors: string[] = [];
	let interruption: string | undefined;
	const candidate = { ...input, report: (message: string) => errors.push(message), interrupted: (message: string) => { interruption = message; } };
	try {
		if (command.action === 'scenes' || command.action === 'themes') {
			const catalog = await withBuiltCandidate(candidate, ports.readCheckout, async ({ generation }): Promise<AuthoringResult> => {
				const { failedPins = [], samePins = [] } = generation.manifest;
				if (command.action === 'scenes') return { state: 'scenes', commit, ...sceneMetasOf({ generation, lastBuild: null }), failedPins, samePins };
				return { state: 'themes', commit, themes: Object.keys(generation.manifest.themes).sort(), themeErrors: generation.themeErrors };
			});
			if (interruption) return rejected(commit, 'check-unavailable', interruption);
			return catalog ?? rejected(commit, 'build-failed', errors[0] ?? '저장한 내용으로 세대를 만들지 못했습니다.');
		}
		let shot: AuthoringResult | undefined;
		const passed = await ports.withValidated(candidate, async (checked) => {
			if (command.action === 'shot') shot = await shoot(candidate, command, checked, ports);
		});
		if (interruption) return rejected(commit, 'check-unavailable', interruption);
		if (!passed && !errors.length) errors.push('저장한 커밋을 열거나 검사하지 못했습니다.');
		if (command.action === 'check') return { state: 'checked', commit, errors };
		return shot ?? rejected(commit, 'check-failed', errors.join('\n'));
	} catch {
		return rejected(commit, 'authoring-failed', '저장한 내용의 처리에 실패했습니다.');
	}
}
