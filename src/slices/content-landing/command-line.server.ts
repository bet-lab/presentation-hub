/** 덱과 요청 명령이 함께 쓰는 인자 읽기, 글 다듬기, 고칠 작업 사본의 확인이다. 쓰는 법이 틀리면 2로 끝난다. */
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { commandCheckout } from './command-checkout.server.ts';
import type { ExperimentCommandJson, ExperimentCommandResponseJson } from './command-experiment.wire.ts';
import { resolving } from './deck-file.server.ts';
import { unfinished } from './experiment-media-files.server.ts';

/** 덱의 글에 든 줄바꿈, 터미널 제어 문자, 글의 방향을 뒤집는 문자는 한 줄의 출력을 속일 수 있어 빈칸으로 바꾼다. */
export const cell = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, ' ');
export const line = (...cells: string[]) => cells.map(cell).join(' · ');

export const time = (at: number) => new Date(at).toLocaleString('sv-SE').slice(0, 16);
/** 구간을 번호와 이름으로 부르고, 뒤이은 명령에 넣을 id를 잇는다. */
export const segmentName = (number: number, title: string, id: string) =>
	`${number}번 「${title.length > 40 ? title.slice(0, 40) + '…' : title}」 (${id})`;

/** 모르는 옵션, 값이 없는 옵션, 두 번 적은 옵션이면 null이다. */
export function readOptions<O extends NonNullable<ParseArgsConfig['options']>>(args: string[], options: O) {
	try {
		const { values, positionals, tokens } = parseArgs({
			args, allowPositionals: true, tokens: true, options: { ...options, server: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
		});
		return tokens.filter(({ kind }) => kind === 'option').length === Object.keys(values).length ? { values, positionals } : null;
	} catch {
		return null;
	}
}

export function usage(text: string, asked = false): number {
	(asked ? console.log : console.error)(text);
	return asked ? 0 : 2;
}

export const STALE = '그사이 작업 사본이 저장되어 커밋이 달라졌습니다. 같은 명령을 다시 실행하세요.';
/** 허브에 한 번 묻는다. 거절과 끊긴 답은 까닭을 적어 던진다. */
export type AskHub = (command: ExperimentCommandJson) => Promise<ExperimentCommandResponseJson>;
/** 서버 주소를 적지 않으면 HUB_SERVER와 기본 주소를 쓴다. */
export type ConnectHub = (server?: string) => AskHub;
export type SceneList = { scenes: Extract<ExperimentCommandResponseJson, { state: 'scenes' }>['scenes'] };

/** 이 실험의 파일을 명령이 고쳐도 되는지 허브에 확인하고, 저장한 커밋의 장면 선언을 받는다. 스스로 되풀이하지 않는다. */
export async function openWork(cwd: string, env: NodeJS.ProcessEnv, ask: AskHub): Promise<{ site: Checkout; scenes: SceneList }> {
	const here = await commandCheckout(cwd, env).catch(() => null);
	if (!here) throw new Error('hub try로 받은 실험 작업 사본에서 실행하세요.');
	const target = { branch: here.branch, checkout: here.checkout };
	const state = await ask({ action: 'status', ...target });
	if (state.state !== 'ready' || state.root !== here.root || state.branch !== here.branch) {
		throw new Error('허브가 확인한 작업 사본이 다릅니다.');
	}
	if (state.owner !== 'files') throw new Error('파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.');
	if (state.active) throw new Error(resolving);
	if (state.mediaPending) throw new Error(unfinished(here));
	const list = await ask({ action: 'scenes', ...target });
	const site = await bindCheckout(here);
	if (state.commit !== here.checkout.commit || list.state !== 'scenes' || list.commit !== here.checkout.commit ||
		(await readHead(site)).text !== here.checkout.commit) throw new Error(STALE);
	return { site, scenes: { scenes: list.scenes } };
}
