#!/usr/bin/env bash
# Start or inspect the local Docker daemon used by the isolated sandbox.
# This is a manual recovery helper. It does not install a boot service.
set -u

LOG_FILE="${TEJAURA_DOCKER_LOG:-/tmp/tejaura-dockerd.log}"
IMAGE="${TEJAURA_SANDBOX_IMAGE:-node:22-alpine}"

as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    sudo "$@"
  else
    "$@"
  fi
}

docker_available() {
  docker info >/dev/null 2>&1 || as_root docker info >/dev/null 2>&1
}

docker_cmd() {
  if docker info >/dev/null 2>&1; then
    docker "$@"
  else
    as_root docker "$@"
  fi
}

status() {
  if ! docker_available; then
    echo "Docker daemon: unavailable"
    return 1
  fi
  echo "Docker daemon: available"
  docker_cmd version --format 'Server: {{.Server.Version}}' 2>/dev/null || true
  if docker info >/dev/null 2>&1; then
    echo "Direct access: yes"
  else
    echo "Direct access: no (start a new login session or run: sg docker -c '<command>')"
  fi
  if docker_cmd image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "Sandbox image: present ($IMAGE)"
  else
    echo "Sandbox image: missing ($IMAGE)"
    return 1
  fi
  return 0
}

access() {
  if docker info >/dev/null 2>&1; then
    echo "Direct Docker access: yes"
    return 0
  fi
  echo "Direct Docker access: no" >&2
  echo "The sandbox adapter runs 'docker' without sudo. Start a new login session or run:" >&2
  echo "  sg docker -c '<command>'" >&2
  return 1
}

start() {
  if status; then
    return 0
  fi

  echo "Starting Docker daemon..."
  if command -v systemctl >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1; then
    as_root systemctl start docker >/dev/null 2>&1 || true
  fi

  if ! docker_available; then
    if [ "$(id -u)" -ne 0 ] && ! (command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1); then
      echo "Cannot start dockerd without root or passwordless sudo." >&2
      return 1
    fi
    as_root sh -c "nohup dockerd >'$LOG_FILE' 2>&1 &"
  fi

  for _ in $(seq 1 30); do
    if docker_available; then
      break
    fi
    sleep 1
  done

  if ! status; then
    echo "Docker did not become ready. See $LOG_FILE." >&2
    return 1
  fi
  return 0
}

case "${1:-status}" in
  status)
    status
    ;;
  start)
    start
    ;;
  ensure)
    if status; then
      exit 0
    fi
    start
    ;;
  access)
    access
    ;;
  *)
    echo "Usage: $0 {status|start|ensure|access}" >&2
    exit 2
    ;;
esac
