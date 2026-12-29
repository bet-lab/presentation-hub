/** 기기의 원본과 파생본은 준비하되, 덱과 함께 저장할 파일은 쓰기 차례 안에서만 결정한다. */
import { validMediaFiles } from './experiment-media.wire.ts';
import { matchingVisualText } from './media-meta.server.ts';
import type { DeckMediaPorts, LibraryFile } from './ports.ts';
import type { FileChange, WriteTransaction } from './transaction.server.ts';
import { refused } from './write-request.server.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

/** 서버의 매체 처리기가 고른 파일만 받는다. 같은 경로에 있던 메타나 실행 권한을 바꾸지 않는다. */
export async function mediaChanges(tx: WriteTransaction, head: string, files: readonly { path: string; text: string }[]) {
	const changes: FileChange[] = [];
	if (files.length && !validMediaFiles(files)) return refused(422, '그림·영상 정보의 경로나 내용을 확인해 주세요.');
	for (const { path, text } of files) {
		const before = await tx.read(path, head);
		const bytes = Buffer.from(text);
		if (!before.bytes) changes.push({ path, bytes });
		else if (before.mode !== '100644' || (!bytes.equals(before.bytes) && matchingVisualText({ path, text }, before.bytes) === null)) {
			return refused(409, '저장된 그림·영상 정보와 들일 파일이 다릅니다.');
		}
	}
	return changes;
}

/** 덱의 최종 원문에서 참조를 다시 읽는다. 원본 이름은 새 메타가 생긴 커밋의 본문에만 담는다. */
export async function prepareDeckMedia(
	ports: DeckMediaPorts, site: { writer: WriterCheckout; tx: WriteTransaction; head: string }, deck: LibraryFile,
	inputs: readonly { name: string; hash: string; bytes: Uint8Array }[]
) {
	const hashes = new Set(ports.hashes([deck]));
	if (inputs.some(({ hash }) => !hashes.has(hash))) return refused(400, '덱이 쓰지 않는 그림·영상이 있습니다.');
	const originals = inputs.map(({ name, bytes }) => ({ name, bytes }));
	const plan = await ports.prepare(site.writer.root, site.writer.commonDir, originals).catch(() => null);
	if (!plan || !plan.files.length || plan.added.length !== inputs.length ||
		inputs.some(({ hash }, i) => plan.added[i].ref !== 'media:' + hash)) {
		return refused(422, '그림이나 영상을 넣지 못했습니다. 파일의 형식과 내용을 확인해 주세요. 영상은 재생용으로 바꾼 파일도 100 MiB를 넘을 수 없습니다.');
	}
	const changes = await mediaChanges(site.tx, site.head, plan.files);
	if (changes instanceof Response) return changes;
	const message = changes.length ? '\n\n' + plan.added.map(({ name }) => name).join('\n') : '';
	return { changes, message };
}
