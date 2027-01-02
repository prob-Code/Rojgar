#!/usr/bin/env bash
# One-time setup on a fresh Oracle Cloud Always Free Ubuntu VM
# (Ampere A1, 2 OCPU / 12 GB, Hyderabad or Mumbai home region).
# Run as the ubuntu user:  bash deploy/oracle-setup.sh
set -euo pipefail

sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 git rclone openssl
sudo usermod -aG docker "$USER"

# Oracle Ubuntu images ship restrictive iptables; open HTTP/HTTPS.
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save || true

echo "Done. Log out and back in (docker group), then:"
echo "  cp .env.example .env   # fill secrets"
echo "  docker compose up -d --build"
echo "  curl https://\$API_DOMAIN/api/health/ready"
echo "Also open ports 80/443 in the Oracle Cloud security list for the VM subnet."
