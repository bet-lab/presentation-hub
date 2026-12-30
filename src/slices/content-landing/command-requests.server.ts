/** 라이브와 실험의 작업 파일에서 요청을 읽는다. 저장하지 않은 요청도 보이고, 서버에 묻거나 파일을 바꾸지 않는다. */
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { requestCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import type { TakenRequest } from './command-reply.server.ts';
import { cell, line, readOptions, segmentName, time, usage } from './command-line.server.ts';
import { sourceScene } from './experiment-changes.wire.ts';
import { fileTag } from './write-request.server.ts';
import type { JsonValue, ReplyPorts, RequestPorts, RequestRow } from './ports.ts';
import { regularFile } from './worktree.server.ts';

type Size = { w: number; h: number };
type Region = Size & { x: number; y: number };
type Segment = {
	id: string; scene: string; props: Record<string, unknown>; beats: readonly { at: number }[];
	canvas?: Size & { fit?: string };
};
type Deck = { canvas: Size; segments: readonly Segment[] };
/** 대상이 맞는지는 요청 슬라이스가, 덱과 장면의 해석은 그 슬라이스가 맡는다. */
export type RequestReadPorts = {
	folder: RequestPorts['folder'];
	readDeckShape(text: string, options: { id: string }): { ok: true; deck: Deck } | { ok: false };
	formatReference(target: unknown): string | null;
	/** 답을 받은 뒤 다시 연 요청이면 마지막에 더 필요하다고 적은 글이다. */
	latestAsk(text: string): string | null;
	segmentTitle(segment: { scene: string; props: Record<string, unknown> }, meta: undefined): string;
	scanScenes(roots: { hubScenes: string; contentScenes: string }):
		Promise<{ ok: true; list: { scenes: { id: string; root: 'hub' | 'content'; dir: string; entry: 'svelte' | 'module' }[] } } | { ok: false }>;
	hubScenes: string;
	/** 요청 글에 적힌 번호 글자다(1이면 ①). */
	markName(n: number): string;
};

const END = '종료 코드 · 0 읽었습니다 · 1 읽지 못했습니다 · 2 쓰는 법이 틀렸습니다';
const LIST = [
	'사용법: hub request list [--deck <덱>] [--all] [--json]',
	'  열린 요청과 진행 중인 요청을 새것부터 보입니다. --all은 완료한 요청까지 보입니다.', END
].join('\n');
const SHOW = [
	'사용법: hub request show <요청 id> [--deck <덱>] [--json]',
	'  대상 구간과 장면 파일, 지금 칸의 값, 글과 답을 보입니다. 같은 id가 여러 덱에 있으면 --deck으로 고릅니다.', END
].join('\n');
const STATUS: Record<string, string> = { open: '열림', doing: '진행 중', done: '완료' };

/** 요청이 가리키는 자리. number는 1부터이고 없어진 구간이면 null, stop은 도착이 0이고 없어진 멈춤점이면 null이다. */
type Place = { id: string; number: number | null; stop: number | null; beat: number | null; region: Region | null; segment: Segment | null };

const isTable = (value: JsonValue | undefined): value is { [key: string]: JsonValue } =>
	typeof value === 'object' && value !== null && !Array.isArray(value);
const isRegion = (value: JsonValue | undefined): value is Region & { [key: string]: JsonValue } =>
	isTable(value) && ['x', 'y', 'w', 'h'].every((key) => typeof value[key] === 'number');

function placeOf(target: JsonValue, deck: Deck | null): Place | null {
	if (!isTable(target) || typeof target.segment !== 'string') return null;
	const { segment: id, beat: raw, region } = target;
	const beat = typeof raw === 'number' ? raw : null;
	const at = deck?.segments.findIndex((segment) => segment.id === id) ?? -1;
	const segment = deck?.segments[at] ?? null;
	const stop = beat === null ? 0 : (segment?.beats.findIndex((item) => item.at === beat) ?? -1) + 1 || null;
	return { id, number: segment && at + 1, stop, beat, region: isRegion(region) ? region : null, segment };
}

/** 만든 비율을 지켜 줄여 놓은 구간이면 덱 화면의 영역을 장면 안의 좌표로 바꾼다. */
function sceneRegion({ segment }: Place, region: Region | null, deck: Deck | null): { canvas: Size; region: Region } | null {
	const made = segment?.canvas;
	if (!deck || !region || !made || made.fit !== undefined || (made.w === deck.canvas.w && made.h === deck.canvas.h)) return null;
	const scale = Math.min(deck.canvas.w / made.w, deck.canvas.h / made.h);
	const inside = (value: number, whole: number, own: number) => Math.round(10 * (value - (whole - own * scale) / 2) / scale) / 10;
	return { canvas: { w: made.w, h: made.h }, region: {
		x: inside(region.x, deck.canvas.w, made.w), y: inside(region.y, deck.canvas.h, made.h),
		w: Math.round(10 * region.w / scale) / 10, h: Math.round(10 * region.h / scale) / 10
	} };
}

/** 명령은 그림 대신 설명과 issues를 출력한다. 확인하지 못한 옛 표시를 지금 그림의 좌표로 환산하지 않는다. */
function pictureIssues({ file, request, place, issues }: RequestRow) {
	const target = request?.target;
	if (issues.length || place?.samePicture || !isTable(target) || !target.segment || !(target.marks || target.region)) return issues;
	const why = place?.samePicture === false ? '요청을 남긴 뒤 그림이 바뀌었습니다.' : '요청을 남긴 그림을 확인할 수 없습니다.';
	return [{ file, path: target.marks ? '/target/marks' : '/target/region', rule: 'request-picture',
		message: why + ' 위치만 보고 수정하지 마세요. 현재 그림에서 대상을 다시 확인해 주세요.' }];
}

/** 요청과 그 덱을 같은 작업 폴더에서 읽는다. 목록과 show·wait에는 같은 그림 대조 결과를 싣는다. */
export async function readRows(cwd: string, env: NodeJS.ProcessEnv, ports: RequestReadPorts) {
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (!here) throw new Error('라이브나 실험의 작업 사본에서 실행하세요.');
	const { root, branch } = here;
	const { requests, rows } = await ports.folder(branch === 'main' ? null : branch, root, here.checkout.commit).catch((cause) => {
		throw new Error(`요청을 읽지 못했습니다. ${cause instanceof Error ? cause.message : String(cause)} 내용 폴더의 다른 파일에 잘못이 있으면 hub check로 확인하세요.`, { cause });
	});
	const decks = new Map<string, Deck | null>();
	const deckOf = (id: string | null) => {
		if (id === null) return null;
		if (!decks.has(id)) {
			const file = join(root, 'decks', id, 'deck.json');
			let read: ReturnType<typeof regularFile> = null;
			try {
				if (existsSync(file)) read = regularFile(file);
			} catch {
				// 링크처럼 읽을 수 없는 덱 파일은 형식이 틀린 덱과 같이 보인다. 다른 덱의 요청은 읽는다.
			}
			const opened = read && ports.readDeckShape(new TextDecoder().decode(read.bytes), { id });
			decks.set(id, opened?.ok ? opened.deck : null);
		}
		return decks.get(id) ?? null;
	};
	return { root, rows: rows.map((row, index) => {
		const source = requests[index];
		if (source?.path !== row.file) throw new Error('요청 파일의 판을 확인할 수 없습니다.');
		const revision = fileTag(source.bytes).slice(1, -1);
		const deck = deckOf(row.deck);
		return { ...row, revision, issues: pictureIssues(row), opened: deck, place: row.request && placeOf(row.request.target, deck) };
	}) };
}
export type Row = Awaited<ReturnType<typeof readRows>>['rows'][number];

const folderOf = ({ deck, file }: Pick<RequestRow, 'deck' | 'file'>) => deck ?? /^decks\/([^/]+)\//.exec(file)?.[1] ?? null;
const newest = (a: Row, b: Row) => (b.request ? Date.parse(b.request.at) : 0) - (a.request ? Date.parse(a.request.at) : 0) ||
	(a.file < b.file ? -1 : 1);
const nameOf = ({ id, number, segment }: Place, { opened }: Row, ports: RequestReadPorts) => segment && number !== null
	? segmentName(number, ports.segmentTitle(segment, undefined), id) : opened ? `없어진 구간 (${id})` : `읽을 수 없는 덱의 구간 (${id})`;
const stopOf = ({ stop, beat }: Place) => stop === null ? `없어진 멈춤점 ${beat}` : stop === 0 ? '도착' : `멈춤점 ${stop}`;

/** 요청 대상의 이름이다. 참고와 장면에는 구간과 멈춤점이 없다. */
function targetCells(row: Row, ports: RequestReadPorts): string[] {
	const { place, request } = row;
	if (place) return [nameOf(place, row, ports), stopOf(place)];
	const target = request?.target;
	if (isTable(target) && typeof target.scene === 'string') return [`장면 ${target.scene}`];
	if (isTable(target) && target.library === true) return ['참고 전체'];
	return [ports.formatReference(target) ?? '알 수 없는 대상'];
}

/** 현재 덱과 값이 다를 수 있는 원래 표시의 좌표계를 읽을 때 사용한다. */
function segmentJson({ place, opened }: Row) {
	return place && { id: place.id, number: place.number, stop: place.stop, scene: place.segment?.scene ?? null, canvas: opened?.canvas ?? null };
}

/** 참조 글과 위치가 함께 있는 요청도 원래 주소로 찾는다. */
function referenceAddress(row: Row, ports: RequestReadPorts) {
	const address = ports.formatReference(row.request?.target);
	return address ? { address } : {};
}

/** 기존 목록의 한 줄을 유지하면서 그림을 짚은 요청은 대상 정보와 변경 진단도 붙인다. */
export async function requestList(args: string[], cwd: string, env: NodeJS.ProcessEnv, ports: RequestReadPorts): Promise<number> {
	const read = readOptions(args, { deck: { type: 'string' }, all: { type: 'boolean' }, json: { type: 'boolean' } });
	if (read?.values.help) return usage(LIST, true);
	const { deck, all, json } = read?.values ?? {};
	if (!read || read.positionals.length || (deck !== undefined && !validDeckId(deck))) return usage(LIST);
	const { rows } = await readRows(cwd, env, ports);
	// 읽을 수 없는 요청은 끝난 일인지 알 수 없으므로 숨기지 않는다.
	const shown = rows.filter((row) => (deck === undefined || folderOf(row) === deck) && (all || row.request?.status !== 'done')).sort(newest);
	if (json) {
		console.log(JSON.stringify({ requests: shown.map((row) => {
			const { file, deck, id, request, issues } = row;
			return { file, deck, id, request, revision: row.revision, ...referenceAddress(row, ports), segment: segmentJson(row), issues };
		}) }));
		return 0;
	}
	if (!shown.length) console.log(all ? '요청이 없습니다.' : '남은 요청이 없습니다.');
	for (const row of shown) {
		const { file, request, issues } = row;
		if (!request) {
			console.log(line(file, '읽을 수 없음', issues[0]?.message ?? '요청 파일의 형식을 확인하세요.'));
			continue;
		}
		// 다시 연 요청은 처음 글이 아니라 이번에 더 필요한 점이 할 일이다.
		const again = request.status === 'done' ? null : ports.latestAsk(request.text);
		const [first = ''] = (again ?? request.text).split(/\r?\n/).map((text) => cell(text).trim()).filter(Boolean);
		const { target } = request;
		const marked = isTable(target) && (target.object || target.marks || target.reference || target.focus);
		const problems = marked || (isTable(target) && target.region) ? issues.map(({ message }) => message) : [];
		console.log(line(request.id, again !== null && request.status === 'open' ? '다시 열림' : STATUS[request.status] ?? request.status, row.deck ?? '참고', ...targetCells(row, ports),
			first.length > 80 ? first.slice(0, 80) + '…' : first, ...problems,
			...(marked ? pointedLines(row, ports) : [])));
	}
	return 0;
}

/** 원본을 기준으로 그린 비율과 논리 픽셀을 구별한다. 사라진 덱의 크기는 짐작하지 않는다. */
const regionText = (name: string, { x, y, w, h }: Region, canvas?: Size) =>
	line(name, `x ${x}`, `y ${y}`, `w ${w}`, `h ${h}`, !canvas ? '원래 화면 크기 미상' :
		canvas.w === 1 && canvas.h === 1 ? '원본 1×1 기준 상대 영역' : `${canvas.w}×${canvas.h} 화면 기준`);

/** 가리킨 물체의 이름과 자료, 그 값이 있는 덱의 자리, 그린 코드의 줄이다. 모르는 칸은 적지 않는다. */
function objectCells(object: JsonValue | undefined, source = '덱'): string[] {
	if (!isTable(object) || typeof object.name !== 'string') return [];
	const { name, id, data, from, code } = object;
	const at = (place: JsonValue) => isTable(place) ? `${String(place.file)}:${String(place.line)}` : '';
	const drawn = isTable(code) ? [
		`코드 ${at(code)}` + (code.nth === undefined ? '' : ` (${String(code.of)}개 중 ${String(code.nth)}번째)`),
		...(Array.isArray(code.by) ? [`부른 곳 ${code.by.map(at).join(', ')}`] : [])
	] : [];
	return [
		typeof id === 'string' ? `${name} ${id}` : name, ...(data === undefined ? [] : [`자료 ${JSON.stringify(data)}`]),
		...(typeof from === 'string' ? [`${source}의 자리 props${from}`] : []), ...drawn
	];
}

/** 한 그림에 속한 번호·물체·영역을 그 그림의 좌표계와 출처로 적는다. */
function markedLines(
	marks: JsonValue | undefined, canvas: Size | undefined, { markName }: RequestReadPorts, prefix: string, source: string,
	slide?: { place: Place; deck: Deck | null }
): string[] {
	if (!Array.isArray(marks)) return [];
	return marks.flatMap((mark) => {
		if (!isTable(mark) || typeof mark.n !== 'number' || !isRegion(mark.region)) return [];
		const name = prefix + markName(mark.n);
		const cells = objectCells(mark.object, source);
		const inside = slide && sceneRegion(slide.place, mark.region, slide.deck);
		return [
			...(cells.length ? [line(name, ...cells)] : []), regionText(name + ' 영역', mark.region, canvas),
			...(inside ? [regionText(name + ' 장면 안의 영역', inside.region, inside.canvas)] : [])
		];
	});
}

/** 라이브 또는 예시 그림은 해당 그림이 함께 보낸 크기로만 읽는다. */
function pictureSize(canvas: JsonValue): Size | undefined {
	return isTable(canvas) && typeof canvas.w === 'number' && typeof canvas.h === 'number' ? { w: canvas.w, h: canvas.h } : undefined;
}

/** 수정 대상과 라이브 참고를 분리하고, 공용 변경은 예시 그림과 범위를 구별한다. */
function pointedLines({ request, place, opened: deck, issues }: Row, ports: RequestReadPorts): string[] {
	const target = request?.target;
	if (!isTable(target)) return [];
	const { object, marks, reference, focus } = target;
	if (isTable(focus)) {
		const scope = typeof target.scene === 'string' ? '공용 컴포넌트' : typeof target.theme === 'string' ? '공용 테마'
			: typeof target.piece === 'string' ? '참고 조각' : '참고 항목';
		return [
			line('수정 범위', scope, ...(typeof focus.picture === 'string' ? ['그림 ' + focus.picture] : []),
				...(typeof focus.scene === 'string' ? ['예시 장면 ' + focus.scene] : []),
				...(typeof focus.progress === 'number' ? ['진행도 ' + focus.progress] : [])),
			...markedLines(focus.marks, pictureSize(focus.canvas), ports, '수정 ', typeof target.item === 'string' ? '원본' : '예시')
		];
	}
	if (!place) return [];
	const whole = objectCells(object);
	const inside = issues.length ? null : sceneRegion(place, place.region, deck);
	const canvas = issues.some(({ path }) => path === '/target/marks' || path === '/target/region') ? undefined : deck?.canvas;
	const lines = [
		...(whole.length ? [line('물체', ...whole)] : []),
		...(place.region ? [regionText('영역', place.region, canvas)] : []),
		...(inside ? [regionText('장면 안의 영역', inside.region, inside.canvas)] : []),
		...markedLines(marks, canvas, ports, isTable(reference) ? '수정 ' : '', '덱', issues.length ? undefined : { place, deck })
	];
	if (isTable(reference)) {
		lines.unshift(line('수정 대상', '실험', place.id, Array.isArray(marks) ? '번호로 표시한 곳' : '슬라이드 전체'));
		lines.push(line('라이브 참고', String(reference.segment), typeof reference.beat === 'number' ? '진행도 ' + reference.beat : '도착',
			'커밋 ' + String(reference.revision), '수정하지 않음'),
		...markedLines(reference.marks, pictureSize(reference.canvas), ports, '참고 ', '라이브'));
	}
	return lines;
}

export async function requestShow(
	args: string[], cwd: string, env: NodeJS.ProcessEnv, ports: RequestReadPorts, requestPath: ReplyPorts['requestPath']
): Promise<number> {
	const read = readOptions(args, { deck: { type: 'string' }, json: { type: 'boolean' } });
	if (read?.values.help) return usage(SHOW, true);
	const [id, ...rest] = read?.positionals ?? [];
	const { deck, json } = read?.values ?? {};
	if (!read || rest.length || id === undefined || !requestPath(null, id) || (deck !== undefined && !validDeckId(deck))) return usage(SHOW);
	const { root, rows } = await readRows(cwd, env, ports);
	const [row, ...others] = rows.filter((entry) => entry.id === id && (deck === undefined || entry.deck === deck));
	if (!row) throw new Error('이 작업 공간에 없는 요청입니다. 요청자가 거두었을 수 있습니다. hub request list --all로 id를 확인하세요.');
	if (others.length) {
		throw new Error(`같은 id의 요청이 여러 곳에 있습니다. ${[row, ...others].map((entry) => entry.deck ?? '참고').join(', ')} 가운데 하나를 --deck <덱>으로 고르세요.`);
	}
	const { lines, json: found } = await describeRequest(row, root, ports);
	for (const text of json ? [JSON.stringify(found)] : lines) console.log(text);
	return 0;
}

/** 방금 받은 요청을 show와 같은 줄로 적는다. 글을 고치면 가리킨 자리도 달라지므로 파일을 새로 읽는다. */
export async function takenLines(
	cwd: string, env: NodeJS.ProcessEnv, deck: string | null, { request, revision }: TakenRequest, ports: RequestReadPorts
): Promise<string[]> {
	const { root, rows } = await readRows(cwd, env, ports);
	const row = rows.find((entry) => entry.id === request.id && entry.deck === deck);
	if (!row) throw new Error('받은 요청 파일을 찾지 못했습니다.');
	return (await describeRequest({ ...row, request, revision }, root, ports)).lines;
}

/** 요청 하나를 사람이 읽을 줄과 JSON으로 적는다. 대상 구간과 장면 파일, 가리킨 물체, 지금 칸의 값, 글과 답이다. */
export async function describeRequest(row: Row, root: string, ports: RequestReadPorts): Promise<{ lines: string[]; json: object }> {
	const { request, place, opened, file, issues } = row;
	if (!request) throw new Error(`${file} 요청 파일을 읽을 수 없습니다. ${cell(issues[0]?.message ?? '형식을 확인하세요.')}`);
	const { target } = request;
	const sceneId = place ? place.segment?.scene : isTable(target) && typeof target.scene === 'string' ? target.scene : undefined;
	const scanned = sceneId === undefined ? null : await ports.scanScenes({ hubScenes: ports.hubScenes, contentScenes: join(root, 'scenes') });
	const scene = scanned?.ok ? scanned.list.scenes.find((entry) => entry.id === sourceScene(sceneId ?? '')) : undefined;
	const sources = scene ? [scene.entry === 'svelte' ? 'Scene.svelte' : 'mount.ts', 'scene.ts'].map((name) => {
		const path = join(scene.dir, name);
		return scene.root === 'content' ? relative(root, path) : path;
	}) : [];
	const inside = place && !issues.length ? sceneRegion(place, place.region, opened) : null;
	const problem = issues.map(({ message }) => message);
	const lines = [
		line(request.id, STATUS[request.status] ?? request.status, row.deck ?? '참고', time(Date.parse(request.at))),
		line('파일', file), line('요청 판', '--revision ' + row.revision),
		place ? line('구간', nameOf(place, row, ports), ...problem) : line('대상', ...targetCells(row, ports), ...problem)
	];
	if (sceneId !== undefined) lines.push(line('장면', sceneId, ...(sources.length ? sources : ['장면 폴더를 찾을 수 없음']),
		...(sourceScene(sceneId) === sceneId ? [] : ['커밋에 묶은 장면이라 이 파일을 고쳐도 이 구간은 그대로임'])));
	if (place) lines.push(line('멈춤점', ...(place.beat === null ? ['도착'] : [place.stop === null ? '없어짐' : String(place.stop), `진행도 ${place.beat}`])));
	lines.push(...pointedLines(row, ports));
	for (const [name, value] of Object.entries(place?.segment?.props ?? {})) lines.push(line('칸', name, JSON.stringify(value)));
	const paragraphs = (name: string, text: string) => text.split(/\r?\n/).filter((row) => row.trim()).map((row) => line(name, row));
	lines.push(...paragraphs('글', request.text), ...paragraphs('답', request.reply ?? ''));
	return { lines, json: {
		file, deck: row.deck, revision: row.revision, ...request, ...referenceAddress(row, ports), issues,
		segment: place && { ...segmentJson(row), props: place.segment?.props ?? null, files: sources, region: inside?.region ?? null }
	} };
}
