#!/usr/bin/env bash
# Instala en un Codespace (o Ubuntu/Debian) las herramientas del MVP cuando el devcontainer no se aplicó:
# Terraform, AWS CLI v2, Azure CLI, Google Cloud CLI, jq, zip y las dependencias npm de los servicios.
# Es idempotente: lo que ya está instalado se omite.
#   bash scripts/instalar-herramientas.sh
set -euo pipefail

tiene() { command -v "$1" >/dev/null 2>&1; }
paso() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }

paso "Paquetes base"
sudo apt-get update -y -qq
sudo apt-get install -y -qq curl gnupg lsb-release ca-certificates jq zip unzip apt-transport-https >/dev/null

if ! tiene terraform; then
  paso "Terraform (repositorio oficial de HashiCorp)"
  curl -fsSL https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor --yes -o /usr/share/keyrings/hashicorp-archive-keyring.gpg
  echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" \
    | sudo tee /etc/apt/sources.list.d/hashicorp.list >/dev/null
  sudo apt-get update -y -qq && sudo apt-get install -y -qq terraform >/dev/null
fi

if ! tiene aws || ! aws --version 2>&1 | grep -q "aws-cli/2"; then
  paso "AWS CLI v2"
  ARQ=$(uname -m); [ "$ARQ" = "aarch64" ] || ARQ="x86_64"
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-${ARQ}.zip" -o /tmp/awscliv2.zip
  rm -rf /tmp/aws && unzip -q /tmp/awscliv2.zip -d /tmp && sudo /tmp/aws/install --update >/dev/null
fi

if ! tiene az; then
  paso "Azure CLI"
  curl -fsSL https://aka.ms/InstallAzureCLIDeb | sudo bash >/dev/null
fi

if ! tiene gcloud; then
  paso "Google Cloud CLI (incluye bq)"
  curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg | sudo gpg --dearmor --yes -o /usr/share/keyrings/cloud.google.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloud.google.gpg] https://packages.cloud.google.com/apt cloud-sdk main" \
    | sudo tee /etc/apt/sources.list.d/google-cloud-sdk.list >/dev/null
  sudo apt-get update -y -qq && sudo apt-get install -y -qq google-cloud-cli >/dev/null
fi

if ! tiene node || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  paso "Node.js 22"
  if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" && nvm install 22 >/dev/null && nvm alias default 22 >/dev/null
  else
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null && sudo apt-get install -y -qq nodejs >/dev/null
  fi
fi

paso "Dependencias npm de los servicios"
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
(cd "$RAIZ/servicios/core-aws" && npm ci --no-audit --no-fund --silent)
(cd "$RAIZ/servicios/pagos-azure" && npm ci --no-audit --no-fund --silent)

paso "Versiones instaladas"
terraform version | head -1
node --version
aws --version
az version --query '"azure-cli"' -o tsv | sed 's/^/azure-cli /'
gcloud --version | head -1
gh --version | head -1
echo
echo "Listo. Sigue con el paso 3 de docs/despliegue-paso-a-paso.md (iniciar sesión en las nubes)."
