# shellcheck shell=bash
# 운영체제마다 둔 install.sh 와 uninstall.sh 가 함께 쓰는 것. 따로 돌리지 않는다(source 한다).
# 이 파일에는 기기의 경로·호스트 이름·포트를 적지 않는다. 모두 설치할 때 받는다.

LABEL_PREFIX=dev.presentation-hub

fail() {
	printf '%s\n' "$*" >&2
	exit 1
}

# 서비스 이름은 소문자·숫자·하이픈이다. 라벨, 서비스 정의 파일, 상태 폴더의 이름이 된다
check_name() {
	case "$1" in
	'' | -* | *[!a-z0-9-]*) fail "이름은 소문자·숫자·하이픈으로 쓰고 하이픈으로 시작하지 않는다: '$1'" ;;
	esac
}

# 포트는 1–65535 의 수를 0 없이 시작하는 꼴로 쓴다. Serve 상태의 키("18002")와 설치 기록(JSON)에 그대로 쓰이기 때문이다
check_port() {
	case "$2" in
	'' | *[!0-9]* | 0* | ??????*) fail "$1 는 1–65535 의 수를 0 없이 시작하는 꼴로 쓴다: '$2'" ;;
	esac
	if [ "$2" -lt 1 ] || [ "$2" -gt 65535 ]; then
		fail "$1 는 1–65535 의 수다: '$2'"
	fi
}

label_of() { printf '%s.%s' "$LABEL_PREFIX" "$1"; }

# Tailscale CLI. HUB_TAILSCALE 로 바꿔 끼울 수 있다(시험). 없으면 PATH 의 tailscale, 그다음 macOS 앱 안의 CLI 다
find_tailscale() {
	if [ -n "${HUB_TAILSCALE:-}" ]; then
		printf '%s' "$HUB_TAILSCALE"
	elif command -v tailscale >/dev/null 2>&1; then
		command -v tailscale
	elif [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]; then
		printf '%s' /Applications/Tailscale.app/Contents/MacOS/Tailscale
	else
		fail 'tailscale CLI 를 찾지 못했다. HUB_TAILSCALE 에 그 경로를 준다'
	fi
}

# 한 이름의 설치·걷기·업데이트는 한 번에 하나만 돈다. 상태 폴더 $1 에 잠금을 잡고, 스크립트가 끝나면 푼다. 잠금은 잡은 스크립트의
# pid 를 가리키는 링크다. 만드는 일과 적는 일이 한 번에 끝나므로, 강제로 끝나 남은 잠금을 다음 실행이 그 pid 로 알아보고 치운다.
# 갱신 스크립트(linux/update.sh, macos/auto-update.mjs)는 잠금을 쥔 채 install.sh 를 부르면서 잠금에 적은 pid 를 HUB_LOCK_OWNER 로 준다.
# 그러면 새로 잡지 않고 그 잠금 안에서 돈다. macos/auto-update.mjs 는 같은 규칙으로 스스로 잠근다
take_lock() {
	mkdir -p "$1"
	lock="$1/.lock"
	local owner
	owner=$(readlink "$lock" || true)
	if [ -n "$owner" ] && [ "$owner" = "${HUB_LOCK_OWNER-}" ]; then
		lock=''
		return 0
	fi
	if [ -n "$owner" ] && ! lock_alive "$owner"; then
		# 둘이 함께 치우다가 하나가 새로 잡은 잠금까지 지우지 않게, 옮긴 것이 본 그것인지 다시 본다
		if mv "$lock" "$lock.$$" 2>/dev/null; then
			if [ "$(readlink "$lock.$$")" = "$owner" ]; then rm -f "$lock.$$"; else mv "$lock.$$" "$lock"; fi
		fi
	fi
	# 이전 판은 폴더로 잠갔다. 폴더가 있으면 ln 이 그 안에 링크를 만들므로 먼저 본다
	{ [ ! -d "$lock" ] && ln -s "$$" "$lock" 2>/dev/null; } ||
		fail "같은 이름의 설치나 걷기, 업데이트가 돌고 있다($lock). 끝난 뒤 다시 돌린다. 돌고 있는 것이 없으면 그것을 지우고 다시 돌린다"
	trap drop_lock EXIT
}
drop_lock() { if [ -n "$lock" ]; then rm -f "$lock"; fi; }
# 잠금을 잡은 pid $1 이 아직 도는 이 스크립트들인지. 다른 프로그램이 이어받은 pid 는 아니다. 무엇인지 읽지 못하면 도는 것으로 본다
lock_alive() {
	kill -0 "$1" 2>/dev/null || return 1
	case "$(ps -o args= -p "$1" 2>/dev/null || true)" in '' | *install.sh* | *update.sh* | *auto-update.mjs*) return 0 ;; esac
	return 1
}

# 설치 기록 $2 에서 포트 둘과 serveOwned 를 한 줄로 낸다($1 은 쓸 node). serveOwned 가 없으면(이전 판의 기록) unknown 이다
read_record() {
	"$1" -e '
		const s = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
		console.log(String(s.port ?? "-"), String(s.httpsPort ?? "-"), typeof s.serveOwned === "boolean" ? String(s.serveOwned) : "unknown");
	' "$2"
}

