/** 한 번 연 목록의 같은 판에서 기존 글과 새 대상, 답을 확인한다. Git과 HTTP는 저장 서비스가 맡는다. */
import type { RequestTargetPorts } from './ports.ts';
import type { RequestPlaceJson } from './place.wire.ts';
import { continued, formatRequest, parseRequestPath, readRequest, validateRequest, type RequestCatalogJson, type RequestIssueJson, type RequestJson, type RequestTargetJson } from './request.wire.ts';

type File = { path: string; decoded: { ok: true; value: unknown } | { ok: false; issues: RequestIssueJson[] } };
/** more는 완료한 요청을 다시 열 때 더 필요한 점이다. */
type Change = { target: unknown; text: string } | { status: 'open' | 'doing' | 'done'; reply?: string; more?: string };

/** 목록에 실을 대상의 이름. 검사와 저장에는 쓰지 않는다. */
type FindPlace = (deck: string | null, target: RequestTargetJson) => RequestPlaceJson | null;

/** 파일 형식이 맞으면 대상이 없어진 뒤에도 작성한 요청을 그대로 볼 수 있다. */
export async function openRequests(
	workspace: string | null, files: readonly File[], ports: RequestTargetPorts, findPlace: FindPlace = () => null
) {
	const catalog = await ports.readRequestCatalog(workspace);
	const rows = files.map(({ path: file, decoded: raw }) => {
		const location = parseRequestPath(file);
		const checked = raw.ok ? validateRequest(workspace, file, raw.value, catalog) : raw;
		const parsed = checked.ok || !raw.ok ? checked : readRequest(file, raw.value);
		return {
			file, deck: location?.deck ?? null, id: location?.id ?? null,
			request: parsed.ok ? parsed.value : null, issues: checked.ok ? [] : checked.issues,
			place: parsed.ok && location ? findPlace(location.deck, parsed.value.target) : null
		};
	});

	function change(file: string, patch: Change) {
		const row = rows.find((entry) => entry.file === file);
		if (row && !row.request) return { ok: false as const, issues: row.issues };
		const old = row?.request;
		const location = parseRequestPath(file);
		let checked: ReturnType<typeof readRequest>;
		if ('target' in patch) {
			if (row || !location) throw new Error('새 요청의 경로를 확인하세요.');
			const { target, text } = patch;
			checked = validateRequest(workspace, file, { id: location.id, at: new Date().toISOString(), target, text, status: 'open' }, catalog);
		} else {
			if (!old) throw new Error('기존 요청 파일을 확인하세요.');
			// 요청대로 구간을 지우거나 멈춤점을 옮기면 대상이 사라진다. 그 뒤에도 답하고 상태를 바꿀 수 있어야 한다.
			const { id, at, target } = old;
			const { more, ...next } = patch;
			let { text } = old;
			if (more !== undefined) {
				const issue = { file, path: '', rule: 'request-reopen' };
				if (old.status !== 'done' || next.status !== 'open') {
					return { ok: false as const, issues: [{ ...issue, message: '완료한 요청만 더 필요한 점을 적어 다시 연다' }] };
				}
				if (!more.trim()) return { ok: false as const, issues: [{ ...issue, message: '더 필요한 점을 적는다' }] };
				text = continued(text, old.reply, more);
			}
			checked = readRequest(file, { id, at, target, text, ...next });
		}
		if (!checked.ok) return checked;
		const request: RequestJson = checked.value;
		const unchanged = old && old.status === request.status && old.reply === request.reply && old.text === request.text;
		return {
			ok: true as const, request,
			bytes: unchanged ? null : new TextEncoder().encode(formatRequest(request))
		};
	}
	return { rows, change };
}

/** 조각과 묶음, 장면 목록을 읽지 못했으면 그렇다고 적는다. 대상이 사라진 것으로 오인하지 않고, 덱의 구간을 가리킨 요청은 그대로 다룬다. */
export function requestCatalog(
	workspace: string | null,
	refs: { ok: false } | { ok: true; value: { targets: RequestCatalogJson['items']; sets: readonly { id: string }[] } },
	themes: readonly { meta: { id: string } }[],
	decks: readonly ({ ok: false } | { ok: true; deck: RequestCatalogJson['decks'][number] })[],
	scenes: { ok: false } | { ok: true; list: { scenes: readonly { id: string }[] } }
): RequestCatalogJson {
	return {
		workspace, decks: decks.flatMap((opened) => opened.ok ? [opened.deck] : []),
		scenes: scenes.ok ? scenes.list.scenes.map(({ id }) => id) : [], items: refs.ok ? refs.value.targets : [],
		sets: refs.ok ? refs.value.sets.map(({ id }) => id) : [], themes: themes.map(({ meta }) => meta.id),
		unread: [...(scenes.ok ? [] : ['장면'] as const), ...(refs.ok ? [] : ['참고'] as const)]
	};
}
