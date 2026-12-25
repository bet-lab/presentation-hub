// 등록한 매체를 내용 저장소의 Git 원격으로 옮기거나 되돌리는 명령의 진입점. 빌드하면 build/media-remote.js 가 되고
// 허브의 pnpm media:remote 가 그것을 부른다. 서버를 거치지 않는다.
import { readRegisteredMedia } from '../../slices/content-landing/index.server.ts';
import { mediaRemoteMain } from '../../slices/media/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

process.exitCode = await mediaRemoteMain(process.argv.slice(2), process.env, process.cwd(), {
	readCheckout, registered: readRegisteredMedia
});
