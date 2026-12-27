// install.sh 전용. 서비스 정의의 틀(plist 나 systemd 유닛)에서 @@이름@@ 자리를 채워 표준 출력에 낸다.
//   node render-definition.mjs <plist|unit> <틀>
// 값은 환경 변수로, 훅 진단값은 표준 입력으로 받는다. 채우지 못한 자리가 남으면 1로 끝난다.
import { readFileSync } from 'node:fs';

/** XML 의 글자 자리에 넣을 수 있게 옮긴다 */
const xml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 유닛 파일의 값은 한 줄이다. 줄바꿈이나 제어 문자가 든 값은 다른 설정으로 읽힐 수 있어 거절한다. % 는 systemd 의 자리 표시라 두 번 적는다 */
function oneLine(value) {
	if (/\p{Cc}/u.test(value)) throw new Error('줄바꿈이나 제어 문자가 든 값은 systemd 유닛에 적을 수 없다');
	return value.replace(/%/g, '%%');
}

/** 유닛 파일의 큰따옴표 안에 넣을 수 있게 옮긴다 */
const quoted = (value) => oneLine(value).replace(/[\\"]/g, '\\$&');

// escape 는 자리 하나의 값을, env 는 더할 환경 변수 하나를, unset 은 받지 않은 환경 변수 하나를 그 형식으로 옮긴다
const formats = {
	plist: {
		escape: (_key, value) => xml(value),
		env: (name, value) => `\n\t\t<key>${name}</key>\n\t\t<string>${xml(value)}</string>`,
		unset: () => ''
	},
	unit: {
		// WorkingDirectory 는 따옴표를 풀지 않는 설정이라 값을 그대로 적는다. 따옴표 안에 적는 체크아웃은 HUB 다
		escape: (key, value) => key === 'CHECKOUT' ? oneLine(value) : quoted(value),
		env: (name, value) => `\nEnvironment="${name}=${quoted(value)}"`,
		// 서비스는 사용자 systemd 의 환경을 물려받는다. 거기 있는 값이 받지 않은 설정을 켜지 않게 지운다
		unset: (name) => `\nUnsetEnvironment=${name}`
	}
};

/** 틀의 자리 이름마다 값을 받는 환경 변수의 이름 */
const variables = {
	NAME: 'NAME', LABEL: 'LABEL', NODE: 'NODE_BIN', CHECKOUT: 'CHECKOUT', PORT: 'PORT', CONTENT: 'CONTENT',
	CACHE: 'CACHE', DATA: 'DATA', PATH: 'SERVICE_PATH', LOG: 'LOG', HUB: 'CHECKOUT'
};

try {
	const [format, template] = process.argv.slice(2);
	const { escape, env, unset } = formats[format];
	const proof = readFileSync(0, 'utf8');
	// 받지 않은 설정은 빈 값으로도 적지 않는다
	const optional = (name, value) => value ? env(name, value) : unset(name);
	process.stdout.write(readFileSync(template, 'utf8').replace(/@@([A-Z]+)@@/g, (whole, key) => {
		if (key === 'SYNC') return optional('HUB_SYNC_REMOTE', process.env.SYNC_REMOTE) + optional('HUB_MEDIA_STORE', process.env.MEDIA_STORE);
		if (key === 'HOOKPROOF') return optional('HUB_WRITER_HOOK_PROOF', proof);
		if (!(key in variables)) throw new Error('틀에 모르는 자리가 있다: ' + whole);
		return escape(key, process.env[variables[key]] ?? '');
	}));
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
