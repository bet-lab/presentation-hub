/** 장면 하나를 새 이름으로 복사한다. 커밋에 묶인 장면은 제자리에서 고칠 수 없어, 고치려면 먼저 이렇게 꺼낸다. */
import { line, openWork, readOptions, usage, type ConnectHub } from './command-line.server.ts';
import { placeSceneFolder } from './deck-file.server.ts';

type Copied = { files: { path: string; bytes: Buffer }[]; brought: string[]; shared: string[]; commit: string | null };
/** 장면의 코드를 읽고 부르는 자리를 고치는 일은 빌드 슬라이스가 맡는다. wanted는 `<장면>`이나 `<장면>@<커밋>`이다. */
export type CopyPort = (root: string, wanted: string, id: string) => Promise<Copied | { problem: string }>;

const USAGE = [
	'사용법: hub scenes copy <장면>[@<커밋>] <새 장면 id>',
	'  장면을 새 폴더로 복사합니다. 커밋을 적으면 그 커밋의 코드이고, 앞자리만 적어도 됩니다.',
	'  함께 쓰는 파일은 지금과 같으면 그대로 부르고, 달라졌으면 새 폴더 안으로 가져옵니다.',
	'  변형이면 <장면>--<이름>으로 적으세요. 구간이 쓰는 장면은 바꾸지 않습니다.',
	'종료 코드 · 0 마쳤습니다 · 1 하지 못했습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');

export async function scenesCopy(args: string[], cwd: string, env: NodeJS.ProcessEnv, connect: ConnectHub, copy: CopyPort): Promise<number> {
	const read = readOptions(args, {});
	if (read?.values.help) return usage(USAGE, true);
	const [wanted, id, ...rest] = read?.positionals ?? [];
	if (!read || !wanted || !id || rest.length) return usage(USAGE);
	const { site } = await openWork(cwd, env, connect(read.values.server).ask);
	const done = await copy(site.root, wanted, id);
	if ('problem' in done) throw new Error(line(done.problem));
	placeSceneFolder(site, id, done.files.map(({ path, bytes }) => ({ path: `scenes/${id}/${path}`, bytes, mode: '100644' })));
	const [scene = ''] = wanted.split('@');
	console.log(line(`${done.commit ? done.commit.slice(0, 12) + ' 커밋의 ' : ''}${scene} 장면을 ${id}로 복사함`, `scenes/${id}`, `파일 ${done.files.length}개`));
	if (done.brought.length) console.log(line(`함께 쓰는 파일 ${done.brought.length}개는 지금과 달라 새 폴더 안으로 가져옴`, ...done.brought));
	if (done.shared.length) console.log(line(`함께 쓰는 파일 ${done.shared.length}개는 지금도 같아 그대로 부름`, ...done.shared));
	return 0;
}
