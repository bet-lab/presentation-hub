/** 승인하지 않고 돌려보내는 글을 구간의 요청으로 남긴다. 깨진 실험에도 쓰고, 하나라도 가리킬 곳이 없으면 아무것도 쓰지 않는다. */
import { randomUUID } from 'node:crypto';
import { dropPending } from './drop.server.ts';
import { blockMessages, returnedNotes, returnTarget, sameReviewPicture, type ReturnNote, type ReturnTarget } from './experiment-changes.wire.ts';
import { ancestorOf, commonCommits, decksAt } from './experiment-compare.server.ts';
import { mediaPending } from './experiment-media.server.ts';
import type { ManagedExperiment } from './experiment-owner.server.ts';
import type { createExperimentService } from './experiment-service.server.ts';
import type { LibraryFile, RequestPorts, ReviewPorts } from './ports.ts';
import { inboxTrailer } from './request-inbox.server.ts';
import { experimentName } from './sync-refs.server.ts';
import { openWriteTransaction, type WriteTransaction } from './transaction.server.ts';
import type { WriteReport } from './write.wire.ts';
import { decode, jsonHeaders, limitedBody, refused, responseHeaders } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

type Service = {
	localOrigin?: string;
	authorize(apply: (tx: WriteTransaction, live: WriterCheckout) => Promise<Response>): Promise<Response>;
	experiments?: ReturnType<typeof createExperimentService>;
	review?: ReviewPorts;
	requests?: RequestPorts;
};
type Ports = { experiments: NonNullable<Service['experiments']>; review: ReviewPorts; requests: RequestPorts };
/** head는 요청을 더할 커밋이다. add는 그 커밋 위에 새 파일만 더한 커밋 하나를 만든다. */
type Site = { head: string; add(files: LibraryFile[], message: string): Promise<WriteReport> };

const LIMIT = 256 * 1024;
const disabled = () => refused(403, '이 실험에는 요청을 남길 수 없습니다.');
const unknown = () => refused(503, '요청을 저장했는지 확인하지 못했습니다. 다시 보내기 전에 그 덱의 요청 목록을 확인하세요.');
const kept = (message: string) => refused(409, message + ' 쓴 글은 저장하지 않았습니다.');

/** 파일 편집자의 편집부터 자동 저장과 똑같이 저장한다. 화면에서 본 뒤에 바뀌었어도 돌려보내기는 받는다. */
async function openSite(tree: ManagedExperiment, { experiments }: Ports): Promise<Site | Response> {
	if (tree.owner === 'files') {
		const saved = await experiments.settle(tree);
		if ('message' in saved) return kept(saved.message);
		return { head: saved.commit, add: (files, message) => experiments.put(tree, saved.commit, files, message) };
	}
	const tx = await openWriteTransaction(tree);
	const { head, problem } = await tx.recover();
	if (problem === 'journal') return unknown();
	if (problem) return kept(blockMessages.dirty.hub);
	return {
		head, add: (files, message) => tx.save({ expected: head, changes: files.map(({ path, bytes }) => ({ path, bytes })), message })
	};
}

/** 해당 쪽이 지나온 판에서만 원래 그림을 찾는다. 읽을 수 없으면 지금 그림으로 대신하지 않는다. */
async function previous(root: string, revision: string, head: string, ids: string[], review: ReviewPorts) {
	try {
		if ((await commonCommits(root, revision, head)).includes(revision)) return await decksAt(root, revision, ids, review);
	} catch {
		// 실험을 새로 만들거나 옛 커밋을 정리한 뒤의 초안일 수 있다.
	}
	return null;
}

