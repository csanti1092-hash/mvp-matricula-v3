<!-- Runbook vigente (v4: AWS nueva + Azure y GCP de UTEC; login, carrito y horario). Copia del documento compartido del proyecto. La guía para AWS Academy Learner Lab está en runbook-v3-learner-lab.md -->

# Runbook — MVP v4 con cuenta de AWS propia (desde cero)

Dec 10, 2026 · @chris

## Resumen

Este runbook despliega desde cero el MVP v4 de la Plataforma de Matrícula Digital (Alternativa A), con:

- **AWS:** una cuenta **nueva y propia, con administrador** (core serverless: API, SAGA, cupos, eventos).
- **Azure:** la misma suscripción de UTEC de antes, con sus restricciones (Pagos en Functions).
- **GCP:** el mismo proyecto `utec-posgrado-01`, con sus restricciones (analítica en BigQuery).
- **GitHub:** un repositorio nuevo, `mvp-matricula-v3`, operado desde un Codespace.

El proyecto anterior (repo `mvp-matricula`, prefijo `mat-csant92`, cuenta de AWS Academy) ya está destruido; el detalle está en el anexo. El código es `mvp-matricula-v4.zip`, que reemplaza a todos los zip anteriores (incluido el v3.1).

### Novedades de la v4

| Funcionalidad | Cómo funciona |
| --- | --- |
| Login por alumno | Amazon Cognito: cada alumno entra con su código y contraseña; Operaciones TI (`operador`) y Mesa de Ayuda (`mesa`) con su usuario. API Gateway valida el JWT y cada Lambda autoriza por grupo: un alumno solo ve y opera su propia matrícula |
| Varios cursos, un solo pago | Carrito de hasta 6 cursos; una SAGA reserva un cupo por curso y Azure emite **una boleta** con el detalle |
| Matrícula parcial | Se excluyen, con su motivo, los cursos sin requisitos, sin cupo o cruzados con lo ya matriculado; si un curso se queda sin cupo al reservar, se reserva el resto y la boleta se recalcula; si el Sistema Académico rechaza alguno, se devuelve solo ese monto |
| Horario semanal y cruces | Grilla Lun–Sáb del carrito y de lo ya matriculado; los cruces y dos secciones del mismo curso se bloquean en la App y el backend los vuelve a validar |

La oferta trae dos secciones nuevas para la demo de cruces: `CLD-320-A` (jueves 20:00-23:00, se cruza con `BDD-201-A`) y `ETI-100-V`.

### ¿La v4 reemplaza al repositorio `mvp-matricula`?

No lo sobrescribe: la v4 vive en un **repositorio nuevo**, `mvp-matricula-v3`. El repo `mvp-matricula` queda como historial de la v1 y la v2 (sus recursos ya no existen y sus Actions están desactivadas); se recomienda archivarlo en **Settings → General → Archive this repository** para que sea de solo lectura. Un repo nuevo evita mezclar el código, las variables y los secretos de AWS Academy con los de la cuenta nueva.

### Fases

| Fase | Tiempo aprox. | Resultado |
| --- | --- | --- |
| 1. Preparar la cuenta de AWS | 15 min | MFA en root, usuario `admin-terraform` con llaves, alertas de costo |
| 2. Repositorio y Codespace | 15 min | Código v3.1 en `mvp-matricula-v3` y herramientas instaladas |
| 3. Sesiones | 10 min | AWS (cuenta nueva), Azure, GCP y GitHub con sesión activa |
| 4. Bootstrap | 10 min | Bucket de estado, rol OIDC de AWS, identidades de Azure y GCP, 9 variables en GitHub |
| 5. Plan local y despliegue | 25 min | Más de 200 recursos (incluido Cognito), Pagos publicado, prueba de humo con dos cursos en verde |
| 6. Verificación | 15 min | Login por usuario, carrito y horario, pruebas de confirmación y BigQuery |
| Destroy | 15 min | MVP eliminado después de cada demo |

### Variables de los comandos

Defínelas en cada terminal nueva del Codespace (`CUENTA_AWS` se completa en la fase 3):

```bash
export GH_USER=csanti1092-hash
export REPO=mvp-matricula-v3
export PREFIJO=mat-csant93
export RG=rg-prg-arq-multinube
export GCP_PROJECT=utec-posgrado-01
```

## Cuentas, limitaciones y cómo las resuelve la v4

Azure y GCP mantienen las restricciones encontradas en los despliegues anteriores; la v4 ya trae resuelta cada una. La cuenta de AWS es la única que cambia.

### AWS — cuenta nueva con administrador

