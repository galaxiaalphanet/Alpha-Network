#!/bin/bash
# Stops the node through its system service, which shuts it down cleanly.
set -euo pipefail
systemctl stop alphanode
echo "The node has stopped. Start it again with: systemctl start alphanode"