/** 글은 고치지 않고, 표시가 있으면 그 그림을 그린 판과 세대를 함께 대조한다. */
async function resolve({ root, name }: ManagedExperiment, live: string, head: string, notes: readonly ReturnNote[], { review }: Ports) {
	const ids = [...new Set(notes.map(({ deck }) => deck))];
	const base = await ancestorOf(root, { live, head });
	const [next, now, old] = await Promise.all([head, live, base].map((commit) => decksAt(root, commit, ids, review)));
	const build = notes.some(({ marks }) => marks) ? await review.build(name, []).catch(() => null) : null;
	const built = build?.settled && !build.failed ? build.built : null;
	/** 한쪽에서 같은 판은 한 번만 연다. 두 쪽에 같은 커밋을 내도 조상인지는 각각 확인한다. */
	function matches(tip: string, current: typeof next, revisionOf: (note: ReturnNote) => string | undefined) {
		const earlier = new Map<string, Awaited<ReturnType<typeof previous>>>();
		return async (note: ReturnNote) => {
			const revision = revisionOf(note);
			const after = current.get(note.deck)?.deck;
			if (!revision || !after) return false;
			if (revision === tip) return true;
			if (!earlier.has(revision)) {
				const ids = [...new Set(notes.filter((row) => revisionOf(row) === revision).map((row) => row.deck))];
				earlier.set(revision, await previous(root, revision, tip, ids, review));
			}
			const before = earlier.get(revision)?.get(note.deck)?.deck;
			return !!before && sameReviewPicture(note.segment, before, after);
		};
	}
	const trialMatches = matches(head, next, (note) => note.revision);
	const liveMatches = matches(live, now, (note) => note.reference?.revision);
	/** 원래 판을 유지하되, 다른 구간이나 요청만 바뀌어 그림이 같으면 그대로 받는다. */
	async function stillShown(note: ReturnNote) {
		const { deck, marks, generation, reference } = note;
		if (!marks) return true;
		if (!built || generation !== built.next || !await trialMatches(note)) return false;
		if (!reference) return true;
		const canvas = now.get(deck)?.deck.canvas;
		return reference.generation === built.now && reference.canvas.w === canvas?.w && reference.canvas.h === canvas.h
			&& liveMatches(note);
	}
	const gone: { deck: string; segment: string; index?: number }[] = [];
	const found: { deck: string; target: ReturnTarget['target']; text: string; index: number }[] = [];
	for (const [index, note] of notes.entries()) {
		const { deck, segment, text } = note;
		const file = next.get(deck);
		const known = [now, old].map((decks) => decks.get(deck)?.deck ?? null);
		const place = file ? returnTarget(note, file.deck, known) : null;
		if (!place || !await stillShown(note)) {
			if (note.marks) gone.push({ deck, segment, index });
			else if (!gone.some((row) => row.deck === deck && row.segment === segment && row.index === undefined)) gone.push({ deck, segment });
			continue;
		}
		const { target, lost, arrival } = place;
		const reason = lost ? '삭제된 슬라이드 「' + await review.name(lost) + '」(' + segment + ')에 대한 요청입니다.\n\n'
			: arrival ? '실험에서 없어진 장면에 대한 요청입니다.\n\n' : '';
		found.push({ deck, target, text: reason + text, index });
	}
	return { gone, found, decks: next, now };
}

/** 다른 덱이나 라이브러리가 깨졌어도 막지 않도록 가리킨 판의 한 덱만 넘긴다. */
function inputs(deck: string, text: string) {
	return { requests: [], library: [], themes: [], decks: [{ path: 'decks/' + deck + '/deck.json', bytes: Buffer.from(text) }], scenePaths: [] };
}

