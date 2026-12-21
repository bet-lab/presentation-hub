/** 발표 문서 안에서만 읽는 계측. 시계·가시성은 무대와 공유하고, 별도 프레임이나 타이머를 걸지 않는다. */
import type { StageEffects } from './effects.client.ts';
import type { Phase } from './scene-input.values.ts';

/** active는 구간 안의 이동, held는 기준 화면, settling은 도착 준비, dwelling은 도착 뒤 흐르는 장면이다. */
export type TimingPhase = Phase['name'] | 'held' | 'settling' | 'dwelling';
const SAMPLE_LIMIT = 512;
const ROW_LIMIT = 128;

/** 표본 수와 통계는 최근 SAMPLE_LIMIT개 기준이다. total은 해당 줄이 생긴 뒤 받은 수다. */
function samples() {
	const buffer: number[] = [];
	let total = 0;

	/** 오래된 값부터 덮어쓴다. 그리는 동안에는 정렬하지 않는다. */
	const add = (ms: number): void => {
		if (!Number.isFinite(ms) || ms < 0) return;
		buffer[total % SAMPLE_LIMIT] = ms;
		total++;
	};

	/** 짝수 중앙값은 가운데 둘의 평균, P95는 올림 순위다. 빈 표본과 실제 0ms를 구별한다. */
	const read = () => {
		const values = [...buffer].sort((a, b) => a - b);
		const count = values.length;
		const middle = Math.floor(count / 2);
		const low = values[Math.floor((count - 1) / 2)];
		const high = values[middle];
		return {
			count, total,
			median: low === undefined || high === undefined ? null : (low + high) / 2,
			p95: values[Math.ceil(count * 0.95) - 1] ?? null,
			max: values.at(-1) ?? null
		};
	};
	return { add, read };
}

/** 한 장면의 한 상태. 구간마다 그린 비용과 화면 전체의 간격은 서로 더하지 않는다. */
type Row = {
	scene: string;
	phase: TimingPhase;
	intervalMs: ReturnType<typeof samples>;
	drawMs: ReturnType<typeof samples>;
	readyMs: ReturnType<typeof samples>;
	loadMs: ReturnType<typeof samples>;
};

/** 한 작업의 직전 경계부터 잰다. 동기 호출이 끝난 뒤부터 약속이 풀릴 때까지가 readyMs다. */
export type RecordTime = (metric: 'loadMs' | 'drawMs' | 'readyMs') => void;

/** 장면 입력과 문서 주소는 보관하지 않는다. 표본과 장면·상태 조합 모두 상한을 둔다. */
export function createFrameTiming(effects: Pick<StageEffects, 'now' | 'hidden'>) {
	const rows = new Map<string, Row>();
	let generation = 0;
	let last: { scene: string; phase: TimingPhase; at: number } | undefined;

	/** 최근에 쓴 줄을 끝으로 옮기고 한도를 넘으면 가장 오래 쓰지 않은 줄을 버린다. */
	const row = (scene: string, phase: TimingPhase): Row => {
		const key = scene + '/' + phase;
		const entry = rows.get(key) ?? { scene, phase, intervalMs: samples(), drawMs: samples(), readyMs: samples(), loadMs: samples() };
		rows.delete(key);
		rows.set(key, entry);
		if (rows.size > ROW_LIMIT) {
			const oldest = rows.keys().next().value;
			if (oldest !== undefined) rows.delete(oldest);
		}
		return entry;
	};

	return {
		/** 문서를 숨기거나 덱을 내리면 진행 중이던 비동기 표본도 버린다. */
		interrupt() {
			generation++;
			last = undefined;
		},
		/** 건너뛰기, 새 이동, 준비 대기를 가로질러 재지 않는다. */
		pause() {
			last = undefined;
		},
		/** 실제 틱 사이의 간격을 바로 앞 프레임의 주 장면 하나에만 준다. 도착 틱에서 이동을 마감한다. */
		tick(at: number, scene: string, phase: TimingPhase) {
			if (effects.hidden()) {
				last = undefined;
				return;
			}
			if (last && last.scene === scene && (last.phase === phase || phase === 'settling')) {
				row(scene, last.phase).intervalMs.add(at - last.at);
			}
			last = phase === 'settling' ? undefined : { scene, phase, at };
		},
		/** 호출을 시작한 때의 장면과 상태로 기록한다. 숨겨진 동안 시작하거나 끝난 일은 세지 않는다. */
		start(scene: string, phase: TimingPhase): RecordTime | undefined {
			if (effects.hidden()) return;
			const started = generation;
			let from = effects.now();
			return (metric) => {
				if (started !== generation || effects.hidden()) return;
				const now = effects.now();
				row(scene, phase)[metric].add(now - from);
				from = now;
			};
		},
		/** 읽을 때만 정렬하고 내부 표본에 닿지 않는 새 객체를 돌려준다. */
		snapshot: () => ({
			sampleLimit: SAMPLE_LIMIT, rowLimit: ROW_LIMIT,
			rows: Array.from(rows.values(), ({ scene, phase, intervalMs, drawMs, readyMs, loadMs }) => ({
				scene, phase, intervalMs: intervalMs.read(), drawMs: drawMs.read(), readyMs: readyMs.read(), loadMs: loadMs.read()
			}))
		})
	};
}

/** 무대가 이 문서에서 연 계측 하나다. */
export type FrameTiming = ReturnType<typeof createFrameTiming>;
/** 브라우저 시험에 공개하는 면은 집계 읽기뿐이다. */
export type ReadFrameTiming = FrameTiming['snapshot'];
