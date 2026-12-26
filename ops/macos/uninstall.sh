#!/usr/bin/env bash
# install.sh 로 띄운 허브 서비스 하나를 걷는다.
#
#   ops/macos/uninstall.sh --name <이름> [--serve-sudo] [--dry-run]
#
# 하는 일의 차례는 ops/shared/uninstall.sh 에, launchd 를 다루는 법은 platform.sh 에 있다.
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
# shellcheck source-path=SCRIPTDIR source=platform.sh
. "$here/platform.sh"
# shellcheck source-path=SCRIPTDIR source=../shared/uninstall.sh
. "$here/../shared/uninstall.sh"