| Aspecto | Antes (AWS Academy) | Ahora (cuenta propia) |
| --- | --- | --- |
| Acceso del pipeline | 3 secretos con credenciales que caducaban cada \~4 h | OIDC: rol `mat-csant93-github-actions` (PowerUserAccess + IAM acotado a `mat-csant93-*`), sin llaves ni secretos |
| Roles de las Lambdas | `LabRole` compartido | 24 roles de mínimo privilegio, uno por función (`mat-csant93-fn-*`), más los de SAGA, Scheduler, Firehose, EventBridge y consola |
| Buckets S3 | SCP bloqueaba `GetBucketObjectLockConfiguration`; se crean con la AWS CLI | Sin SCP; el módulo `bucket_s3_cli` se mantiene porque funciona igual |
| CloudFront, X-Ray, Schemas | Prohibidos | Permitidos, pero siguen desactivados en `mvp.tfvars` (no probados); la consola se sirve en `<api>/consola/index.html` |
| Federación AWS → GCP | Rol `LabRole` | Rol `mat-csant93-fn-exportador-bigquery` |
| Costos | Crédito de US$50 | Cargos reales: presupuesto de US$20 con alerta al 80 %; `modo_campana = false` (la concurrencia aprovisionada cuesta \~US$43/mes) |

**Sin probar en un despliegue real:** el acceso OIDC a AWS y los roles por función. Están en el código desde la v1 y se revisaron, pero en AWS Academy todo corría con `LabRole`. La fase 6.3 revisa los logs por `AccessDenied`.

### Credenciales de AWS: cuáles hay y para qué sirve cada una

En la cuenta nueva intervienen cuatro identidades de AWS, pero **solo una tiene llaves que tú manejas**: el usuario `admin-terraform`. Todo lo demás usa credenciales temporales que AWS entrega solo.

| Identidad | Para qué se usa | Quién la usa | Credencial | Dónde se guarda | Cuánto dura |
| --- | --- | --- | --- | --- | --- |
| Usuario **root** (el correo con que abriste la cuenta) | Facturación, cerrar la cuenta y emergencias | Solo tú, en la consola web | Contraseña + MFA | En tu gestor de contraseñas; **nunca** en el Codespace | Permanente |
| Usuario IAM **`admin-terraform`** | Bootstrap (fase 4), plan local (5.1), verificación (fase 6) y destroy del bootstrap | La AWS CLI y Terraform en tu Codespace | **Access key ID** (`AKIA…`, 20 caracteres) + **Secret access key** (40 caracteres) | `~/.aws/credentials` del Codespace y el `.csv` descargado, fuera del repositorio | Hasta que la desactives o la borres |
| Rol **`mat-csant93-github-actions`** | Plan, apply, destroy y pruebas en GitHub Actions | El pipeline, por OIDC | Credenciales temporales que AWS STS entrega en cada job | En ningún lado: solo la variable `AWS_ROLE_ARN` (no es secreta) | 1 hora por job |
| Roles **`mat-csant93-fn-*`**, `-saga`, `-scheduler`, `-firehose-*` | Que cada Lambda y servicio acceda solo a lo suyo | Lambda, Step Functions, Scheduler y Firehose | Temporales, automáticas | En ningún lado | Se renuevan solas |

Los usuarios de Cognito (`20231001`, `operador`, `mesa`…) **no son credenciales de AWS**: solo sirven para entrar a la consola web del MVP y no dan acceso a la consola de AWS ni a la CLI.

**Qué cambia respecto de AWS Academy:**

- No hay `aws_session_token` ni credenciales que caducan cada 4 horas: las llaves de `admin-terraform` funcionan hasta que tú las desactives.
- Ya no se copian llaves a GitHub: **no crees** los secretos `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` ni `AWS_SESSION_TOKEN` en el repositorio nuevo. El pipeline entra con el rol OIDC.
- El archivo `~/.aws/credentials` tiene solo dos líneas de llave (sin token). Si conserva un bloque de AWS Academy, la fase 3.1 lo borra.

**Reglas de seguridad para las llaves de `admin-terraform`:**

1. Nunca las pegues en el repositorio, en un `.tfvars`, en un chat ni en una captura de pantalla de la exposición.
2. Mantén una sola llave activa. Guarda el `.csv` fuera del repositorio (por ejemplo, en tu gestor de contraseñas) y bórralo de Descargas.
3. Si crees que se filtró: **IAM → Users → admin-terraform → Security credentials → Actions → Deactivate** y luego **Delete**; crea otra llave y repite `aws configure` (fase 3.1). El pipeline no se ve afectado porque no la usa.
4. Tras la verificación, desactívala; vuelve a activarla solo para el destroy del bootstrap o un nuevo bootstrap. Al cerrar el proyecto, bórrala.

**Comandos útiles:**

