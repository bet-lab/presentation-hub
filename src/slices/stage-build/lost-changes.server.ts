/**
 * 운영체제가 알리지 않은 저장을 찾는다. 재귀 감시(FSEvents 등)를 쓰는 기기에서만 건다. 기기가 바쁘면 알림이 몇 초 늦거나 아예
 * 오지 않아, 알림만 기다리면 저장이 반영되지 않는다.
 *
 * 마지막으로 성공한 빌드가 아니라 마지막으로 시작한 빌드가 읽기 직전의 원본과 견준다. 그래서 거절된 빌드를 같은 파일로 되풀이하지
 * 않고, 그 뒤에 고친 파일은 찾는다. 파일을 열지 않고 이름과 서명(크기·시각·inode, 링크면 대상)만 본다.
 */
import type { BuildRequestJson, SourcePinJson } from './generation.wire.ts';
import { sourceChanges, sourceState } from './source-check.server.ts';
import type { TreeWatch } from './tree-watch.server.ts';

const CHECK_MS = 500;
/**
 * 같은 상태를 이만큼 이어서 본 뒤에 알린다(처음 본 때에서 1초). 저장 도중의 잘린 파일을 빌드하지 않고, 제때 오는 알림이 먼저
 * 처리하게 둔다
 */
const STEADY_CHECKS = 3;

type Base = SourcePinJson[0];
type State = { pins: SourcePinJson[]; key: string };

/** 반영으로 넘겨받은 상태에는 내용 해시(네 번째 칸)가 있고 새로 잰 상태에는 없다. 해시는 견주지 않는다. */
const stateOf = (pins: SourcePinJson[]): State =>
	({ pins, key: JSON.stringify(pins.map(([base, path, stamp]) => [base, path, stamp].join('\0')).sort()) });

export function createLostChanges(o: {
	request: BuildRequestJson;
	/** 지금 알려도 되는지. 멈췄거나 도는 빌드, 기다리는 빌드가 있으면 아니다 */
	ready(): boolean;
	/** 운영체제의 알림과 같은 길로 보낸다 */
	changed(base: Base, path: string | null): void;
}) {
	let tried: State | undefined;
	let seen: { key: string; checks: number } | undefined;
	let failure: string | undefined;

	/** 읽지 못해도 감시를 멈추지 않는다. 같은 오류는 읽게 될 때까지 다시 적지 않는다. */
	const read = (): State | undefined => {
		try {
			const state = stateOf(sourceState(o.request));
			failure = undefined;
			return state;
		} catch (error) {
			const text = String(error);
			if (failure !== text) console.error('감시할 원본 상태를 읽지 못했다', error);
			failure = text;
			return undefined;
		}
	};

	const check = (): void => {
		if (!tried || !o.ready()) {
			seen = undefined;
			return;
		}
		const now = read();
		if (!now || now.key === tried.key) {
			seen = undefined;
			return;
		}
		seen = { key: now.key, checks: seen?.key === now.key ? seen.checks + 1 : 1 };
		if (seen.checks < STEADY_CHECKS) return;
		seen = undefined;
		for (const { base, path } of sourceChanges(o.request, tried.pins)(now.pins)) o.changed(base, path);
	};

	return {
		/** 빌더가 읽기 직전에 부른다. 반영한 세대를 받아들일 때는 그 세대의 원본 상태를 넘긴다. */
		building(adopted?: SourcePinJson[]): void {
			// 읽지 못하면 앞 상태를 둔다. 첫 빌드부터 읽지 못했으면 읽게 된 때에 한 번 빌드한다.
			tried = adopted ? stateOf(adopted) : read() ?? tried ?? stateOf([]);
			seen = undefined;
		},
		/**
		 * 알림이 온 저장을 마지막으로 시작한 빌드가 이미 읽었는지. 알림이 늦으면 위에서 먼저 찾아 빌드한 뒤에 오기도 하고, 한 저장의
		 * 알림이 둘로 나뉘어 오기도 한다. 그때 다시 빌드하면 같은 세대를 두 번 알린다. 그 빌드가 읽은 파일의 알림이고 원본이 그대로일
		 * 때만 그렇다고 답한다. 폴더의 알림은 모르는 것으로 둔다. 빌드가 도는 사이 폴더를 옮겼다 되돌리면 안의 파일은 서명이
		 * 그대로이고, 빈 폴더는 서명에 나타나지 않는다
		 */
		alreadyRead(base: Base, path: string): boolean {
			const name = path.replaceAll('\\', '/');
			if (!tried?.pins.some(([from, file]) => from === base && file === name)) return false;
			return read()?.key === tried.key;
		},
		/** 감시와 함께 걸고 함께 뗀다. */
		watch(): TreeWatch {
			seen = undefined;
			const timer = setInterval(check, CHECK_MS);
			timer.unref();
			return { close: () => clearInterval(timer) };
		}
	};
}
