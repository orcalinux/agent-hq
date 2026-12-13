#!/usr/bin/env bash
# Installs a built Linux package in a clean container, verifies shared libraries, man pages, live native
# node-pty execution, server health, and served UI. Supports native runs and cross-arch QEMU emulation.
#
#   scripts/test-clean-install.sh debian:13 /path/Agent-HQ-x.y.z-linux-amd64.deb
#   scripts/test-clean-install.sh debian:13 /path/Agent-HQ-x.y.z-linux-arm64.deb
#   scripts/test-clean-install.sh ubuntu:24.04 /path/Agent-HQ-x.y.z-linux-amd64.deb
#   scripts/test-clean-install.sh fedora:42 /path/Agent-HQ-x.y.z-linux-x86_64.rpm
set -euo pipefail

image="${1:?image, for example debian:13}"
package="$(realpath "${2:?path to the .deb or .rpm}")"
file="$(basename "$package")"
platform="${3:-}"

if [ -z "$platform" ]; then
  case "$file" in
    *arm64*|*aarch64*) platform="linux/arm64" ;;
    *) platform="linux/amd64" ;;
  esac
fi

case "$platform" in
  linux/arm64)
    expected_uname="aarch64"
    node_arch="arm64"
    binfmt_name="qemu-aarch64"
    binfmt_arch="arm64"
    ;;
  linux/amd64)
    expected_uname="x86_64"
    node_arch="x64"
    binfmt_name="qemu-x86_64"
    binfmt_arch="amd64"
    ;;
  *)
    echo "Unsupported container platform: $platform" >&2
    exit 2
    ;;
esac

host_uname="$(uname -m)"
emulated=0
if [ "$host_uname" != "$expected_uname" ]; then
  emulated=1
  binfmt_file="/proc/sys/fs/binfmt_misc/${binfmt_name}"
  if [ ! -f "$binfmt_file" ] || ! grep -q "enabled" "$binfmt_file"; then
    echo "Installing QEMU binfmt handler for ${platform} (${binfmt_arch})..."
    docker run --privileged --rm tonistiigi/binfmt --install "$binfmt_arch" >/dev/null
  fi
fi

docker run --rm --platform "$platform" -v "$package:/pkg/$file:ro" "$image" bash -c '
  set -euo pipefail
  file="'"$file"'"
  expected_uname="'"$expected_uname"'"
  node_arch="'"$node_arch"'"
  emulated="'"$emulated"'"
  actual_uname="$(uname -m)"
  if [ "$actual_uname" != "$expected_uname" ]; then
    echo "FAIL: container arch mismatch (got $actual_uname, expected $expected_uname)"
    exit 1
  fi
  echo "container arch: $actual_uname (platform '"$platform"', emulated=$emulated)"
  now() { date +%s; }
  start=$(now)
  case "$file" in
    *.deb)
      export DEBIAN_FRONTEND=noninteractive
      apt-get update -qq >/dev/null
      if [ "$emulated" = "1" ]; then
        apt-get install -y -qq curl >/dev/null
      else
        apt-get install -y -qq xvfb curl >/dev/null
      fi
      apt-get install -y -qq "/pkg/$file" >/dev/null ;;
    *.rpm)
      if [ "$emulated" = "1" ]; then
        dnf install -y -q curl "/pkg/$file" >/dev/null
      else
        dnf install -y -q xorg-x11-server-Xvfb curl "/pkg/$file" >/dev/null
      fi ;;
  esac
  installed=$(now)
  echo "install: $((installed - start))s"
  bin=$(command -v agent-hq || true)
  if [ -z "$bin" ]; then echo "FAIL: no agent-hq command on PATH after install"; exit 1; fi
  pty_node="/opt/Agent HQ/resources/app.asar.unpacked/node_modules/@lydell/node-pty-linux-${node_arch}/prebuilds/linux-${node_arch}/pty.node"
  if [ ! -f "$pty_node" ]; then
    echo "FAIL: missing node-pty native prebuild at $pty_node"
    exit 1
  fi
  test -s /usr/share/man/man1/agent-hq.1.gz || { echo "FAIL: missing compressed man page"; exit 1; }
  if command -v man >/dev/null 2>&1; then
    man -w agent-hq >/dev/null || { echo "FAIL: man -w agent-hq failed"; exit 1; }
  fi
  missing=$(ldd "$(readlink -f "$bin")" 2>/dev/null | grep "not found" || true)
  if [ -n "$missing" ]; then echo "FAIL: missing libraries"; echo "$missing"; exit 1; fi
  version_out="$("$bin" --no-sandbox --version)"
  case "$version_out" in
    "agent-hq "*) echo "version: $version_out" ;;
    *) echo "FAIL: unexpected --version output: $version_out"; exit 1 ;;
  esac
  ELECTRON_RUN_AS_NODE=1 EXPECTED_UNAME="$expected_uname" "/opt/Agent HQ/agent-hq" -e "
    const pty = require(\"/opt/Agent HQ/resources/app.asar.unpacked/node_modules/@lydell/node-pty\");
    const expected = process.env.EXPECTED_UNAME;
    let out = \"\";
    const term = pty.spawn(\"/bin/sh\", [\"-c\", \"uname -m\"], { cols: 80, rows: 24 });
    const timer = setTimeout(() => { console.error(\"pty timeout\", out); process.exit(1); }, 30000);
    term.onData((chunk) => { out += chunk; });
    term.onExit(() => {
      clearTimeout(timer);
      if (!out.includes(expected)) {
        console.error(\"pty mismatch\", { expected, out });
        process.exit(1);
      }
      console.log(\"pty spawn:\", out.trim());
      process.exit(0);
    });
  "
  export HOME=/tmp/home XDG_CONFIG_HOME=/tmp/home/.config
  mkdir -p "$HOME"
  if [ "$emulated" = "1" ]; then
    ELECTRON_RUN_AS_NODE=1 AGENT_HQ_WORKSPACE="$HOME" "/opt/Agent HQ/agent-hq" "/opt/Agent HQ/resources/app.asar/dist-electron/server.cjs" --port 47821 >/tmp/app.log 2>&1 &
  else
    xvfb-run -a "$bin" --no-sandbox --disable-gpu >/tmp/app.log 2>&1 &
  fi
  app_pid=$!
  for i in $(seq 1 180); do
    if curl -fs http://127.0.0.1:47821/api/health >/dev/null 2>&1; then
      echo "server up: $(( $(now) - installed ))s after launch"
      curl -fs http://127.0.0.1:47821/ | grep -q "<div id=\"root\"" && echo "UI served: yes" || { echo "FAIL: UI not served"; kill "$app_pid" 2>/dev/null || true; exit 1; }
      kill "$app_pid" 2>/dev/null || true
      echo "PASS"
      exit 0
    fi
    sleep 1
  done
  echo "FAIL: server did not answer within 180s"
  kill "$app_pid" 2>/dev/null || true
  tail -40 /tmp/app.log || true
  exit 1
'
