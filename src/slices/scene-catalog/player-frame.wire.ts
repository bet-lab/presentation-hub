// 경계. 허브 화면의 iframe 이 띄울 플레이어 문서를 JSON 으로 받아 다시 띄우기 판정에 넘긴다.
import { reloadDecision } from './player-frame.decide.ts';
import { KeepPlayer, PlayerFiles, ReloadPlayer } from './player-frame.model.ts';
import { PlayerFileName } from './player-frame.values.ts';

/** 플레이어 문서. src 는 /g/<세대 id>/ 아래의 문서 주소, files 는 그 문서가 싣는 js·css 의 세대 안 이름이다 */
export type PlayerDocumentJson = { src: string; files: string[] };

/** 세대의 플레이어 문서. 장면 화면과 플레이어를 넣은 화면의 세대 꼴에서 고른다. 세대가 없으면 null */
export function playerDocumentOf(generation: { player: string; playerFiles: string[] } | null): PlayerDocumentJson | null {
	return generation === null ? null : { src: generation.player, files: generation.playerFiles };
}

const filesOf = (doc: PlayerDocumentJson): PlayerFiles => new PlayerFiles(doc.files.map((name) => PlayerFileName.of(name)));

/**
 * iframe 이 띄울 문서. 처음에는 새 세대의 문서를, 그 뒤에는 플레이어 파일이 바뀐 세대가 올 때만 새 문서를 고른다.
 * 그 밖에는 띄운 문서(같은 객체)를 그대로 돌려준다. 새 세대가 없으면(아직 빌드 전) 띄운 것을 둔다
 */
export function framePlayer(shown: PlayerDocumentJson | null, next: PlayerDocumentJson | null): PlayerDocumentJson | null {
	if (next === null) return shown;
	if (shown === null) return next;
	const decision = reloadDecision(filesOf(shown), filesOf(next));
	if (decision instanceof ReloadPlayer) return next;
	if (decision instanceof KeepPlayer) return shown;
	const unreachable: never = decision;
	return unreachable;
}
