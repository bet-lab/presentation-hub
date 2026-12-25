/** 매체를 다른 저장소로 옮길 때 무엇을 옮겨야 하는지 읽는다. 아무것도 쓰지 않으므로 서버가 도는 동안 불러도 된다. */
import { bindCheckout, readHead, type WriteTarget } from './checkout.server.ts';
import { readTransferFiles } from './committed-files.server.ts';

/** 브랜치가 지금 가리키는 커밋과, 그 커밋에 등록한 매체의 메타·관계 파일이다. 커밋하지 않은 파일은 넣지 않는다. carried는 커밋이 바이트까지 담은 것이다. */
export async function readRegisteredMedia(target: WriteTarget) {
	const site = await bindCheckout(target);
	const { text: commit } = await readHead(site);
	const { media, carried } = await readTransferFiles(site, commit);
	return { commit, files: media, carried };
}
