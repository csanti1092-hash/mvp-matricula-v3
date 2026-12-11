# Runbook de implementación — MVP v3 Matrícula Digital (multinube)

2026-12-10 · Grupo 5 · Curso Arquitectura Multinube (UTEC)

## Qué es la v3 y cómo se implementa

La v3 es el MVP de la Plataforma de Matrícula Digital (Alternativa A) en un solo proyecto nuevo: reúne la v2 (consola por roles, pasarela realista, panel de la SAGA y métricas) con todas las correcciones del despliegue real, y el primer `terraform apply` ya no falla. Se publica en un repositorio nuevo, `mvp-matricula-v3`, y reutiliza el bootstrap existente (bucket de estado e identidades) cambiando solo el repositorio al que confía.

**Archivo:** `mvp-matricula-v3.zip` (su sha256 viene en `mvp-matricula-v3.zip.sha256`). Contiene `.devcontainer/` (instalador de herramientas), `.github/` (pipelines Terraform MVP, Pruebas de confirmación y CI), `infra/` (Terraform: raíz, módulos `aws`, `azure`, `gcp`, `bucket_s3_cli` y `bootstrap`), `servicios/` (core en AWS y Pagos en Azure), `web/` (consola), `pruebas/`, `contratos/` (CloudEvents), `docs/` (con este runbook), `README.md` y `CHANGELOG.md`.

| Fase | Dónde | Tiempo aprox. | Resultado |
| --- | --- | --- | --- |
| 0. Retirar la v2 | Codespace del repo anterior | 15 min | MVP v2 destruido; bootstrap y su `terraform.tfstate` conservados |
| 1. Repositorio v3 y Codespace | GitHub + Codespace | 15 min | Código v3 en `mvp-matricula-v3` y herramientas instaladas |
| 2. Sesiones | Codespace | 10 min | AWS Learner Lab, Azure, GCP y GitHub con sesión activa |
| 3. Bootstrap y secretos | Codespace | 10 min | Bootstrap apuntando al repo v3; 8 variables, 3 secretos y entorno `mvp` |
| 4. Plan local y despliegue | Codespace + Actions | 25 min | Unos 185 recursos, Pagos publicado, prueba de humo en verde |
| 5. Verificación | Navegador + Actions | 10 min | Consola probada por rol y pruebas de confirmación en verde |
| Destroy | Actions (+ Codespace) | 15 min | MVP eliminado; bootstrap conservado o eliminado |

**Variables de los comandos.** Defínelas en cada terminal nueva del Codespace (o agrégalas a `~/.bashrc`):

```bash
export GH_USER=csanti1092-hash
export REPO=mvp-matricula-v3
export PREFIJO=mat-csant92
export CUENTA_AWS=182698096164
export RG=rg-prg-arq-multinube
export GCP_PROJECT=utec-posgrado-01
```

Si prefieres conservar el nombre de repositorio anterior, cambia `REPO`; el resto del procedimiento es igual.

## Cuentas, permisos y decisiones

| Cuenta | Datos | Restricción | Solución en la v3 |
| --- | --- | --- | --- |
| AWS Academy Learner Lab | Cuenta `182698096164`, rol `voclabs`, US$50, `us-east-1` | Sin `iam:CreateRole` ni proveedor OIDC; credenciales temporales (~4 h) | Todo corre con `LabRole`; el pipeline usa 3 secretos que se renuevan en cada sesión |
| AWS Academy Learner Lab | — | SCP niega `s3:GetBucketObjectLockConfiguration` | Buckets creados con la AWS CLI (módulo `bucket_s3_cli`) |
| AWS Academy Learner Lab | — | Sin CloudFront, X-Ray ni Schemas | Consola servida por API Gateway en `/consola`; correlación con `correlationid` y `traceparent` |
| Azure | Suscripción `utec-posgrado-cc971200` (`dae9efe2-426a-42a6-bc31-f93b033c296f`), RG `rg-prg-arq-multinube` (eastus2), Owner del RG | No se pueden registrar apps en Entra ID | Identidad administrada `id-github-mat-csant92` con credenciales federadas |
| Azure | — | Cuota 0 para planes Y1 | Functions en Flex Consumption |
| Azure | — | Purgar Key Vaults exige permisos de suscripción | Sin purga al destruir; el vault se elimina solo en 7 días |
| Azure | — | El proveedor azurerm falla si el CORS de Flex cambia durante el apply | CORS aplicado después de crear la app (`terraform_data.cors_flex`) |
| GCP | Proyecto `utec-posgrado-01` (n.º `949052388233`) | Política de organización sin llaves JSON | Workload Identity Federation: pool `gh-matcsant92` (pipeline) y `aws-matcsant92` (Lambda exportadora) |
| GitHub | `csanti1092-hash/mvp-matricula-v3` | El token del Codespace no puede escribir secretos; el `sub` OIDC usa IDs inmutables | `unset GITHUB_TOKEN` + `gh auth login`; `github_sujeto_repo` en el bootstrap |

