#!/usr/bin/env bash
# 허브를 macOS 사용자 LaunchAgent 로 띄우고, 테일넷 전용 HTTPS 주소(Tailscale Serve)에 잇는다.
#
#   ops/macos/install.sh --name <이름> --port <포트> --https-port <포트> [--checkout <경로>] [--content <경로>]
#     [--sync-remote <원격 이름> [--media-store <경로>]] [--serve-sudo] [--dry-run]
#
# 하는 일의 차례는 ops/shared/install.sh 에, launchd 를 다루는 법은 platform.sh 에 있다.
set +ax
set -eu

# 관리자가 별도로 확인한 값이다. 빌드, 시스템 명령, 셸 추적에는 넘기지 않는다.
unset writer_hook_proof
writer_hook_proof=${HUB_WRITER_HOOK_PROOF-}
unset HUB_WRITER_HOOK_PROOF

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=platform.sh
. "$here/platform.sh"
# shellcheck source-path=SCRIPTDIR source=../shared/install.sh
. "$here/../shared/install.sh"
