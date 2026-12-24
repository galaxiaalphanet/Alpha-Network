#!/bin/bash
# Starts the node the only right way: through its system service.
set -euo pipefail
systemctl start alphanode
systemctl --no-pager status alphanode | head -5
