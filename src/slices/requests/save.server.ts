/** 한 번 연 목록의 같은 판에서 기존 글과 새 대상, 답을 확인한다. Git과 HTTP는 저장 서비스가 맡는다. */
import { isDeepStrictEqual } from 'node:util';
import { pointedValue } from './object-source.values.ts';
import { markName } from './object.values.ts';
import type { RequestTargetPorts } from './ports.ts';
import type { RequestPlaceJson } from './place.wire.ts';
import { continued, formatRequest, keepsText, latestAsk, parseRequestPath, readRequest, validateRequest, type MarkJson, type RequestCatalogJson, type RequestIssueJson, type RequestJson, type RequestTargetJson } from './request.wire.ts';

type File = { path: string; decoded: { ok: true; value: unknown } | { ok: false; issues: RequestIssueJson[] } };
/** 대상과 함께 온 글은 새 요청이고, 글만 오면 열린 요청의 글을 고친다. more는 완료한 요청을 다시 열 때 더 필요한 점이다. */
type Change = { target: unknown; text: string } | { text: string } | { status: 'open' | 'doing' | 'done'; reply?: string; more?: string };

/** 글에서 지운 번호의 자리를 함께 뺀다. 라이브 참고와 예시 그림에 붙인 번호도 같다. 새로 적은 번호는 가리킨 자리가 없으므로 글로만 남는다. */
function keptMarks(target: RequestTargetJson, keep: (n: number) => boolean): RequestTargetJson {
	const retained = <T extends { marks: MarkJson[] }>(picture: T | undefined): T | undefined => {
		const marks = picture?.marks.filter(({ n }) => keep(n)) ?? [];
		return picture && marks.length > 0 ? { ...picture, marks } : undefined;
	};
	if ('segment' in target) {
		const { marks, reference, ...rest } = target;
		const kept = marks && retained({ marks });
		const live = retained(reference);
		return { ...rest, ...kept, ...(live && { reference: live }) };
	}
	if (!('focus' in target)) return target;
	const { focus, ...rest } = target;
	const kept = retained(focus);
	return { ...rest, ...(kept && { focus: kept }) };
}

/** 글을 고칠 때 없앤 번호만 허용한다. 뒤에 같은 번호를 글자로 다시 적어도 가리킨 자리가 되살아나지는 않는다. */
function sameTarget(before: RequestTargetJson, after: RequestTargetJson) {
	if (isDeepStrictEqual(before, after)) return true;
	const marks = 'segment' in after ? [...(after.marks ?? []), ...(after.reference?.marks ?? [])]
		: 'focus' in after ? after.focus?.marks ?? [] : [];
	const kept = new Set(marks.map(({ n }) => n));
	return isDeepStrictEqual(keptMarks(before, (n) => kept.has(n)), after);
}

/** 요청함과 반영 검사는 등록 때와 같은 파일 번호·시각·대상인지 같은 기준으로 확인한다. */
export function sameRequest(file: string, before: unknown, after: unknown) {
	const old = readRequest(file, before);
	const now = readRequest(file, after);
	return old.ok && now.ok && old.value.at === now.value.at && sameTarget(old.value.target, now.value.target);
}

/** 글 수정으로 열린 요청의 본문과 표시만 바뀔 수 있다. 이후의 답과 재열기는 편집으로 세지 않는다. */
export function matchesEdit(file: string, before: unknown, after: unknown, current: { at: string; text: string; target: unknown }) {
	const old = readRequest(file, before);
	const edited = readRequest(file, after);
	return old.ok && edited.ok && old.value.status === 'open' && edited.value.status === 'open' &&
		old.value.at === edited.value.at && edited.value.at === current.at && old.value.text !== edited.value.text &&
		sameTarget(old.value.target, edited.value.target) && isDeepStrictEqual(edited.value.target, current.target) &&
		keepsText(current.text, edited.value.text);
}

/** 목록에 실을 대상의 이름. 검사와 저장에는 쓰지 않는다. */
type FindPlace = (deck: string | null, target: RequestTargetJson) => RequestPlaceJson | null;

