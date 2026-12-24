import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

// 허브와 같은 저장소를 여는 다른 프로세스. 편집기나 셸 프롬프트가 부르는 git status와, 잠깐 잡히는 잠금을 흉내 낸다.

/** 기기의 설정과 바깥의 GIT_ 환경 없이 조회한다. 갱신한 파일 시각은 평소처럼 인덱스에 쓴다. */
export async function outsideStatus(root: string): Promise<void> {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
	const child = spawn('git', ['-C', root, 'status', '--porcelain'], { env, stdio: 'ignore' });
	await once(child, 'close');
}

/** 다른 프로세스가 Git과 같은 배타 생성으로 잠금을 잡은 뒤에 돌아온다. ms가 지나면 그 프로세스가 스스로 푼다. */
export async function holdLock(lock: string, ms: number): Promise<{ released: Promise<unknown> }> {
	const child = spawn('sh', ['-c', 'set -C; : > "$1" || exit 1; sleep "$2"; rm "$1"', 'hold', lock, String(ms / 1000)], { stdio: 'ignore' });
	const released = once(child, 'close').then(([code]: unknown[]) => code);
	while (!existsSync(lock) && child.exitCode === null) await delay(1);
	return { released };
}

/** 멈추라고 할 때까지 git status를 쉬지 않고 부른다. 멈추면 몇 번 불렀는지 돌려준다. */
export function keepAsking(root: string): () => Promise<number> {
	let stopped = false;
	const run = (async () => {
		let rounds = 0;
		for (; !stopped; rounds++) await outsideStatus(root);
		return rounds;
	})();
	return () => {
		stopped = true;
		return run;
	};
}
