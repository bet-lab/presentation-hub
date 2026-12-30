/**
 * 라이브 덱의 한 순간을 이름을 붙여 보관한다. 보관·이름 바꾸기·지우기·되돌리기는 저마다 finals/<id> 폴더 하나만 바꾸는 커밋이다.
 * 이 저장에는 후보 검사를 돌리지 않는다. 장면 빌드와 형·그림·매체 검사는 이 폴더를 읽지 않고, 나머지 내용은 이미 검사를 지난 HEAD와 같다.
 */
import { randomBytes } from 'node:crypto';
import { GIT_BUFFER_LIMIT } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { placeOf } from './deck-history.server.ts';
import { decksOfFinals } from './final-decks.server.ts';
import { available } from './deleted-decks.server.ts';
import { finalFolder, finalRow, findFinal, listFinals, openStored, type StoredFiles } from './final-store.server.ts';
import {
	coverFile, FINAL_FILES, finalName, formatFinalRecord, isFinalId, keepInput, NAME_RULE, type FinalRecordJson
} from './final.wire.ts';
import { beforeRemoval, filesBefore, removeFolders } from './folder-removal.server.ts';
import type { BakedDeck, DeckSavePorts, FinalPorts } from './ports.ts';
import { deckTheme, restoreThemeFirst } from './theme-check.server.ts';
import { saveProblem, type ResourceAccess } from './resource-access.server.ts';
import {
	checkOrigin, conditionalJson, decode, fileTag, jsonHeaders, limitedBody, refused, responseHeaders, writeTag
} from './write-request.server.ts';
import { singleStringField, uniqueLibraryFields } from './write-request.wire.ts';
import type { FileChange } from './write.wire.ts';

const BODY_LIMIT = 4096;
/**
 * 커밋에 넣을 수 있는 한 파일의 크기다. 저장 전후의 대조가 한 번에 읽는 한도라, 이보다 큰 파일이 들어가면 이 저장소의 저장이 모두 멈춘다.
 * 실험을 버릴 때는 객체마다 붙는 머리줄까지 같은 한도 안에서 읽으므로 그 몫을 뺀다.
 */
const HTML_LIMIT = GIT_BUFFER_LIMIT - 1024;
/** 첫 자리의 그림을 기다리는 때다. 넘기면 그림 없이 보관한다. */
const COVER_MS = 20_000;

const missing = () => refused(404, '최종본을 찾지 못했습니다.');
const changed = () => refused(412, '그 사이 최종본이 바뀌었습니다. 목록을 다시 확인해 주세요.');
const badName = () => refused(400, NAME_RULE);
const REJECTED = '내용 저장소의 파일과 겹쳐 최종본을 저장하지 않았습니다.';
const utf8 = (text: string) => new TextEncoder().encode(text);
const answer = (status: number, body: object, tag?: string) => Response.json(body, { status, headers: responseHeaders(tag) });
const checking = () => answer(202, { state: 'checking' });

type Usable = Extract<BakedDeck, { html: Uint8Array }>;
type Cover = { file: string; bytes: Uint8Array };

/**
 * 구운 파일을 보관해도 되는지 정한다. 대조에 걸린 판은 사람이 까닭을 본 바로 그 파일(anyway)일 때만 받는다. 그사이 다시 구워졌으면
 * 새 파일의 까닭으로 다시 묻는다.
 */