/** 한 건이라도 지금 그림과 다르면 요청 파일은 하나도 쓰지 않는다. 라이브는 대조만 하고 결과를 실험에만 쓴다. */
async function returnNotes(tree: ManagedExperiment, live: string, notes: readonly ReturnNote[], ports: Ports, headers: Headers): Promise<Response> {
	const site = await openSite(tree, ports);
	if (site instanceof Response) return site;
	const { gone, found, decks, now } = await resolve(tree, live, site.head, notes, ports);
	const changed = gone.some(({ index }) => index !== undefined);
	if (gone.length) return Response.json({
		message: changed ? '가리킨 그림이 달라졌거나 확인할 수 없습니다. 쓴 글은 저장하지 않았습니다. 다시 읽고 대상을 다시 고르세요.'
			: '실험에서 가리킬 슬라이드를 찾지 못했습니다. 쓴 글은 저장하지 않았습니다. 그 슬라이드의 글을 빼거나 다른 슬라이드에 적어 다시 보내세요.', gone
	}, { status: 409, headers: responseHeaders() });

	const files: LibraryFile[] = [];
	const written: { deck: string; id: string }[] = [];
	for (const { deck, target, text, index } of found) {
		const id = randomUUID();
		const path = ports.requests.path(deck, id);
		if (!path) return refused(400, '요청의 형식과 칸을 확인하세요.');
		if (target.reference) {
			const { segment, beat, marks } = target.reference;
			const check = await ports.requests.change(null, inputs(deck, now.get(deck)?.text ?? ''), path, {
				target: { segment, ...(beat !== undefined && { beat }), marks }, text
			});
			if (!check.ok || !check.bytes) return Response.json({
				message: '라이브의 참고 대상을 다시 고르세요. 쓴 글은 저장하지 않았습니다.', gone: [{ deck, segment, index }]
			}, { status: 409, headers: responseHeaders() });
		}
		const checked = await ports.requests.change(tree.name, inputs(deck, decks.get(deck)?.text ?? ''), path, { target, text });
		if (!checked.ok || !checked.bytes) {
			if (target.marks) return Response.json({
				message: '실험의 대상을 다시 고르세요. 쓴 글은 저장하지 않았습니다.', gone: [{ deck, segment: target.segment, index }]
			}, { status: 409, headers: responseHeaders() });
			return refused(422, '요청과 대상을 확인하세요. 쓴 글은 저장하지 않았습니다.');
		}
		files.push({ path, bytes: checked.bytes });
		written.push({ deck, id });
	}

	const { head, problem } = await site.add(files, '요청 ' + files.length + '개 등록' + inboxTrailer('request', headers, tree.commonDir));
	if (problem) return problem === 'journal' || head !== site.head ? unknown()
		: kept('저장하는 사이에 실험이 바뀌었습니다. 다시 보내세요.');
	for (const target of written) ports.requests.workspaceChanged(tree.name, target);
	// 함께 저장한 편집이 있으면 parent는 화면이 본 커밋이 아니다.
	return Response.json({ commit: head, parent: site.head, requests: written.map(({ id }) => id) }, { status: 201, headers: responseHeaders() });
}

export function createExperimentReturn(o: Service) {
	const { experiments, review, requests } = o;
	return async (request: Request, { name }: { name: string }): Promise<Response> => {
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		const problem = jsonHeaders(request, o.localOrigin);
		if (problem) return problem;
		const bytes = await limitedBody(request, LIMIT);
		if (bytes instanceof Response) return bytes;
		const text = decode(bytes);
		const notes = text !== null && uniqueLibraryFields(text) ? returnedNotes(JSON.parse(text)) : null;
		if (!notes) return refused(400, '요청의 형식과 칸을 확인하세요.');
		if (!experiments || !review || !requests || !experimentName(name)) return disabled();
		const ports = { experiments, review, requests };
		return o.authorize(async (tx, live) => {
			const current = await tx.recover();
			if (current.problem && current.problem !== 'external') return kept('라이브의 중단 기록을 먼저 확인하세요.');
			if (dropPending(live, name)) return kept('중단된 보관 작업을 먼저 복구하세요.');
			const tree = await experiments.byName(live, name);
			if (!tree) return disabled();
			if ('message' in tree) return kept('진행 중인 작업과 실험 등록 상태를 확인하세요.');
			if (mediaPending(tree)) return kept(blockMessages.media);
			// 라이브의 외부 변경은 파일 편집자의 저장을 막지 않지만 허브가 맡은 실험의 저장은 함께 멈춘다.
			if (current.problem && tree.owner === 'hub') return kept(blockMessages.live);
			const catchup = await experiments.recover(tree);
			if (catchup?.active || catchup?.problem) return kept(blockMessages.catchup[tree.owner]);
			// 브랜치를 옮긴 뒤에 권한을 잃어도 쓰지 못했다고 답하지 않는다.
			return returnNotes(tree, current.head, notes, ports, request.headers).catch(unknown);
		});
	};
}