Nunca se suben a git: `infra/bootstrap/terraform.tfvars`, `*.tfstate`, `infra/entornos/backend.hcl`, logs ni reportes de preflight (ya están en `.gitignore`).

## Paso 0 · Retirar la v2 y conservar el bootstrap

La v3 usa el mismo bucket de estado que la v2. Destruir primero la v2 deja el estado vacío, así que la v3 se despliega desde cero. Se hace **en el Codespace del repositorio anterior** (`mvp-matricula`) y **antes** de tocar el bootstrap. Si nunca se desplegó la v2 o ya la destruiste, salta al paso 0.3.

### 0.1 Destruir el MVP v2

Renueva antes las credenciales de AWS (sección *Renovar credenciales*). Luego:

```bash
cd /workspaces/mvp-matricula && unset GITHUB_TOKEN
gh workflow run terraform.yml --ref main -f accion=destroy -f confirmar_destroy=destruir-mvp
sleep 10
RUN=$(gh run list --workflow=terraform.yml --limit 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN"
```

Si falla en la purga del Key Vault (`deletedVaults/purge/action … 403`), vuelve a lanzar el mismo comando y termina limpio.

### 0.2 Comprobar que solo queda el bootstrap

```bash
az resource list -g rg-prg-arq-multinube --query "[?contains(name,'csant92')].name" -o tsv     # id-github-mat-csant92
aws s3 ls | grep mat-csant92                                                                # mat-csant92-tfstate-182698096164
aws lambda list-functions --query "Functions[?starts_with(FunctionName,'mat-csant92')].FunctionName" --output text   # (vacío)
bq ls --project_id utec-posgrado-01 | grep mat_csant92                                       # (vacío)
```

### 0.3 Guardar el estado del bootstrap y apagar el repo anterior

Descarga `infra/bootstrap/terraform.tfstate` del Codespace anterior (clic derecho → **Download**). Sin él, el bootstrap de la v3 fallaría porque los recursos ya existen.

```bash
gh api -X PUT repos/csanti1092-hash/mvp-matricula/actions/permissions -F enabled=false
```

## Fase 1 · Repositorio v3 y Codespace

1. github.com → **New repository** → `mvp-matricula-v3`, **Private**, marcar **Add a README file** → **Create repository**.
2. **Code → Codespaces → Create codespace on main**.
3. Arrastra `mvp-matricula-v3.zip` a la raíz del repo en el explorador del Codespace y ejecuta:

```bash
export GH_USER=csanti1092-hash REPO=mvp-matricula-v3
cd /workspaces/$REPO
sha256sum mvp-matricula-v3.zip            # debe coincidir con mvp-matricula-v3.zip.sha256
unzip -q mvp-matricula-v3.zip -d /tmp/v3
cp -a /tmp/v3/mvp-matricula-v3/. .
rm -rf /tmp/v3 mvp-matricula-v3.zip
git add -A
git commit -m "MVP v3 Matrícula Digital multinube [skip ci]"
git push
```

4. Instala las herramientas (el Codespace se creó antes de que existiera `.devcontainer`):

```bash
bash .devcontainer/instalar-herramientas.sh
exec $SHELL -l
terraform version | head -1; aws --version; az version --query '"azure-cli"' -o tsv; gcloud --version | head -1; gh --version | head -1; node --version
```

5. Pruebas locales (opcional):

