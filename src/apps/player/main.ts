// 플레이어 문서의 진입점. 부모 창의 load·deck 메시지를 받아 장면을 무대에 올린다. 매체는 허브의 /media/ 에서 받는다.
// 허브 토큰 변수(문서 뿌리의 CSS 변수뿐)를 싣는다. 발표자 보기와 캡처 화면의 조작부가 쓴다. 무대에는 걸지 않는다
import '../../hub-ui/styles/tokens.css';
import { hubMediaResolver, startPlayer } from '../../slices/stage/index.ts';
import { expandDeck } from '../../slices/timeline/index.ts';

startPlayer({ root: document.body, win: window, resolver: hubMediaResolver(), expandDeck });