function usable(baked: BakedDeck, anyway: string | undefined): Usable | Response {
	const refuse = (code: string, message: string, more?: { sha256: string; stops?: number[] }) =>
		answer(409, { state: 'refused', code, message, ...more });
	if (baked.state === 'checking') return checking();
	if (baked.state === 'empty') return refuse('empty', '슬라이드가 없는 덱은 보관할 수 없습니다.');
	if (baked.state === 'failed') return refuse('failed', baked.message);
	if (baked.state === 'too-large') {
		const [size, limit] = [baked.size, HTML_LIMIT].map((bytes) => Math.ceil(bytes / 1024 / 1024) + 'MB');
		return refuse('too-large', '구운 파일이 ' + size + ' 입니다. ' + limit + ' 까지만 보관할 수 있으니 큰 그림과 영상을 줄여 주세요.');
	}
	const { sha256 } = baked;
	if (baked.state === 'ready' || anyway === sha256) return baked;
	if (baked.state === 'placeholder') return refuse('placeholder', '비워 둔 칸이 남아 있습니다. 내용을 채우거나 이대로 보관할 수 있습니다.', { sha256 });
	const found = (['different', 'unchecked'] as const).flatMap((reason) => {
		const labels = baked.places?.filter((place) => place.reason === reason).map(({ label }) => label);
		const name = reason === 'different' ? '다르게 그려진 곳' : '확인하지 못한 곳';
		return labels?.length ? [name + ' ' + labels.join(', ')] : [];
	});
	const stops = [...new Set([...baked.different, ...baked.unchecked])].sort((a, b) => a - b);
	return refuse(
		'differs', '구운 파일이 허브의 화면과 같은지 확인하지 못했습니다' + (found.length ? ': ' + found.join(' · ') : '') + '. ' +
			(baked.placeholder ? '비워 둔 칸도 남아 있습니다. ' : '') + '이대로 보관할 수도 있습니다.',
		{ sha256, stops: stops.length ? stops : undefined }
	);
}

/** 날짜는 이 기기의 것이다. finals 자리에 폴더가 아닌 것이 있거나 이미 쓴 id면 null이다. */
function freshId(root: string, now: Date): string | null {
	const id = now.toLocaleDateString('sv-SE') + '-' + randomBytes(4).toString('hex');
	return available(root, id, 'finals') ? id : null;
}

const sceneNames = (files: StoredFiles) =>
	[...files.sizes.keys()].flatMap((path) => /^scenes\/([^/]+)\/scene\.ts$/.exec(path)?.[1] ?? []);

