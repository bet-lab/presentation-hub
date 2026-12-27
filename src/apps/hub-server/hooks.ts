// SvelteKit 서버 hooks. 허브를 한 번 조립해 요청마다 event.locals.hub 로 건넨다.
import type { Handle } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { compressed } from '../../platform/compress.server.ts';
import { edited } from '../../platform/editor.server.ts';
import { delegateGit } from '../../platform/git-runner.server.ts';
import { isolateWriterHookProof } from '../../slices/content-landing/index.server.ts';
import { startHub } from './compose.ts';

isolateWriterHookProof(building);
delegateGit(building);
const hub = await startHub(process.env, building);

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.hub = hub;
	return compressed(event.request, await edited(event.request, () => resolve(event)));
};

// adapter-node 는 신호를 받으면 새 연결을 받지 않고 열린 연결이 끝나기를 기다린다. 알림 연결은 스스로 끝나지 않으므로 먼저 닫는다.
// 서버가 다 닫히면 adapter-node 가 sveltekit:shutdown 을 보낸다. 그때 감시와 도는 빌드를 멈춘다.
process.on('SIGTERM', () => hub.closeStreams());
process.on('SIGINT', () => hub.closeStreams());
process.on('sveltekit:shutdown', () => void hub.close());
