import { tracingChannel } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';

// --import로 연 시험 서버만 관찰한다. 경로·인자·환경 값은 남기지 않고 실제 자식의 종류와 상속 여부만 적는다.
const log = process.env.PH_WRITE_CHILD_LOG;
type Spawn = { options: { file: string; args: string[]; envPairs: string[] } };
if (log) {
	process.env.HUB_TEST_DIRECT_GIT = '1';
	tracingChannel<Spawn>('child_process.spawn').subscribe({
		start({ options }) {
			const git = options.file === 'git';
			const builder = options.args.some((arg) => arg.endsWith('/build/builder.js'));
			const child = git ? (options.args.includes('ls-tree') ? 'candidate' : 'git') : builder ? 'builder' : 'other';
			const inherited = options.envPairs.some((pair) => pair.startsWith('HUB_WRITER_HOOK_PROOF='));
			appendFileSync(log, child + (inherited ? ' inherited\n' : ' clean\n'));
		}
	});
}