/** 그때의 요청과 경로·시각·대상이 같을 때만 장면과 각 물체의 원본을 대조한다. 다른 칸은 바뀌어도 된다. */
async function checkOrigins(
	rows: readonly { file: string; deck: string | null; request: RequestJson | null; issues: RequestIssueJson[]; place: RequestPlaceJson | null }[],
	catalog: RequestCatalogJson, read: NonNullable<RequestTargetPorts['readOrigins']>
) {
	const selected = rows.flatMap(({ file, request, issues }) => {
		const target = request?.target;
		return request && !issues.length && target && 'segment' in target && (target.object || target.marks || target.region)
			? [{ file, segment: target.segment }] : [];
	});
	if (!selected.length) return;
	const origins = new Map((await read(selected)).map((origin) => [origin.file, origin]));
	for (const { file, deck, request, issues, place } of rows) {
		const source = origins.get(file);
		if (!source || source.deck.id !== deck || !request || !('segment' in request.target) || issues.length) continue;
		const { target } = request;
		const old = readRequest(file, source.request);
		if (!old.ok || old.value.at !== request.at || !sameTarget(old.value.target, target)) continue;
		const before = source.deck.segments.find(({ id }) => id === target.segment);
		const current = catalog.decks.find(({ id }) => id === deck);
		const now = current?.segments.find(({ id }) => id === target.segment);
		if (!before || !now || !current) continue;
		if (place && source.samePicture !== undefined) place.samePicture = source.samePicture;
		const changed = (path: string, name: string) => issues.push({
			file, rule: 'request-target', path: '/target' + path,
			message: name + '이 요청을 남긴 뒤 바뀌었습니다. 위치만 보고 수정하지 마세요. 현재 그림에서 대상을 다시 확인해 주세요.'
		});
		if ((before.scene && now.scene && before.scene !== now.scene) ||
			(before.sceneVersion !== undefined && now.sceneVersion !== undefined && before.sceneVersion !== now.sceneVersion)) {
			changed('/segment', '가리킨 장면');
			continue;
		}
		if ((target.marks || target.region) && (source.deck.canvas.w !== current.canvas.w || source.deck.canvas.h !== current.canvas.h)) {
			changed(target.marks ? '/marks' : '/region', '영역을 표시한 화면');
			continue;
		}
		if (source.changedCode) changed('/segment', '그림을 만든 파일');
		if (!before.props || !now.props) continue;
		const objects = target.marks?.map(({ object, n }, index) => ({ object, n, at: '/marks/' + index })) ??
			[{ object: target.object, n: null, at: '' }];
		for (const { object, n, at } of objects) {
			if (!object?.from) continue;
			const previous = pointedValue(before.props, object.from);
			if (previous !== undefined && !isDeepStrictEqual(previous, pointedValue(now.props, object.from))) {
				changed(at + '/object/from', (n ? markName(n) + ' ' : '') + '원본');
			}
		}
	}
}

/** 대상이 없어진 뒤에도 글은 읽는다. 이력에 비추어 달라진 곳은 읽기 전용 진단이라 저장을 막지 않는다. */
export async function openRequests(
	workspace: string | null, files: readonly File[], ports: RequestTargetPorts, findPlace: FindPlace = () => null
) {
	const catalog = await ports.readRequestCatalog(workspace);
	const rows = files.map(({ path: file, decoded: raw }) => {
		const location = parseRequestPath(file);
		const checked = raw.ok ? validateRequest(workspace, file, raw.value, catalog) : raw;
		const parsed = checked.ok || !raw.ok ? checked : readRequest(file, raw.value);
		const place = parsed.ok && location ? findPlace(location.deck, parsed.value.target) : null;
		// 같은 멈춤점에서 원본이나 캔버스가 어긋난 경우는 과거 이력이 없어도 표시할 수 없다고 판정한다.
		if (!checked.ok && place?.stop !== undefined) place.samePicture = false;
		return {
			file, deck: location?.deck ?? null, id: location?.id ?? null,
			request: parsed.ok ? parsed.value : null, issues: checked.ok ? [] : checked.issues, place
		};
	});
	if (ports.readOrigins) await checkOrigins(rows, catalog, ports.readOrigins);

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
		} else if ('text' in patch) {
			if (!old) throw new Error('기존 요청 파일을 확인하세요.');
			const issue = { file, path: '/text', rule: 'request-edit' };
			// 에이전트가 읽은 글이 뒤에서 바뀌면 무엇을 보고 고쳤는지 알 수 없다. 다시 연 요청의 글에는 이전 답이 이어져 있다.
			if (old.status !== 'open') return { ok: false as const, issues: [{ ...issue, message: '에이전트가 받은 요청의 글은 고칠 수 없다' }] };
			if (latestAsk(old.text) !== null) return { ok: false as const, issues: [{ ...issue, message: '답을 받고 다시 연 요청의 글은 고칠 수 없다' }] };
			// 발표자 메모처럼 처음부터 글에 번호가 없던 자리도 있다. 글에 있다가 지운 번호만 뺀다
			const erased = (n: number) => old.text.includes(markName(n)) && !patch.text.includes(markName(n));
			checked = readRequest(file, { ...old, text: patch.text, target: keptMarks(old.target, (n) => !erased(n)) });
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
			ok: true as const, request, previousStatus: old?.status,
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