```bash
aws sts get-caller-identity                        # con qué identidad y en qué cuenta estás trabajando
aws configure list                                 # de dónde salen las credenciales (archivo, variables de entorno)
aws iam list-access-keys --user-name admin-terraform --query 'AccessKeyMetadata[].[AccessKeyId,Status,CreateDate]' --output table
```

### Azure — suscripción de UTEC (sin cambios)

Suscripción `utec-posgrado-cc971200` (`dae9efe2-426a-42a6-bc31-f93b033c296f`), grupo `rg-prg-arq-multinube` (eastus2), con Owner y Contributor **solo sobre el grupo de recursos**.

| Limitación | Solución en la v3.1 |
| --- | --- |
| El tenant no permite registrar aplicaciones en Entra ID | Identidad administrada `id-github-mat-csant93` con 3 credenciales federadas (main, pull request, entorno `mvp`) |
| Sin permisos a nivel de suscripción | Todo se crea dentro de `rg-prg-arq-multinube`; proveedores ya registrados (`azure_registrar_proveedores = "none"`) |
| Cuota 0 para el plan Consumption Y1 | Functions en **Flex Consumption** (FC1), `azure_plan_funciones = "flex"` |
| Purgar Key Vaults exige permisos de suscripción | Sin purga al destruir: el vault queda en borrado temporal 7 días. Si el destroy falla con 403 al purgar, se relanza |
| El proveedor azurerm falla si el CORS de Flex cambia durante el apply | El CORS se fija después de crear la app (`terraform_data.cors_flex` con `az rest`, 5 reintentos) |
| El Key Vault registra como administrador a quien aplica | **Nunca** `terraform apply` del MVP en local; solo el pipeline |
| Los disparadores de Flex (timer y Service Bus) a veces no arrancan tras el despliegue | Si la boleta sale `undefined` y la matrícula termina VENCIDA: `az functionapp restart` (ver *Problemas conocidos*) |

### GCP — proyecto `utec-posgrado-01` (sin cambios)

| Limitación | Solución en la v3.1 |
| --- | --- |
| La organización prohíbe llaves JSON de cuentas de servicio | Workload Identity Federation: pool `gh-matcsant93` (pipeline) y `aws-matcsant93` (Lambda exportadora) |
| La cuenta del pipeline no puede habilitar APIs | Las APIs de BigQuery, Data Transfer, IAM y STS ya están habilitadas: `habilitar_apis_gcp = false` |
| Los pools borrados quedan 30 días en borrado temporal y su ID no se reutiliza | Prefijo nuevo: `mat-csant93` (los del 92 se borraron el 2026-12-10) |
| BigQuery Data Transfer desde S3 exige llaves de AWS | Desactivado (`habilitar_transfer_s3 = false`); la Lambda exportadora carga S3 → BigQuery por WIF |
| — | La consulta programada de conciliación diaria sí está permitida (`habilitar_consulta_programada = true`) |

### GitHub y Codespace

| Limitación | Solución |
| --- | --- |
| El `GITHUB_TOKEN` del Codespace no puede escribir variables ni secretos | `unset GITHUB_TOKEN` + `gh auth login` |
| El `sub` del token OIDC usa IDs inmutables (`repo:usuario@id/repo@id:…`) | Variable `github_sujeto_repo` del bootstrap, calculada con `gh api` |
| Un push a `main` lanzaría el pipeline antes de tiempo | Actions desactivadas hasta la fase 5; commits con `[skip ci]` |

Nunca se suben a git: `infra/bootstrap/terraform.tfvars`, `*.tfstate`, `infra/entornos/backend.hcl`, logs ni reportes de preflight (ya están en `.gitignore`). Las llaves de AWS solo viven en `~/.aws/credentials` del Codespace.

## Fase 1 · Preparar la cuenta de AWS