```bash
(cd servicios/core-aws && npm test)                           # 15 pruebas
(cd servicios/pagos-azure && node --test test/medio.test.js)  # 3 pruebas
cd web && python3 -m http.server 8000     # Ports → 8000 → añadir /?demo=1 · Ctrl+C para salir
```

## Fase 2 · Sesiones en las tres nubes y en GitHub

Las fases 2 a 5 se ejecutan en la misma terminal. En una terminal nueva, repite las variables, `unset GITHUB_TOKEN` y `export ARM_SUBSCRIPTION_ID=…`.

### 2.1 AWS Academy Learner Lab

Learner Lab → **Start Lab** → **AWS Details → AWS CLI: Show** → copia el bloque completo.

```bash
mkdir -p ~/.aws
code ~/.aws/credentials          # pega el bloque y guarda
printf '[default]\nregion = us-east-1\noutput = json\n' > ~/.aws/config
aws sts get-caller-identity --query Arn --output text
```

### 2.2 Azure

```bash
az login --use-device-code
az account set --subscription utec-posgrado-cc971200
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
az group show -n $RG --query location -o tsv     # eastus2
```

### 2.3 GCP

```bash
gcloud auth login --no-launch-browser
gcloud auth application-default login --no-launch-browser
gcloud config set project $GCP_PROJECT
gcloud auth application-default set-quota-project $GCP_PROJECT
```

### 2.4 GitHub

```bash
unset GITHUB_TOKEN
grep -q 'unset GITHUB_TOKEN' ~/.bashrc || echo 'unset GITHUB_TOKEN' >> ~/.bashrc
gh auth login -h github.com -p https -w
gh auth status                              # scopes: repo, workflow
gh repo set-default $GH_USER/$REPO
gh api -X PUT repos/$GH_USER/$REPO/actions/permissions -F enabled=false
```

## Fase 3 · Bootstrap, variables y secretos

| Nube | Recursos del bootstrap | Cambio al pasar a la v3 |
| --- | --- | --- |
| AWS | Bucket `mat-csant92-tfstate-182698096164`, versionado, cifrado KMS, bloqueo público | Ninguno |
| Azure | Identidad `id-github-mat-csant92`, credenciales `github-main`, `github-pr`, `github-mvp`, Contributor sobre el RG | Las 3 credenciales cambian de sujeto |
| GCP | Pool `gh-matcsant92` + cuenta `gh-matcsant92`; pool `aws-matcsant92` + cuenta `exp-matcsant92` | La condición del proveedor y el permiso pasan al repo v3 |

Sube el `terraform.tfstate` del paso 0.3 a `infra/bootstrap/` y ejecuta:

```bash
cd /workspaces/$REPO/infra/bootstrap
ls terraform.tfstate
cp terraform.tfvars.example terraform.tfvars
sed -i "s#<tu-usuario>/mvp-matricula-v3#$GH_USER/$REPO#" terraform.tfvars
OWNER_ID=$(gh api users/$GH_USER --jq .id)
REPO_ID=$(gh api repos/$GH_USER/$REPO --jq .id)
echo "github_sujeto_repo = \"repo:$GH_USER@$OWNER_ID/$REPO@$REPO_ID\"" >> terraform.tfvars
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
terraform init
terraform plan               # con el estado de la v2: ~3 cambios en Azure y 2 en GCP; sin estado: 23 a crear
terraform apply
terraform output -raw comandos_gh | bash
gh variable list             # 8 variables
```

Si el plan propone **crear** el bucket o las identidades cuando ya existen, falta el `terraform.tfstate`: no apliques. Después del apply, vuelve a descargar el `terraform.tfstate` actualizado.

Secretos y entorno:

```bash
cd /workspaces/$REPO
aws configure get aws_access_key_id     | gh secret set AWS_ACCESS_KEY_ID
aws configure get aws_secret_access_key | gh secret set AWS_SECRET_ACCESS_KEY
aws configure get aws_session_token     | gh secret set AWS_SESSION_TOKEN
gh api -X PUT repos/$GH_USER/$REPO/environments/mvp
```

## Fase 4 · Plan local y despliegue

