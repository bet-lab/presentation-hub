/** 라이브 동기화와 기기 정리 이력의 같은 출처 HTTP 경계. 큐를 기다리는 읽기는 없다. */
import * as v from 'valibot';
import type { ScheduledReport, SyncSchedule } from './sync-schedule.server.ts';
import { refused, responseHeaders } from './write-request.server.ts';

/** 스케줄러가 확인한 결과에서 두 커밋을 빼고 화면에 필요한 필드만 전한다. */
function visibleReport(report: ScheduledReport | null) {
	if (!report) return null;
	const { state, stage, problem, retry, experiment } = report;
	return { state, stage, problem, retry, experiment, finalTheme: report.finalTheme, checks: report.checks };
}

/** 정리 담당이 고른 상대 식별자만 받는다. 경로 탈출, 빈 조각, 기기 주소나 원문 메시지는 버린다. */
const entry = v.object({
	category: v.picklist(['trash-ref', 'generation', 'cache', 'media']),
	name: v.pipe(
		v.string(), v.maxLength(1024), v.regex(/^[\p{L}\p{N}_.@ -]+(?:\/[\p{L}\p{N}_.@ -]+)*$/u),
		v.check((name) => name.split('/').every((part) => part.trim() && part !== '.' && part !== '..'))
	),
	deletedAt: v.pipe(v.string(), v.isoTimestamp(), v.endsWith('Z'), v.check((at) => Number.isFinite(Date.parse(at))))
});

/** 8E는 실제 삭제가 끝난 항목만 UTC 시각과 함께 제공한다. */
export type CleanupEntry = v.InferOutput<typeof entry>;

/** 두 조회 포트는 기존 쓰기 큐에 새 요청을 넣지 않는다. 권한은 run에서 다시 확인한다. */
export type SyncStatusPorts = {
	localOrigin?: string;
	/** 동기화를 시작하려는 요청이면 참을 받아 라이브를 새로 대조한다. 상태만 읽을 때는 방금 확인한 값을 쓸 수 있다. */
	writeBlocked: (starting: boolean) => boolean | Promise<boolean>;
	pending?: () => Promise<boolean | undefined>;
	cleanup?: () => readonly CleanupEntry[] | Promise<readonly CleanupEntry[]>;
};

/** 브라우저의 같은 출처 GET에는 Origin이 없을 수 있다. 로컬 HTTP 예외는 설정한 수신 주소에만 적용한다. */
function sameOrigin(request: Request, localOrigin?: string) {
	const url = new URL(request.url);
	const host = request.headers.get('host');
	const site = request.headers.get('sec-fetch-site');
	if (host !== null && host.toLowerCase() !== url.host) return false;
	if (site !== null && site !== 'same-origin') return false;
	const expected = localOrigin && new URL(localOrigin).host === url.host ? localOrigin : url.origin;
	const origin = request.headers.get('origin');
	return origin === expected || (origin === null && request.method === 'GET');
}

/** 잘못된 항목만 뺀다. 이력을 읽을 수 없을 때는 빈 목록으로 오인하지 않게 비활성으로 둔다. */
async function history(read: SyncStatusPorts['cleanup']) {
	if (!read) return null;
	try {
		const entries = (await read()).flatMap((item) => {
			const parsed = v.safeParse(entry, item);
			return parsed.success ? [parsed.output] : [];
		});
		return { entries: entries.sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt)) };
	} catch {
		return null;
	}
}

/** 동일 서비스의 GET과 POST가 공유한다. 응답을 잃은 클라이언트의 GET은 새 회차를 만들지 않는다. */
export function createSyncStatus(schedule: SyncSchedule, ports: SyncStatusPorts) {
	let submitting: Promise<boolean> | undefined;

	/** 진단이 불확실하면 화면의 수동 실행을 잠근다. */
	async function blocked(starting: boolean) {
		try {
			return await ports.writeBlocked(starting) !== false;
		} catch {
			return true;
		}
	}

	/** 권한 조회가 겹쳐도 한 번만 접수한다. 그사이 끝난 자동 회차도 다시 실행하지 않는다. */
	async function submit() {
		const before = schedule.read();
		if (!before) return true;
		if (!before.running) {
			if (before.report?.retry === 'recover' || await blocked(true)) return false;
			if (schedule.read()?.report !== before.report) return true;
		}
		return await schedule.manual() !== null;
	}

	return async (request: Request): Promise<Response> => {
		const post = request.method === 'POST';
		if (!post && request.method !== 'GET') return refused(405, '허용하지 않는 요청입니다.');
		if (!sameOrigin(request, ports.localOrigin)) return refused(403, '같은 출처에서만 동기화할 수 있습니다.');
		if (request.body || request.headers.has('content-encoding') || request.headers.has('transfer-encoding') ||
			(request.headers.get('content-length') ?? '0') !== '0') return refused(400, '본문 없이 요청해 주세요.');

		let accepted = true;
		if (post) {
			submitting ??= submit().finally(() => { submitting = undefined; });
			accepted = await submitting;
		}
		const [writeBlocked, cleanup] = await Promise.all([blocked(post), history(ports.cleanup)]);
		const pending = await ports.pending?.().catch(() => null);
		// HEAD를 잃었으면 최근의 쓰기 허가도 다시 본다. 설치 점검과 정리 기록은 계속 쓸 수 있다.
		const restricted = writeBlocked || (pending === null && await blocked(true));
		const state = schedule.read();
		// 새 칸을 모르는 탭도 보내지 않은 저장에 앞 회차의 성공을 표시하지 않게 한다.
		const report = state && visibleReport(pending === null || (pending && state.report?.state === 'synced') ? null : state.report);
		const sync = state && { report, pending, running: state.running, lastSyncedAt: state.lastSyncedAt };
		const paused = !accepted || restricted || report?.retry === 'land' || report?.retry === 'recover';
		const status = post && sync && paused ? 409 : 200;
		return Response.json({ sync, writeBlocked: restricted, cleanup }, { status, headers: responseHeaders() });
	};
}
