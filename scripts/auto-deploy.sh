#!/bin/bash
# Only deploy website - do not touch services
CONTAINER_NAME="${ALPHA_CONTAINER_NAME:-alpha-node}"
WEB_ROOT="${ALPHA_WEB_ROOT:-/var/www/alphanetx}"
docker cp "${CONTAINER_NAME}:${WEB_ROOT}/index.html" "${WEB_ROOT}/index.html" 2>/dev/null
echo "$(date): website deployed" >> "${ALPHA_DEPLOY_LOG:-/var/log/auto-deploy.log}"
