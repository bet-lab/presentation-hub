// 두 커밋의 장면 코드를 견주는 프로세스의 진입점. 요청 한 줄을 읽고 답 한 줄을 쓴다. 서버는 Vite 를 불러오지 않으므로 따로 띄운다.
import { compareScenesMain } from '../../slices/stage-build/index.server.ts';

await compareScenesMain(process.stdin, process.stdout);
// 기한을 넘겨 버린 묶기를 기다리지 않는다
process.exit();
