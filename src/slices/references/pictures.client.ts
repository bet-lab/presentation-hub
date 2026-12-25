/** 목록과 크게 보기가 같은 장면 URL과 수집 매체를 쓴다. */
import type { LibraryItemJson } from './item.wire.ts';

/** 그림은 작업 공간별 세대, 수집 매체는 내용 해시로 식별한다. */
export type SceneSource = { prefix: string; id: string | null; scenes: string[]; revision: number };

/** 화면과 검증된 항목의 매체 경계 사이에서만 접두사를 뺀다. */
export function mediaUrl(ref: string): string;
export function mediaUrl(ref?: string): string | undefined;
export function mediaUrl(ref?: string) {
	return ref ? '/media/' + ref.slice('media:'.length) : undefined;
}

/** 쪽 번호는 1부터 센다. 유효한 쪽을 선택하지 않았으면 첫 쪽이다. */
export function pageNumber(item: LibraryItemJson, piece?: string, sheet?: string | null) {
	const raw = piece?.startsWith('page-') ? piece.slice(5) : sheet;
	const number = raw && /^[1-9]\d*$/.test(raw) ? Number(raw) : 0;
	return item.kind === 'deck' && item.detail?.pages[number - 1] ? number : 1;
}

/** 동영상 바이트나 PDF를 정지 그림 주소로 사용하지 않는다. */
export function capture(item: LibraryItemJson, piece?: string) {
	switch (item.kind) {
		case 'deck': return mediaUrl(item.detail?.pages[pageNumber(item, piece) - 1].image);
		case 'site':
		case 'effect': return mediaUrl(item.detail?.captures?.[0]);
		case 'taste': return mediaUrl(item.media[0]);
		case 'asset': return item.detail?.kind === 'image' || item.detail?.kind === 'svg' ? mediaUrl(item.detail.value) : undefined;
	}
}

/** 기존 장면과 정확히 맞는 수집 출처만 허용한다. 입력이 그대로라면 URL도 같다. */
export function sceneImage(item: LibraryItemJson, source: SceneSource) {
	const scene = source.scenes.find((id) => item.collected.how === 'scene:' + id);
	if (!scene || !source.id) return;
	return `${source.prefix}/scenes/${encodeURIComponent(scene)}/thumbnail?generation=${encodeURIComponent(source.id)}&revision=${source.revision}${source.prefix ? '&watch=existing' : ''}`;
}

/** 활성 항목에서만 동영상을 요청한다. */
export function recording(item: LibraryItemJson) {
	if (item.kind === 'effect' || item.kind === 'site') return mediaUrl(item.detail?.recording);
	if (item.kind === 'asset' && item.detail?.kind === 'video') return mediaUrl(item.detail.value);
}

/** 덱의 쪽 이름만 읽기 좋게 바꾸며 캔버스의 조각 이름은 그대로 보존한다. */
export function tilePiece(item: LibraryItemJson, piece: string) {
	return item.kind === 'deck' && piece.startsWith('page-') ? piece.slice(5) + '쪽' : piece;
}