export function createFinalService(access: ResourceAccess, ports?: FinalPorts, decks?: DeckSavePorts) {
	const recordPath = (id: string) => finalFolder(id) + '/' + FINAL_FILES.record;

	async function list(request: Request): Promise<Response> {
		if (!ports) return missing();
		const show = async (root: string, writable: boolean, commit?: string) => {
			const place = commit === undefined ? await placeOf(root) : { root, head: commit };
			const files = await openStored(root, ['finals', 'decks'], place?.head);
			const { finals, unreadable } = await listFinals(files);
			const owners = place && await decksOfFinals(place, files, finals);
			const rows = finals.map(({ row }) => {
				const id = owners?.get(row.id);
				return id === undefined ? row : { ...row, deck: { ...row.deck, ...(id !== null && { id }), exists: id !== null } };
			});
			return answer(200, { writable, finals: rows, unreadable });
		};
		return access.read(request, undefined, {
			kind: 'finals', resource: 'finals', revision: ports.eventRevision,
			readOnly: (root) => show(root, false),
			committed: ({ writer, head }, { writable }) => show(writer.root, writable, head)
		});
	}

	/** 그림이 없어도 보관은 한다. 받은 종류로 파일 이름을 정한다. */
	async function cover(ports: FinalPorts, id: string): Promise<Cover | null> {
		const picture = await ports.cover(id, COVER_MS).catch(() => null);
		const file = coverFile(picture?.type ?? null);
		return picture && file ? { file, bytes: picture.bytes } : null;
	}

	async function keep(request: Request): Promise<Response> {
		if (!ports || !decks) return missing();
		const problem = jsonHeaders(request, access.localOrigin);
		if (problem) return problem;
		const body = await limitedBody(request, BODY_LIMIT);
		if (body instanceof Response) return body;
		const text = decode(body);
		const input = text !== null && uniqueLibraryFields(text) ? keepInput(JSON.parse(text)) : null;
		if (!input) return refused(400, '보관할 덱과 태그, 이름을 확인해 주세요.');
		const name = finalName(input.name);
		if (name === null) return badName();
		const { deck: id, etag, anyway } = input;
		if (decks.idIssue(id)) return refused(404, '덱을 찾지 못했습니다.');
		const baked = () => ports.baked(id, { deck: etag.slice(1, -1), limit: HTML_LIMIT });

		// 촬영은 쓰기 차례와 같은 세대를 기다리므로 차례를 얻기 전에 마친다. 굽지 못한 덱은 찍지 않는다.
		const early = await baked().catch(() => null);
		const file = early && usable(early, anyway);
		const prepared = file && !(file instanceof Response) ? { sha256: file.sha256, cover: await cover(ports, id) } : null;

		return access.write(undefined, ['finals'], async ({ writer, tx, head }) => {
			const deck = await tx.read('decks/' + id + '/deck.json', head);
			if (!deck.bytes) return refused(404, '덱을 찾지 못했습니다.');
			if (fileTag(deck.bytes) !== etag) return refused(412, '그 사이 덱이 바뀌었습니다. 지금 내용을 확인하고 다시 보관해 주세요.');
			const file = usable(await baked(), anyway);
			if (file instanceof Response) return file;
			const { html, sha256, slides, stops } = file;
			const files = await openStored(writer.root, ['finals', 'decks', 'scenes'], head);
			const same = (await listFinals(files)).finals.find(({ record }) =>
				record.deck.id === id && record.html.sha256 === sha256 && record.name === name);
			// 답을 잃고 다시 보냈거나 두 화면이 함께 보낸 요청이다.
			if (same) return answer(200, { state: 'kept', final: same.row }, same.row.etag);
			// 앞에서 본 것과 다른 파일이면 그림도 다른 판의 것이다. 다음 요청이 처음부터 준비한다. 떠난 화면의 요청도 저장하지 않는다.
			if (prepared?.sha256 !== sha256 || request.signal.aborted) return checking();
			const pinned = await ports.pin({ id, text: decode(deck.bytes) ?? '', head, scenes: sceneNames(files) });
			if (!pinned.ok) return answer(409, { state: 'refused', code: 'failed', message: pinned.message });

			const now = new Date();
			const finalId = freshId(writer.root, now);
			if (finalId === null) return refused(409, '최종본을 둘 자리를 만들 수 없습니다. 내용 폴더의 finals 를 확인해 주세요.');
			const record: FinalRecordJson = {
				v: 1, id: finalId, name, made: now.toISOString(), deck: { id, title: pinned.title }, commit: head,
				html: { sha256, size: html.length }, slides, stops
			};
			const folder = finalFolder(finalId) + '/';
			const bytes = utf8(formatFinalRecord(record));
			const changes: FileChange[] = [
				{ path: folder + FINAL_FILES.record, bytes }, { path: folder + FINAL_FILES.html, bytes: html },
				{ path: folder + FINAL_FILES.deck, bytes: utf8(pinned.text) }
			];
			if (prepared.cover) changes.push({ path: folder + prepared.cover.file, bytes: prepared.cover.bytes });
			const report = await tx.save({ expected: head, changes, message: '최종본 ' + finalId + ' 보관 (덱 ' + id + ')' });
			const failed = saveProblem(access, head, report, undefined, REJECTED);
			if (failed) return failed;
			ports.changed();
			const tag = fileTag(bytes);
			return answer(201, { state: 'kept', final: finalRow(record, tag, files, prepared.cover !== null) }, tag);
		});
	}

	/** 이름만 바꾸고, 이 허브가 모르는 칸은 남긴다. */
	async function rename(request: Request, id: string, ports: FinalPorts): Promise<Response> {
		const input = await conditionalJson(request, BODY_LIMIT, access.localOrigin);
		if (input instanceof Response) return input;
		const raw = singleStringField(input.text, 'name');
		const name = raw === null ? null : finalName(raw);
		if (name === null) return badName();
		return access.write(undefined, ['finals'], async ({ writer, tx, head }) => {
			const path = recordPath(id);
			const { bytes } = await tx.read(path, head);
			if (!bytes) return missing();
			if (fileTag(bytes) !== input.tag) return changed();
			const files = await openStored(writer.root, [finalFolder(id), 'decks'], head);
			const final = await findFinal(files, id);
			if (!final || !('record' in final)) return refused(422, '기록을 읽을 수 없어 이름을 바꾸지 않았습니다. ' + (final?.message ?? ''));
			const next = name === final.record.name ? bytes : utf8(formatFinalRecord({ ...final.raw, name }));
			if (next !== bytes) {
				const report = await tx.save({ expected: head, changes: [{ path, bytes: next }], message: '최종본 ' + id + ' 이름 바꾸기' });
				const failed = saveProblem(access, head, report, undefined, REJECTED);
				if (failed) return failed;
				ports.changed();
			}
			const tag = fileTag(next);
			return answer(200, { final: finalRow({ ...final.record, name }, tag, files, final.cover !== null) }, tag);
		});
	}

	async function remove(request: Request, id: string, ports: FinalPorts): Promise<Response> {
		const tag = checkOrigin(request, access.localOrigin) ?? writeTag(request);
		if (tag instanceof Response) return tag;
		return access.write(undefined, ['finals'], async (site) => {
			const { bytes } = await site.tx.read(recordPath(id), site.head);
			if (!bytes) return missing();
			if (fileTag(bytes) !== tag) return changed();
			const removed = await removeFolders(site, [finalFolder(id)], '최종본 ' + id + ' 삭제');
			if ('unknown' in removed) return refused(409, '최종본 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: ' + removed.unknown);
			const failed = saveProblem(access, site.head, removed.report, undefined, REJECTED);
			if (failed) return failed;
			ports.changed();
			return answer(200, { commit: removed.report.head });
		});
	}

	async function restore(request: Request, id: string, ports: FinalPorts): Promise<Response> {
		const input = await conditionalJson(request, BODY_LIMIT, access.localOrigin, true);
		if (input instanceof Response) return input;
		const removal = singleStringField(input.text, 'undelete');
		if (removal === null) return refused(400, '되돌릴 커밋을 확인해 주세요.');
		return access.write(undefined, ['finals'], async ({ writer, tx, head }) => {
			const site = await bindCheckout(writer);
			const folder = finalFolder(id);
			const parent = await beforeRemoval(site, head, removal, { folder, main: FINAL_FILES.record });
			if (!parent) return refused(400, '이 최종본을 삭제한 커밋이 아닙니다.');
			if (!available(writer.root, id, 'finals')) return refused(412, '같은 최종본이 이미 있습니다. 목록을 다시 확인해 주세요.');
			const final = await findFinal(await openStored(writer.root, [folder], parent.text), id);
			if (!final || !('record' in final)) return refused(422, '기록을 읽을 수 없어 되돌리지 않았습니다. ' + (final?.message ?? ''));
			const changes = await filesBefore(site, parent, [folder]);
			const deck = changes.find(({ path }) => path === folder + '/' + FINAL_FILES.deck);
			if (deck) {
				const blocked = await restoreThemeFirst(site, head, deckTheme(deck));
				if (blocked) return refused(409, blocked);
			}
			const report = await tx.save({ expected: head, changes, message: '최종본 ' + id + ' 삭제 되돌리기' });
			const failed = saveProblem(access, head, report, undefined, REJECTED);
			if (failed) return failed;
			ports.changed();
			const files = await openStored(writer.root, ['decks'], head);
			const { record, row, cover } = final;
			return answer(201, { final: finalRow(record, row.etag, files, cover !== null) }, row.etag);
		});
	}

	/** 이미 있는 최종본 하나의 이름 바꾸기·지우기·되돌리기다. */
	async function change(request: Request, { id }: { id: string }): Promise<Response> {
		if (!ports || !isFinalId(id)) return missing();
		if (request.method === 'PUT') return rename(request, id, ports);
		if (request.method === 'DELETE') return remove(request, id, ports);
		return request.method === 'POST' ? restore(request, id, ports) : refused(405, '허용하지 않는 요청입니다.');
	}

	return { list, keep, change };
}
