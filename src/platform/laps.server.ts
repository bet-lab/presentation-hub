/** 오래 걸린 일이 어느 단계에서 시간을 썼는지 모은다. 재는 쪽과 단계를 적는 쪽은 서로 모른다. 이름에는 경로와 내용을 넣지 않는다. */
import { AsyncLocalStorage } from 'node:async_hooks';

const running = new AsyncLocalStorage<Map<string, number | null>>();

/** 이 단계에 든 시간을 더한다. 재는 쪽이 없으면 일만 한다. */
export async function lap<T>(name: string, job: () => Promise<T>): Promise<T> {
	const from = performance.now();
	try {
		return await job();
	} finally {
		addLap(name, performance.now() - from);
	}
}

/** 스스로 잰 시간을 단계에 더한다. */
export function addLap(name: string, ms: number): void {
	const laps = running.getStore();
	laps?.set(name, (laps.get(name) ?? 0) + ms);
}

/** 시간이 아니라 있었던 일을 적는다. 빌드를 다시 한 까닭이 그렇다. */
export function lapNote(name: string): void {
	running.getStore()?.set(name, null);
}

/** 일을 마치면 걸린 시간과 단계를 넘긴다. 던진 일도 넘긴다. 안에서 다시 부르면 안쪽 단계는 안쪽만 받는다. */
export async function withLaps<T>(job: () => Promise<T>, report: (total: number, steps: string) => void): Promise<T> {
	const laps = new Map<string, number | null>();
	const from = performance.now();
	try {
		return await running.run(laps, job);
	} finally {
		report(performance.now() - from, [...laps].map(([name, ms]) => ms === null ? name : `${name} ${Math.round(ms)}`).join(', '));
	}
}