# 설치 기록 $2 에서 $3 의 값을 낸다($1 은 쓸 node). 기록이나 그 값이 없으면 빈 값이다
record_value() {
	[ -f "$2" ] || return 0
	"$1" -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]] ?? ""' -- "$2" "$3"
}

# Serve 를 바꾸지 못했을 때 붙이는 말. 이미 관리자 권한으로 불렀으면(--serve-sudo) 할 말이 없다
serve_denied_hint() {
	if [ "$serve_sudo" = 0 ]; then printf '이 계정에 Serve 를 바꿀 권한이 없으면 --serve-sudo 를 붙여 다시 돌린다. '; fi
}

# `tailscale serve status --json` 을 읽는다($1 은 tailscale). 읽지 못하면 쓰임을 모르는 것이므로 멈춘다
serve_status() {
	local out
	out=$("$1" serve status --json) || fail 'Serve 상태를 읽지 못했다(tailscale serve status --json)'
	printf '%s\n' "$out"
}

# `tailscale serve status --json` 에서 HTTPS 포트 $2 의 쓰임을 본다($1 은 쓸 node). 표준 입력으로 상태를 받는다.
# 답: free(아무도 쓰지 않음) | proxy <대상>(그 포트가 경로 / 하나에서 http://127.0.0.1:<포트> 로만 이어진다) |
# funnel <대상>(그렇게 이어지는데 Funnel 로 인터넷에도 열려 있다) | taken <설명>
serve_use() {
	"$1" -e '
		const port = process.argv[1];
		let text = "";
		process.stdin.setEncoding("utf8").on("data", (s) => (text += s)).on("end", () => {
			const status = text.trim() === "" ? {} : JSON.parse(text);
			const tcp = (status.TCP ?? {})[port];
			const web = Object.entries(status.Web ?? {}).filter(([hostPort]) => hostPort.endsWith(":" + port));
			if (tcp === undefined && web.length === 0) return console.log("free");
			const handlers = web.length === 1 ? Object.entries(web[0][1].Handlers ?? {}) : [];
			const proxy = handlers.length === 1 && handlers[0][0] === "/" ? handlers[0][1].Proxy : undefined;
			const local = typeof proxy === "string" ? /^http:\/\/127\.0\.0\.1:(\d+)\/?$/.exec(proxy) : null;
			const funnel = Object.entries(status.AllowFunnel ?? {}).some(([hostPort, open]) => open && hostPort.endsWith(":" + port));
			if (tcp?.HTTPS === true && local !== null) return console.log((funnel ? "funnel" : "proxy") + " http://127.0.0.1:" + local[1]);
			console.log("taken " + JSON.stringify({ tcp, web: Object.fromEntries(web) }));
		});
	' "$2"
}

# `tailscale serve status --json` 에서 이 기기의 포트 $3 으로 이어지는 항목을 한 줄에 하나씩 낸다($1 은 쓸 node). 표준 입력으로
# 상태를 받는다. HTTPS 포트 $2 의 항목은 인터넷에 열렸을 때만 낸다. 백그라운드로 걸지 않은 serve 와 테일넷의 서비스도 본다.
# 답: tailnet <자리> | funnel <자리>(인터넷에도 열려 있다)
serve_links() {
	"$1" -e '
		const [own, port] = process.argv.slice(1);
		let text = "";
		process.stdin.setEncoding("utf8").on("data", (s) => (text += s)).on("end", () => {
			const status = text.trim() === "" ? {} : JSON.parse(text);
			// 같은 자리를 여러 꼴로 적을 수 있다(localhost, IPv6 로 적은 127.0.0.1). 프로토콜을 바꿔 끼워 주소로 읽고 견준다.
			// http 로 읽으면 80번 포트가 빈 값이 된다
			const hosts = ["localhost", "127.0.0.1", "0.0.0.0", "[::ffff:7f00:1]"];
			const here = (target) => {
				const address = "target://" + (target ?? "").replace(/^[a-z][a-z+]*:\/\//i, "");
				if (!URL.canParse(address)) return false;
				const url = new URL(address);
				return hosts.includes(url.hostname.toLowerCase()) && url.port === port;
			};
			const links = new Set();
			for (const config of [status, ...Object.values(status.Services ?? {}), ...Object.values(status.Foreground ?? {})]) {
				const open = (at) => Object.entries(config.AllowFunnel ?? {}).some(([hostPort, on]) => on && hostPort.endsWith(":" + at));
				const add = (kind, at) => links.add((open(at) ? "funnel " : "tailnet ") + kind + " 포트 " + at);
				for (const [at, tcp] of Object.entries(config.TCP ?? {})) if (here(tcp.TCPForward)) add("TCP", at);
				for (const [hostPort, site] of Object.entries(config.Web ?? {})) {
					const at = hostPort.slice(hostPort.lastIndexOf(":") + 1);
					if (config === status && at === own && !open(at)) continue;
					if (Object.values(site.Handlers ?? {}).some((handler) => here(handler.Proxy))) add("HTTPS", at);
				}
			}
			for (const link of links) console.log(link);
		});
	' "$2" "$3"
}
