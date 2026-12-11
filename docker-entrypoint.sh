#!/bin/sh
# Railway y otros alojamientos montan el disco persistente como root. Se ajusta su propietario
# y la aplicación se ejecuta después como el usuario sin privilegios "node".
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R node:node "${DATA_DIR:-/data}"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
