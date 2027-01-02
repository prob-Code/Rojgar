#!/usr/bin/env bash
# One-time setup for the Google Cloud free VM (e2-micro, Ubuntu 24.04).
# Run inside the VM (GCP Console -> VM instances -> SSH):
#   bash deploy/gcp-setup.sh
set -euo pipefail

echo "==> Adding 2 GB swap (safety net for 1 GB RAM)"
if [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
else
  echo "swapfile already exists, skipping"
fi
free -h

echo "==> Installing Docker, Compose plugin and git"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update -y
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"

echo "==> Done. Log out and SSH in again so docker group applies, then:"
echo "    cd ~/Rojgar && docker compose -f docker-compose.gcp.yml up -d --build"
