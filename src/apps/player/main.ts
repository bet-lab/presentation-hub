// 플레이어 문서의 진입점. 문서의 부트 값이 모드를 정한다: 허브 화면의 iframe(embed)은 부모 창의 load·deck 메시지를 받아 장면을
// 무대에 올리고, 발표 주소(present)와 화면을 찍는 문서(capture)는 부트 값의 덱으로 스스로 시작한다. 매체는 허브의 /media/ 에서 받는다.
// 덱을 펴고 진행도와 이징을 얻는 함수는 timeline 의, 재생의 처음 상태·다음 상태와 키의 사건을 얻는 함수는 playback 의 공개 면에서
// 가져와 무대의 포트로 넘긴다. 주소의 해시(#s=<토큰>&at=<자리>)는 presenter-link 가 읽고 쓴다: 무대가 내는 면을 넘기고, 읽은 자리와
// 해시에 자리를 적는 함수를 무대의 시작에 넘긴다. 모드로 가르는 일은 무대가 한다(embed·capture 문서는 해시를 읽지도 적지도 않는다).
// 허브 토큰 변수(문서 뿌리의 CSS 변수뿐)를 싣는다. 발표 화면의 조작부와 오류 화면이 쓴다. 무대에는 걸지 않는다
import '../../hub-ui/styles/tokens.css';
import { initialPlayback, keyCommand, stepPlayback } from '../../slices/playback/index.ts';
import { startStageLink } from '../../slices/presenter-link/index.ts';
import { hubMediaResolver, startPlayer } from '../../slices/stage/index.ts';
import { ease, expandDeck, moveProgress } from '../../slices/timeline/index.ts';

const player = startPlayer(document.body, window, {
	expandDeck,
	moveProgress,
	ease,
	initialPlayback,
	stepPlayback,
	keyCommand,
	media: hubMediaResolver()
});
const link = startStageLink(window, player.linkSource);
player.start(link.initialAt, link.remember);