En la consola web de AWS (https://console.aws.amazon.com), región **us-east-1 (N. Virginia)**. Las llaves que crees aquí solo las usa tu Codespace (bootstrap, verificación y destroy del bootstrap); el pipeline entra por OIDC, sin llaves.

1. **MFA en el usuario root:** menú de la cuenta (arriba a la derecha) → **Security credentials** → **Assign MFA device** → **Authenticator app** → escanea el código QR con Google Authenticator o Microsoft Authenticator e ingresa dos códigos seguidos. Desde aquí, usa el root solo para facturación.
2. **Usuario administrador para la CLI:** **IAM → Users → Create user** → nombre `admin-terraform` → **deja sin marcar** «Provide user access to the AWS Management Console» (este usuario no entra a la consola web, solo a la CLI) → **Next** → **Attach policies directly** → busca y marca `AdministratorAccess` → **Next** → **Create user**.
3. **Llaves de acceso:** abre `admin-terraform` → pestaña **Security credentials** → sección **Access keys** → **Create access key** → caso de uso **Command Line Interface (CLI)** → marca la casilla de confirmación → **Next** → descripción opcional `codespace-mvp` → **Create access key** → **Download .csv file**. El `.csv` trae dos valores: **Access key ID** (empieza con `AKIA`) y **Secret access key**. La secreta se muestra **una sola vez**: si la pierdes, crea otra llave y borra la anterior.
4. **Alertas de costo:** **Billing and Cost Management → Billing preferences** → activa **Receive AWS Free Tier alerts** con tu correo. En la fase 4.3 se añade el presupuesto mensual (`email_alertas`).

Cuando termines la verificación (fase 6), puedes **desactivar** estas llaves en IAM y reactivarlas solo para un destroy del bootstrap o un nuevo bootstrap.

## Fase 2 · Repositorio en GitHub y Codespace

1. github.com → **New repository** → `mvp-matricula-v3`, **Private**, marca **Add a README file** → **Create repository**. El nombre del repositorio se mantiene aunque el código sea v4. Si ya lo creaste antes (sin desplegar), úsalo: el paso 3 reemplaza su contenido.
2. En el repositorio: **Code → Codespaces → Create codespace on main**. No reutilices el Codespace de `mvp-matricula`: tiene credenciales de AWS Academy y otro estado.
3. Arrastra `mvp-matricula-v4.zip` a la raíz del repo en el explorador del Codespace y ejecuta:

```bash
export GH_USER=csanti1092-hash REPO=mvp-matricula-v3
cd /workspaces/$REPO
sha256sum mvp-matricula-v4.zip           # compara con mvp-matricula-v4.zip.sha256
unzip -q mvp-matricula-v4.zip -d /tmp/v4
cp -a /tmp/v4/mvp-matricula-v4/. .
rm -rf /tmp/v4 mvp-matricula-v4.zip
grep -E '^estudiante_id|^aws_rol_existente_nombre|^habilitar_login' infra/entornos/mvp.tfvars   # "93", "" y true
git add -A
git commit -m "MVP v4 Matrícula Digital multinube: login, carrito y horario [skip ci]"
git push
```

4. Instala las herramientas (Terraform 1.13, AWS CLI, Azure CLI, gcloud/bq, gh, Node):

```bash
bash .devcontainer/instalar-herramientas.sh
exec $SHELL -l
terraform version | head -1; aws --version; az version --query '"azure-cli"' -o tsv
gcloud --version | head -1; gh --version | head -1; node --version
```

5. Pruebas locales (opcional):

```bash
(cd servicios/core-aws && npm ci && npm test)                  # 15 pruebas
(cd servicios/pagos-azure && npm ci && node --test test/medio.test.js)   # 3 pruebas
```

## Fase 3 · Sesiones en AWS, Azure, GCP y GitHub

Las fases 3 a 6 se ejecutan en la misma terminal. En una terminal nueva, repite las variables del resumen, `unset GITHUB_TOKEN`, `export CUENTA_AWS=…` y `export ARM_SUBSCRIPTION_ID=…`.

### 3.1 AWS (cuenta nueva)

Con el `.csv` de `admin-terraform` abierto (fase 1). `aws configure` pregunta cuatro datos y los guarda en `~/.aws/credentials` y `~/.aws/config` del Codespace; quedan ahí aunque detengas o reinicies el Codespace, y se pierden solo si lo borras.

| Pregunta de `aws configure` | Qué escribir |
| --- | --- |
| `AWS Access Key ID` | El **Access key ID** del `.csv` (`AKIA…`) |
| `AWS Secret Access Key` | El **Secret access key** del `.csv` (no se ve mientras lo pegas) |
| `Default region name` | `us-east-1` |
| `Default output format` | `json` |

El primer comando borra cualquier bloque anterior de AWS Academy (que incluía `aws_session_token`) para que no se mezclen las cuentas:

```bash
rm -f ~/.aws/credentials
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE   # las variables de entorno tienen prioridad sobre el archivo
aws configure
aws configure list                                         # access_key y secret_key: shared-credentials-file
aws sts get-caller-identity --query Arn --output text     # arn:aws:iam::<cuenta>:user/admin-terraform
export CUENTA_AWS=$(aws sts get-caller-identity --query Account --output text)
echo $CUENTA_AWS                                           # 12 dígitos; no debe ser 182698096164 (AWS Academy)
aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[].Arn" --output text
# si aparece …/token.actions.githubusercontent.com, en la fase 4 pon aws_oidc_ya_existe = true
```

| Si `get-caller-identity` responde… | Causa y solución |
| --- | --- |
| `InvalidClientTokenId` | El Access key ID está mal copiado, la llave fue borrada o está inactiva: revisa en IAM y repite `aws configure` |
| `SignatureDoesNotMatch` | El Secret access key está mal copiado (espacio de más o caracteres cortados): repite `aws configure` |
| `ExpiredToken` | Quedó un `aws_session_token` de AWS Academy en el archivo o en una variable: ejecuta otra vez los dos primeros comandos |
| `assumed-role/voclabs/…` o la cuenta `182698096164` | Sigues con credenciales de AWS Academy: mismo arreglo que la fila anterior |
| `Unable to locate credentials` | No se guardó nada: ejecuta `aws configure` |

### 3.2 Azure (misma suscripción)

```bash
az login --use-device-code
az account set --subscription utec-posgrado-cc971200
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)    # dae9efe2-…
az group show -n $RG --query location -o tsv                       # eastus2
az identity list -g $RG --query "[].name" -o tsv                   # sin id-github-mat-csant92
```

### 3.3 GCP (mismo proyecto)

```bash
gcloud auth login --no-launch-browser
gcloud auth application-default login --no-launch-browser
gcloud config set project $GCP_PROJECT
gcloud auth application-default set-quota-project $GCP_PROJECT
gcloud iam workload-identity-pools list --location=global --format="value(name)" | grep csant93   # (vacío)
```

### 3.4 GitHub

```bash
unset GITHUB_TOKEN
grep -q 'unset GITHUB_TOKEN' ~/.bashrc || echo 'unset GITHUB_TOKEN' >> ~/.bashrc
gh auth login -h github.com -p https -w
gh auth status                    # scopes: repo, workflow
gh repo set-default $GH_USER/$REPO
gh api -X PUT repos/$GH_USER/$REPO/actions/permissions -F enabled=false    # hasta la fase 5
```

## Fase 4 · Bootstrap y variables

El bootstrap se aplica en local con tus sesiones personales y guarda su estado en `infra/bootstrap/terraform.tfstate`. Crea lo necesario para que el pipeline entre a las tres nubes sin llaves:

| Nube | Recursos |
| --- | --- |
| AWS (nueva) | Bucket `mat-csant93-tfstate-<cuenta>` (versionado, cifrado, sin acceso público); proveedor OIDC de GitHub; rol `mat-csant93-github-actions` |
| Azure | Identidad `id-github-mat-csant93`, credenciales federadas `github-main`, `github-pr`, `github-mvp`, Contributor sobre el RG |
| GCP | Pool `gh-matcsant93` + cuenta `gh-matcsant93` (pipeline); pool `aws-matcsant93`, que solo acepta el rol `mat-csant93-fn-exportador-bigquery` de tu cuenta nueva, + cuenta `exp-matcsant93` |

### 4.1 Variables del bootstrap

```bash
cd /workspaces/$REPO/infra/bootstrap
cp terraform.tfvars.example terraform.tfvars
sed -i "s#<tu-usuario>/mvp-matricula-v3#$GH_USER/$REPO#" terraform.tfvars
OWNER_ID=$(gh api users/$GH_USER --jq .id)
REPO_ID=$(gh api repos/$GH_USER/$REPO --jq .id)
echo "github_sujeto_repo = \"repo:$GH_USER@$OWNER_ID/$REPO@$REPO_ID\"" >> terraform.tfvars
# solo si en 3.1 apareció un proveedor OIDC de GitHub ya existente:
# sed -i 's/^aws_oidc_ya_existe = false/aws_oidc_ya_existe = true/' terraform.tfvars
grep -v '^#' terraform.tfvars | grep -v '^$'
```

Debe quedar `estudiante_id = "93"`, `github_repo = "csanti1092-hash/mvp-matricula-v3"`, `github_sujeto_repo` con los dos IDs, `crear_oidc_aws = true`, `aws_rol_lambda = ""`, `azure_tipo_identidad = "identidad-administrada"` y los dos `crear_wif_*` en `true`.

### 4.2 Aplicar

```bash
export ARM_SUBSCRIPTION_ID=$(az account show --query id -o tsv)
terraform init
terraform plan                # solo "to add": 0 to change, 0 to destroy
terraform apply               # yes
terraform output -raw comandos_gh | bash
gh variable list              # 9 variables, entre ellas AWS_ROLE_ARN y TF_STATE_BUCKET
terraform output federacion_aws_gcp
```

Descarga `infra/bootstrap/terraform.tfstate` (clic derecho → **Download**) y guárdalo fuera del Codespace: sin él no se puede destruir el bootstrap con Terraform.

### 4.3 Entorno `mvp` y presupuesto

Con la cuenta propia **no hay secretos de AWS**: el pipeline usa la variable `AWS_ROLE_ARN`. Solo se crea el entorno y se pone tu correo para el presupuesto:

```bash
cd /workspaces/$REPO
gh api -X PUT repos/$GH_USER/$REPO/environments/mvp
sed -i 's/^email_alertas *= ""/email_alertas           = "tu-correo@ejemplo.com"/' infra/entornos/mvp.tfvars   # usa tu correo
grep ^email_alertas infra/entornos/mvp.tfvars
git add infra/entornos/mvp.tfvars && git commit -m "Alerta de presupuesto de AWS [skip ci]" && git push
```

El presupuesto (`presupuesto_mensual_usd = 20`) envía un correo al 80 %; AWS pide confirmar la suscripción desde ese correo.

## Fase 5 · Plan local y despliegue

### 5.1 Plan local (solo plan)

```bash
cd /workspaces/$REPO/infra
cp entornos/backend.hcl.example entornos/backend.hcl
sed -i "s/<cuenta-aws>/$CUENTA_AWS/" entornos/backend.hcl
cat entornos/backend.hcl                      # bucket = "mat-csant93-tfstate-<tu cuenta>"
terraform init -backend-config=entornos/backend.hcl
terraform plan -var-file=entornos/mvp.tfvars -no-color 2>&1 | tee plan.log
grep -E "^Plan:" plan.log                     # más de 200 to add, 0 to change, 0 to destroy
grep -c 'aws_iam_role.fn\[' plan.log         # 24: un rol por función
```

**No ejecutes `terraform apply` en local:** el Key Vault registraría tu usuario como administrador y el pipeline dejaría de coincidir.

### 5.2 Desplegar con el pipeline (15–20 min)

```bash
cd /workspaces/$REPO
gh api -X PUT repos/$GH_USER/$REPO/actions/permissions -F enabled=true -f allowed_actions=all
gh workflow run terraform.yml --ref main -f accion=apply
sleep 15
RUN=$(gh run list --workflow=terraform.yml --limit 1 --json databaseId --jq '.[0].databaseId')
gh run watch "$RUN"
gh run view "$RUN" --log-failed > fallo.log; tail -80 fallo.log      # solo si falla
```

| Job | Qué hace | Tiempo |
| --- | --- | --- |
| plan | Login en AWS, Azure y GCP, los tres por OIDC; plan guardado como artefacto | 2 min |
| apply (entorno `mvp`) | Crea los recursos y los roles IAM; al final fija el CORS de la Function App | 12–15 min |
| desplegar-pagos | Publica `servicios/pagos-azure` en Functions Flex | 3–5 min |
| humo | Oferta, flujo completo con pago en Azure, SAGA y métricas | 2–4 min |

En el job **plan**, el paso «AWS (OIDC)» debe ejecutarse y «AWS (llaves)» quedar omitido. Ya no hay credenciales que renovar.

## Fase 6 · Verificación

### 6.1 Roles IAM y consola

```bash
cd /workspaces/$REPO/infra
terraform init -backend-config=entornos/backend.hcl -reconfigure >/dev/null
aws iam list-roles --query "Roles[?starts_with(RoleName,'$PREFIJO-')].RoleName" --output text | wc -w   # unos 30
aws lambda get-function-configuration --function-name $PREFIJO-consulta-oferta --query Role --output text
# …:role/mat-csant93-fn-consulta-oferta
terraform output -raw consola_web; echo
```

**Usuarios y contraseña (Cognito).** Terraform crea seis usuarios de demostración con la misma contraseña, sin cambio obligatorio en el primer ingreso. Para verla (no la publiques en el repositorio):

```bash
cd /workspaces/$REPO/infra
terraform output -raw clave_demo; echo
terraform output cognito
```

| Usuario | Nombre | Grupo | Qué ve |
| --- | --- | --- | --- |
| `20231001` | Ana Torres | estudiantes | Su App: carrito, pago y su horario (cumple todo) |
| `20231002` | Bruno Díaz | estudiantes | Rechazo por deuda vencida |
| `20231003` | Carmen Ríos | estudiantes | Le falta ISW-201 (no puede llevar Arquitectura de Software) |
| `20231004` | Diego Huamán | estudiantes | Estudiante inactivo |
| `operador` | Operaciones TI | operaciones | Todo: campaña, caos, métricas, Mesa de Ayuda y la App en nombre de cualquier alumno |
| `mesa` | Mesa de Ayuda | mesa-ayuda | Trazabilidad, SAGA y salud de dependencias |

**Recorrido en la consola:** entra como `operador` → **Operaciones TI → Abrir campaña** → **Cerrar sesión** → entra como `20231001` → agrega `BDD-201-A` y `CLD-320-A` (la App marca el cruce de los jueves) → quita `CLD-320-A`, agrega `ADM-110-H` y `ETI-100-V` → **Ver carrito** (horario de la semana y un solo total) → **Reservar 3 cursos** → pagar con `4111 1111 1111 1111` → constancia con un número de matrícula por curso → **Mi horario** → cierra sesión y entra como `mesa` para buscar el `correlationId`.

### 6.2 Pruebas de confirmación

```bash
cd /workspaces/$REPO
gh workflow run pruebas.yml --ref main -f prueba=todas
sleep 15; gh run watch $(gh run list --workflow=pruebas.yml --limit 1 --json databaseId --jq '.[0].databaseId')
gh workflow run pruebas.yml --ref main -f prueba=analitica
```

`todas` ejecuta: feliz (dos cursos con una boleta), `carrito` (cruce de horario, dos secciones del mismo curso y matrícula parcial), `login` (sin token 401; un alumno no puede operar a otro ni ver métricas: 403), doble pago, evento repetido, último cupo, compensación y los dos escenarios de caos. Las pruebas inician sesión en Cognito como `operador` con la contraseña que leen del estado. También puedes lanzar `carga-k6`.

### 6.3 Revisar los logs por permisos (primer despliegue con roles propios)

```bash
for f in $(aws lambda list-functions --query "Functions[?starts_with(FunctionName,'$PREFIJO-')].FunctionName" --output text); do
  n=$(aws logs filter-log-events --log-group-name /aws/lambda/$f --filter-pattern AccessDenied \
        --start-time $(( ($(date +%s) - 3600) * 1000 )) --query 'length(events)' --output text 2>/dev/null)
  [ "${n:-0}" != "0" ] && echo "$f: $n eventos AccessDenied"
done; echo "revisión terminada"
```

Si solo aparece «revisión terminada», los roles por función tienen todos los permisos que usan las pruebas.

### 6.4 BigQuery

```bash
bq ls --project_id $GCP_PROJECT | grep mat_csant93          # _bronze, _silver, _gold
bq query --use_legacy_sql=false --project_id $GCP_PROJECT \
  'SELECT nube, tipo, COUNT(*) n FROM `utec-posgrado-01.mat_csant93_silver.eventos` GROUP BY nube, tipo ORDER BY n DESC'
bq query --use_legacy_sql=false --project_id $GCP_PROJECT \
  'SELECT * FROM `utec-posgrado-01.mat_csant93_gold.embudo_campana`'
```

## Destroy y costos

Los costos de AWS ahora son reales. Destruye el MVP después de cada demo y vuelve a desplegarlo (fase 5.2) antes de la siguiente: tarda unos 20 minutos. El bootstrap puede quedarse: cuesta centavos.

### MVP (después de cada demo)

```bash
cd /workspaces/$REPO
gh workflow run terraform.yml --ref main -f accion=destroy -f confirmar_destroy=destruir-mvp
sleep 15; gh run watch $(gh run list --workflow=terraform.yml --limit 1 --json databaseId --jq '.[0].databaseId')
# log groups que crean las Lambdas por su cuenta y el destroy no borra:
for g in $(aws logs describe-log-groups --query "logGroups[?contains(logGroupName,'csant93')].logGroupName" --output text); do aws logs delete-log-group --log-group-name "$g"; done
aws resourcegroupstaggingapi get-resources --query 'ResourceTagMappingList[].ResourceARN' --output text | tr '\t' '\n' | grep csant93   # (vacío)
az resource list -g $RG --query "[?contains(name,'csant93')].name" -o tsv                                                            # (vacío)
bq ls --project_id $GCP_PROJECT | grep mat_csant93                                                                                  # (vacío)
```

Si falla al purgar el Key Vault (403), lanza el destroy otra vez.

### Bootstrap (al cerrar el proyecto)

Con `terraform.tfstate` en `infra/bootstrap` y las llaves de `admin-terraform` activas:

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

Por último, borra las llaves de `admin-terraform` en IAM. Los pools `gh-matcsant93` y `aws-matcsant93` quedarán 30 días en borrado temporal: un nuevo despliegue en ese plazo necesitaría `estudiante_id = "94"` o `gcloud iam workload-identity-pools undelete`.

### Costos aproximados

| Situación | AWS (cuenta propia) |
| --- | --- |
| MVP desplegado todo el mes, con poco tráfico | US$6–8/mes (CloudWatch, Firehose y Step Functions fuera de la capa gratuita) |
| Desplegado solo durante demos y ensayos | Menos de US$1 |
| Solo el bootstrap | Centavos |
| `modo_campana = true` (concurrencia aprovisionada) | +US$43/mes: solo para una campaña real |

Azure y GCP siguen en las cuentas de UTEC, con los mismos costos que en los despliegues anteriores.

## Problemas conocidos

| Síntoma | Causa y solución |
| --- | --- |
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` en «AWS (OIDC)» | El `sub` del token no coincide con la confianza del rol. Recalcula `github_sujeto_repo` (4.1) y aplica el bootstrap. Revisa con `aws iam get-role --role-name mat-csant93-github-actions --query Role.AssumeRolePolicyDocument` |
| `EntityAlreadyExists … token.actions.githubusercontent.com` | La cuenta ya tenía el proveedor OIDC de GitHub: `aws_oidc_ya_existe = true` y aplica el bootstrap |
| `AccessDenied` en los logs de una Lambda, o una prueba falla con 500 | Al rol por función le falta un permiso. Copia la acción del mensaje (p. ej. `dynamodb:Query on …`) y envíamela para añadirla a `capacidades` en `infra/modulos/aws/locals.tf` |
| `AccessDenied` en el job **apply** sobre `iam:*` | El rol del pipeline solo gestiona roles `mat-csant93-*`; envíame el recurso que falló |
| La exportación a BigQuery falla con `unauthorized` o `iam.serviceAccounts.getAccessToken denied` | El pool `aws-matcsant93` solo acepta el rol `mat-csant93-fn-exportador-bigquery` de tu cuenta. Revisa `terraform output federacion_aws_gcp` en el bootstrap |
| `AADSTS700213 … repo:usuario@id/repo@id` | Mismo caso que la primera fila, en Azure: recalcula `github_sujeto_repo` y aplica el bootstrap |
| `google-github-actions/auth` con `unauthorized_client` | El pool `gh-matcsant93` tiene otro repositorio: revisa `github_repo` y aplica el bootstrap |
| `Error creating workload identity pool … already exists` | Un pool con ese ID está en borrado temporal: usa otro `estudiante_id` o haz `undelete` |
| La consola dice «Usuario o contraseña incorrectos» (v4) | Usa el código sin espacios y la contraseña de `terraform output -raw clave_demo`. Para fijar otra: `aws cognito-idp admin-set-user-password --user-pool-id $(terraform output -json cognito \| jq -r .user_pool_id) --username 20231001 --password 'NuevaClave2027' --permanent` |
| Todas las llamadas responden 401 después de un rato (v4) | El token dura 60 minutos: cierra sesión y vuelve a ingresar |
| 403 «Tu rol no tiene acceso a esta opción» (v4) | Es lo esperado si un alumno entra a Operaciones o Mesa de Ayuda. Si le pasa al operador: `aws cognito-idp admin-list-groups-for-user --user-pool-id … --username operador` debe mostrar `operaciones` |
| La prueba falla con «Login de operador falló» (v4) | El workflow no leyó `COGNITO_CLIENT_ID` o `CLAVE_DEMO` del estado: revisa el paso «Salidas del despliegue» o «Credenciales de prueba (Cognito)» y que `habilitar_login = true` |
| `422 Hay cursos con cruce de horario` al reservar (v4) | Es la validación del backend: quita uno de los cursos que se cruzan |
| La prueba feliz termina en VENCIDA y la boleta sale `undefined` | Los disparadores de Pagos en Flex no arrancaron: `az functionapp restart -g $RG -n $(cd infra && terraform output -raw azure_function_app)` y repite la prueba |
| `cors_flex` falla tras 5 reintentos | Lanza otro `apply`: es idempotente |
| El destroy falla al purgar el Key Vault (403) | Lanza el destroy otra vez |
| El plan del bootstrap quiere crear recursos que ya existen | Falta `infra/bootstrap/terraform.tfstate`: súbelo desde tu copia |
| `HTTP 403: Resource not accessible by integration` en `gh` | `unset GITHUB_TOKEN` y `gh auth login` |
| `Error acquiring the state lock` | Espera a que termine el otro job o `terraform force-unlock <id>` |
| `terraform: command not found` | `bash .devcontainer/instalar-herramientas.sh && exec $SHELL -l` |

## Anexo · Estado de partida (proyecto anterior)

El 2026-12-10 se destruyó el proyecto anterior y se comprobó que no quedan recursos:

| Elemento | Estado |
| --- | --- |
| MVP v2 (pipeline del repo `mvp-matricula`) | Destroy en `success` |
| Bootstrap `mat-csant92` | 22 recursos destruidos: identidad de Azure, credenciales federadas, pools y cuentas de GCP |
| Bucket `mat-csant92-tfstate-182698096164` | Vaciado (todas las versiones) y eliminado |
| Log group `/aws/lambda/mat-csant92-alerta-pagos-sin-matricula` | Eliminado a mano |
| Actions del repo `mvp-matricula` | Desactivadas |
| Key Vault del MVP v2 | Borrado temporal; Azure lo elimina en 7 días (sin costo) |
| Pools `gh-matcsant92` y `aws-matcsant92` | Borrado temporal 30 días (sin costo); por eso la v3.1 usa el prefijo 93 |

La cuenta de AWS Academy (`182698096164`) ya no se usa. La guía anterior para Learner Lab se conserva en el repo como `docs/runbook-v3-learner-lab.md`.
