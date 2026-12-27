// 두 운영체제의 install.sh 전용. plan 은 읽기만 하고, 실제 설치는 같은 이름의 잠금 안에서 계획한 경로를 다시 확인한다.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, parse, resolve, sep } from 'node:path';

const [plan, state, plist, label, checkout, content] = process.argv.slice(2);
const entry = (path) => lstatSync(path, { throwIfNoEntry: false });
// settings.server.ts 의 dataDirPath 와 같은 실제 경로 쌍이다.
const digest = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const requested = digest(checkout, content);
const roots = join(state, 'roots');

function directory(path) {
	const stat = entry(path);
	if (stat && !stat.isDirectory()) throw new Error(`저장 경로에 링크나 다른 파일이 있다: ${path}`);
	return !!stat;
}

function marker(root) {
	const path = join(root, 'roots.sha256');
	const stat = entry(path);
	if (!stat) return null;
	const owner = stat.isFile() && readFileSync(path, 'utf8').trim();
	if (!/^[a-f0-9]{64}$/.test(owner)) throw new Error(`경로 소유 기록을 확인할 수 없다: ${path}`);
	return owner;
}

// 이전 설치도 링크를 푼 경로를 기록했다. 그 경로가 사라졌거나 중간에 링크가 생겼으면 새 대상에 소유권을 넘기지 않는다.
function previousDir(path) {
	if (!isAbsolute(path) || resolve(path) !== path) return null;
	let dir = parse(path).root;
	for (const part of path.slice(dir.length).split(sep)) {
		dir = join(dir, part);
		if (!entry(dir)?.isDirectory()) return null;
	}
	return realpathSync.native(path);
}

// 이전 판의 service.json 은 포트만 안다. 설치 틀이 남긴 XML 과 기존 보관본이 가리키는 쌍만 이어받는다.
// 그런 판은 macOS 에만 있었다. Linux 에서는 plist 가 빈 값으로 와서 이어받을 것이 없다.
function legacyOwner() {
	if (!entry(plist)?.isFile()) return null;
	const xml = readFileSync(plist, 'utf8');
	const value = (key) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1]
		.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
	const hub = previousDir(value('WorkingDirectory') ?? '');
	const given = value('PRESENTATION_CONTENT');
	const data = join(state, 'data');
	if (value('Label') !== label || value('HUB_CACHE_DIR') !== join(state, 'cache') ||
		!hub || given === undefined) return null;
	// 자동 굽기가 없던 판은 HUB_DATA_DIR 도 없었다.
	if (directory(data) && value('HUB_DATA_DIR') !== data) return null;
	const source = previousDir(given || join(hub, 'examples/content'));
	if (!source) return null;
	const bakes = join(data, 'bakes');
	if (directory(bakes)) {
		for (const id of readdirSync(bakes)) {
			const dir = join(bakes, id);
			if (!directory(dir)) continue;
			const pointer = join(dir, '.current');
			if (entry(pointer)) {
				const target = readlinkSync(pointer);
				if (!target.startsWith(`.bake-${digest(hub, source, id)}-`) || target.includes('/')) return null;
			}
		}
	}
	return digest(hub, source);
}

function select() {
	const hasRoots = directory(roots);
	const saved = marker(state);
	const occupied = entry(join(state, 'cache')) || entry(join(state, 'data'));
	// 분리한 뒤에는 현재 plist 가 첫 설치를 가리킨다고 볼 수 없다.
	const first = saved ?? (hasRoots ? null : occupied ? legacyOwner() : requested);
	const root = first === requested ? state : join(roots, requested);
	const dedicated = root !== state;
	const existing = directory(root);
	if (dedicated && existing && marker(root) !== requested) throw new Error('분리할 저장 폴더의 경로 소유 기록을 확인할 수 없다');
	directory(join(root, 'cache'));
	directory(join(root, 'data'));
	if (plan === 'plan') {
		if (!first && occupied && !hasRoots) console.error('이전 캐시와 데이터의 소유를 확인할 수 없어 그대로 두고 경로 쌍별 폴더를 쓴다');
		console.log(root);
		return;
	}
	if (plan !== root) throw new Error('빌드 중 저장 경로가 바뀌었다. 다시 설치한다');
	const claim = (dir, hash) => writeFileSync(join(dir, 'roots.sha256'), hash + '\n', { flag: 'wx', mode: 0o600 });
	if (!saved && first) claim(state, first);
	if (dedicated && !existing) {
		if (!hasRoots) mkdirSync(roots);
		mkdirSync(root);
		claim(root, requested);
	}
}

try {
	select();
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