```bash
cd /workspaces/$REPO/infra
cp entornos/backend.hcl.example entornos/backend.hcl
sed -i "s/<cuenta-aws>/$CUENTA_AWS/" entornos/backend.hcl
terraform init -backend-config=entornos/backend.hcl
terraform plan -var-file=entornos/mvp.tfvars -no-color 2>&1 | tee plan.log
grep -E "^Plan:" plan.log                     # ~185 to add con el estado vacío
```

No ejecutes `terraform apply` en local. Para desplegar (renueva antes las credenciales si pasaron más de 3 horas):

```bash
cd /workspaces/$REPO
gh api -X PUT repos/$GH_USER/$REPO/actions/permissions -F enabled=true -f allowed_actions=all
gh workflow run terraform.yml --ref main -f accion=apply
sleep 10
RUN=$(gh run list --workflow=terraform.yml --limit 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN"
gh run view "$RUN" --log-failed > fallo.log; tail -80 fallo.log      # solo si falla
```

Jobs: **plan** → **apply** (fija el CORS con `az rest` al final) → **desplegar-pagos** → **humo**.

## Fase 5 · Verificación y pruebas

```bash
cd /workspaces/$REPO/infra
terraform init -backend-config=entornos/backend.hcl -reconfigure >/dev/null
terraform output -raw consola_web; echo
cd .. && gh workflow run pruebas.yml --ref main -f prueba=analitica
gh workflow run pruebas.yml --ref main -f prueba=todas
```

En la consola: **Operaciones TI → Abrir campaña** → **Estudiante** (Ana Torres, *Bases de Datos*, pagar con `4111 1111 1111 1111`) → **Mesa de Ayuda** → **Exportar eventos a BigQuery**.

## Renovar credenciales de AWS Learner Lab

Learner Lab → **Start Lab** → **AWS Details → AWS CLI: Show** → copia el bloque.

```bash
code ~/.aws/credentials
unset GITHUB_TOKEN
aws sts get-caller-identity --query Arn --output text
aws configure get aws_access_key_id     | gh secret set AWS_ACCESS_KEY_ID
aws configure get aws_secret_access_key | gh secret set AWS_SECRET_ACCESS_KEY
aws configure get aws_session_token     | gh secret set AWS_SESSION_TOKEN
```

## Destroy

MVP (después de cada demo):

```bash
cd /workspaces/$REPO
gh workflow run terraform.yml --ref main -f accion=destroy -f confirmar_destroy=destruir-mvp
```

Bootstrap (solo al cerrar el proyecto, con su `terraform.tfstate`):

```bash
cd /workspaces/$REPO/infra/bootstrap
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
terraform init && terraform destroy
B=$PREFIJO-tfstate-$CUENTA_AWS
aws s3api delete-objects --bucket $B --delete "$(aws s3api list-object-versions --bucket $B \
  --query '{Objects: [Versions, DeleteMarkers][][].{Key: Key, VersionId: VersionId}}' --output json)"
aws s3 rb s3://$B
gh api -X PUT repos/$GH_USER/$REPO/actions/permissions -F enabled=false
```

GCP retiene los pools de Workload Identity borrados 30 días; para recrearlos antes: `gcloud iam workload-identity-pools undelete gh-matcsant92 --location=global` (y `aws-matcsant92`).

## Problemas conocidos

| Síntoma | Solución |
| --- | --- |
| `AADSTS700213 … repo:usuario@id/repo@id` | Recalcular `github_sujeto_repo` (fase 3) y aplicar el bootstrap |
| `google-github-actions/auth` con `unauthorized_client` | Aplicar el bootstrap con `github_repo` del repo v3 |
| El plan del bootstrap quiere crear recursos existentes | Falta `infra/bootstrap/terraform.tfstate` |
| `HTTP 403: Resource not accessible by integration` | `unset GITHUB_TOKEN` |
| `ExpiredToken` / `InvalidClientTokenId` | Renovar credenciales y secretos |
| `cors_flex` falla tras 5 reintentos | Lanzar otro `apply` (idempotente) |
| `Error acquiring the state lock` | Esperar o `terraform force-unlock <id>` |
| `terraform: command not found` | `bash .devcontainer/instalar-herramientas.sh && exec $SHELL -l` |

La versión completa y comentada de este runbook está en el documento compartido del proyecto.
