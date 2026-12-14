import { KeepPlayer, ReloadPlayer, type PlayerFiles } from './player-frame.model.ts';

/**
 * 새 세대가 왔을 때 허브의 iframe 을 다시 띄울지 가른다(1단계에서 미룬 203d). 플레이어 코드가 바뀌면 파일 이름의 해시가 바뀐다.
 * 띄운 문서의 파일과 새 세대의 파일을 차례까지 견줘 하나라도 다르면 다시 띄운다. 주소는 세대 id 를 담아 세대마다 다르므로 견주지 않는다
 */
export function reloadDecision(shown: PlayerFiles, next: PlayerFiles): ReloadPlayer | KeepPlayer {
	const same = shown.names.length === next.names.length && shown.names.every((name, i) => next.names[i]?.equals(name) === true);
	return same ? new KeepPlayer() : new ReloadPlayer();
}
