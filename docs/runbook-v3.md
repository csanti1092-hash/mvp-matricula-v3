<!-- Runbook vigente (v4.1: AWS clásica en plan gratuito + Azure y GCP de UTEC; sin Data Firehose). Copia del documento compartido del proyecto. La guía para AWS Academy Learner Lab está en runbook-v3-learner-lab.md -->

# Runbook — MVP v4.1 con cuenta de AWS clásica (desde cero)

Dec 10, 2026 · @chris

## Resumen

Este runbook despliega desde cero el MVP v4.1 de la Plataforma de Matrícula Digital (Alternativa A), con:

- **AWS:** una cuenta **clásica y propia** (con usuario root) en el **plan gratuito**, con el usuario `admin-terraform` ya creado (core serverless: API, SAGA, cupos, eventos, login).
- **Azure:** la misma suscripción de UTEC de antes, con sus restricciones (Pagos en Functions).
- **GCP:** el mismo proyecto `utec-posgrado-01`, con sus restricciones (analítica en BigQuery).
- **GitHub:** un repositorio nuevo, `mvp-matricula-v3`, operado desde un Codespace.

El proyecto anterior (repo `mvp-matricula`, prefijo `mat-csant92`, cuenta de AWS Academy) ya está destruido, y la cuenta de la nueva experiencia de AWS (proyectos) se descartó porque sus bloqueos impedían el despliegue; el detalle está en el anexo. El código es `mvp-matricula-v4.1.zip`, que reemplaza a todos los zip anteriores.

### Novedades de la v4 y la v4.1

| Funcionalidad | Cómo funciona |
| --- | --- |
| Login por alumno | Amazon Cognito: cada alumno entra con su código y contraseña; Operaciones TI (`operador`) y Mesa de Ayuda (`mesa`) con su usuario. API Gateway valida el JWT y cada Lambda autoriza por grupo: un alumno solo ve y opera su propia matrícula |
| Varios cursos, un solo pago | Carrito de hasta 6 cursos; una SAGA reserva un cupo por curso y Azure emite **una boleta** con el detalle |
| Matrícula parcial | Se excluyen, con su motivo, los cursos sin requisitos, sin cupo o cruzados con lo ya matriculado; si un curso se queda sin cupo al reservar, se reserva el resto y la boleta se recalcula; si el Sistema Académico rechaza alguno, se devuelve solo ese monto |
| Horario semanal y cruces | Grilla Lun–Sáb del carrito y de lo ya matriculado; los cruces y dos secciones del mismo curso se bloquean en la App y el backend los vuelve a validar |
| **v4.1:** analítica sin Data Firehose | El plan gratuito de AWS no incluye Firehose. Los eventos del bus pasan por una cola SQS (`mat-csant93-bronze-archivo`) a la Lambda `archivador-bronze`, que los escribe en S3 con el mismo formato; el exportador a BigQuery y las vistas no cambian |

La oferta trae dos secciones nuevas para la demo de cruces: `CLD-320-A` (jueves 20:00-23:00, se cruza con `BDD-201-A`) y `ETI-100-V`.

### ¿La v4.1 reemplaza al repositorio `mvp-matricula`?

No lo sobrescribe: la v4.1 vive en un **repositorio nuevo**, `mvp-matricula-v3`. El repo `mvp-matricula` queda como historial de la v1 y la v2 (sus recursos ya no existen y sus Actions están desactivadas); se recomienda archivarlo en **Settings → General → Archive this repository** para que sea de solo lectura. Un repo nuevo evita mezclar el código, las variables y los secretos de AWS Academy con los de la cuenta nueva.

### Fases

| Fase | Tiempo aprox. | Resultado |
| --- | --- | --- |
| 1. Punto de partida | 5 min | Cuenta clásica con MFA y `admin-terraform` con su llave (ya creados) |
| 2. Repositorio y Codespace | 15 min | Código v4.1 en `mvp-matricula-v3` y herramientas instaladas |
| 3. Sesiones | 10 min | AWS (cuenta clásica), Azure, GCP y GitHub con sesión activa; permisos comprobados |
| 4. Bootstrap | 10 min | Bucket de estado, rol OIDC de AWS, identidades de Azure y GCP, 9 variables en GitHub |
| 5. Plan local y despliegue | 25 min | Más de 200 recursos (incluidos Cognito y el archivador bronze), Pagos publicado, prueba de humo con dos cursos en verde |
| 6. Verificación | 15 min | Login por usuario, carrito y horario, pruebas de confirmación, S3 bronze y BigQuery |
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

## Cuentas, limitaciones y cómo las resuelve la v4.1

Azure y GCP mantienen las restricciones encontradas en los despliegues anteriores; la v4.1 ya trae resuelta cada una. La cuenta de AWS es la única que cambia.

### AWS — cuenta clásica en el plan gratuito

| Aspecto | Antes (AWS Academy) | Ahora (cuenta clásica propia) |
| --- | --- | --- |
| Tipo de cuenta | Cuenta de laboratorio | Cuenta **clásica** (registro en `signup?request_type=register`, usuario root). La nueva experiencia de AWS (proyectos) no sirve: su política de organización bloquea us-east-1, el proveedor OIDC (`iam:*Provider*`) y Firehose |
| Plan | — | **Plan gratuito**: US$100 en créditos (se pueden ganar US$100 más), sin cargos dentro de sus límites; **no incluye Data Firehose** (`SubscriptionRequiredException`) |
| Acceso del pipeline | 3 secretos con credenciales que caducaban cada \~4 h | OIDC: rol `mat-csant93-github-actions` (PowerUserAccess + IAM acotado a `mat-csant93-*`), sin llaves ni secretos |
| Analítica (capa bronze) | Data Firehose | Cola SQS + Lambda `archivador-bronze` (v4.1), mismo formato en S3 |
| Roles de las Lambdas | `LabRole` compartido | 25 roles de mínimo privilegio, uno por función (`mat-csant93-fn-*`), más los de SAGA, Scheduler y consola |
| Buckets S3 | SCP bloqueaba `GetBucketObjectLockConfiguration`; se crean con la AWS CLI | Sin SCP; el módulo `bucket_s3_cli` se mantiene porque funciona igual |
| CloudFront, X-Ray, Schemas | Prohibidos | Permitidos, pero siguen desactivados en `mvp.tfvars` (no probados); la consola se sirve en `<api>/consola/index.html` |
| Federación AWS → GCP | Rol `LabRole` | Rol `mat-csant93-fn-exportador-bigquery` |
| Costos | Crédito de US$50 | Cubiertos por los créditos del plan gratuito; presupuesto de US$20 con alerta al 80 % como resguardo; `modo_campana = false` (la concurrencia aprovisionada cuesta \~US$43/mes) |

**Sin probar en un despliegue real:** el acceso OIDC a AWS, los roles por función y el archivador bronze de la v4.1. Tienen pruebas unitarias, pero en AWS Academy todo corría con `LabRole` y Firehose. La fase 6.3 revisa los logs por `AccessDenied` y la 6.4 confirma que los eventos llegan a S3 y a BigQuery.

### Credenciales de AWS: cuáles hay y para qué sirve cada una

En la cuenta clásica intervienen cuatro identidades de AWS, pero **solo una tiene llaves que tú manejas**: el usuario `admin-terraform`. Todo lo demás usa credenciales temporales que AWS entrega solo.

| Identidad | Para qué se usa | Quién la usa | Credencial | Dónde se guarda | Cuánto dura |
| --- | --- | --- | --- | --- | --- |
| Usuario **root** (el correo con que abriste la cuenta) | Facturación, cerrar la cuenta y emergencias | Solo tú, en la consola web | Contraseña + MFA | En tu gestor de contraseñas; **nunca** en el Codespace | Permanente |
| Usuario IAM **`admin-terraform`** | Bootstrap (fase 4), plan local (5.1), verificación (fase 6) y destroy del bootstrap | La AWS CLI y Terraform en tu Codespace | **Access key ID** (`AKIA…`, 20 caracteres) + **Secret access key** (40 caracteres) | `~/.aws/credentials` del Codespace y el `.csv` descargado, fuera del repositorio | Hasta que la desactives o la borres |
| Rol **`mat-csant93-github-actions`** | Plan, apply, destroy y pruebas en GitHub Actions | El pipeline, por OIDC | Credenciales temporales que AWS STS entrega en cada job | En ningún lado: solo la variable `AWS_ROLE_ARN` (no es secreta) | 1 hora por job |
|  Roles **`mat-csant93-fn-*`**, `-saga`, `-scheduler` | Que cada Lambda y servicio acceda solo a lo suyo | Lambda, Step Functions y Scheduler | Temporales, automáticas | En ningún lado | Se renuevan solas |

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

## Fase 1 · Punto de partida: cuenta clásica y `admin-terraform`

Este runbook parte de que ya tienes una **cuenta de AWS clásica** (registrada en https://signin.aws.amazon.com/signup?request\_type=register, con usuario root) y, en ella, el usuario IAM `admin-terraform` con su llave. Si te falta algo, sigue la *Guía de credenciales de AWS para el MVP v4* (opción B, cuenta clásica). Confirma:

- [ ] Al entrar como **Root user**, el menú de la cuenta (arriba a la derecha) muestra **Account**, **Security credentials** y **Sign out**, y **no** «Switch project» ni «Projects». Si ves proyectos, es la nueva experiencia de AWS y el MVP no se puede desplegar ahí.
- [ ] MFA activo en el root (**Security credentials → Multi-factor authentication**) y el root **sin** llaves de acceso.
- [ ] El usuario **`admin-terraform`** en **IAM → Users**, con `AdministratorAccess` y sin acceso a la consola web.
- [ ] Su **Access key ID** (`AKIA…`) y su **Secret access key**, en el `.csv` descargado. Se usan una sola vez, en la fase 3.1.
- [ ] Una sola llave en estado **Active** en **Security credentials → Access keys**.
- [ ] El correo «Su cuenta con el plan gratuito está lista» recibido: la cuenta ya está activa.

| Dato | Dónde se usa | Dónde NO debe estar |
| --- | --- | --- |
| Access key ID y Secret access key | Solo en `aws configure` del Codespace (fase 3.1) | Repositorio, `.tfvars`, secretos de GitHub, chats, capturas de la exposición |
| Usuario `admin-terraform` | Bootstrap (fase 4), plan local (5.1), verificación (fase 6) y destroy del bootstrap | El pipeline: entra con su propio rol por OIDC |

**Plan gratuito:** la cuenta trae US$100 en créditos y no cobra nada dentro de los límites del plan, salvo que la actualices al plan de pago. La v4.1 está adaptada a este plan (no usa Data Firehose), así que **no hace falta actualizarlo**.

No necesitas crear nada más en AWS a mano: el rol del pipeline, los roles de las Lambdas y los usuarios de Cognito los crea Terraform. Opcional: como root, en **Billing and Cost Management → Billing preferences → Alert preferences**, activa **Receive AWS Free Tier alerts** con tu correo.

Cuando termines la verificación (fase 6), puedes **desactivar** la llave en IAM y reactivarla solo para un destroy del bootstrap o un nuevo bootstrap.

## Fase 2 · Repositorio en GitHub y Codespace

1. github.com → **New repository** → `mvp-matricula-v3`, **Private**, marca **Add a README file** → **Create repository**. El nombre del repositorio se mantiene aunque el código sea v4.1. Si ya lo creaste antes, úsalo: el paso 3 reemplaza su contenido.
2. En el repositorio: **Code → Codespaces → Create codespace on main**. No reutilices el Codespace de `mvp-matricula`: tiene credenciales de AWS Academy y otro estado.
3. Arrastra `mvp-matricula-v4.1.zip` a la raíz del repo en el explorador del Codespace y ejecuta los comandos. Si ya habías copiado la v4, hazlo igual: los archivos se reemplazan con la v4.1.

```bash
export GH_USER=csanti1092-hash REPO=mvp-matricula-v3
cd /workspaces/$REPO
sha256sum mvp-matricula-v4.1.zip         # compara con mvp-matricula-v4.1.zip.sha256
unzip -q mvp-matricula-v4.1.zip -d /tmp/v41
cp -a /tmp/v41/mvp-matricula-v4.1/. .
rm -rf /tmp/v41 mvp-matricula-v4.1.zip
grep -E '^estudiante_id|^aws_rol_existente_nombre|^habilitar_login' infra/entornos/mvp.tfvars   # "93", "" y true
grep -c kinesis_firehose infra/modulos/aws/analitica.tf                                          # 0: sin Firehose
git add -A
git commit -m "MVP v4.1 Matrícula Digital: login, carrito, horario y capa bronze sin Firehose [skip ci]"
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
(cd servicios/core-aws && npm ci && npm test)                  # 31 pruebas
(cd servicios/pagos-azure && npm ci && node --test test/medio.test.js)   # 5 pruebas
```

## Fase 3 · Sesiones en AWS, Azure, GCP y GitHub

Las fases 3 a 6 se ejecutan en la misma terminal. En una terminal nueva, repite las variables del resumen, `unset GITHUB_TOKEN`, `export CUENTA_AWS=…` y `export ARM_SUBSCRIPTION_ID=…`.

### 3.1 AWS (cuenta clásica)

Con el `.csv` de `admin-terraform` abierto (fase 1). `aws configure` pregunta cuatro datos y los guarda en `~/.aws/credentials` y `~/.aws/config` del Codespace; quedan ahí aunque detengas o reinicies el Codespace, y se pierden solo si lo borras.

| Pregunta de `aws configure` | Qué escribir |
| --- | --- |
| `AWS Access Key ID` | El **Access key ID** del `.csv` (`AKIA…`) |
| `AWS Secret Access Key` | El **Secret access key** del `.csv` (no se ve mientras lo pegas) |
| `Default region name` | `us-east-1` |
| `Default output format` | `json` |

Los primeros comandos borran cualquier credencial anterior (AWS Academy o la cuenta de proyectos) para que no se mezclen las cuentas:

```bash
rm -f ~/.aws/credentials ~/.aws/config
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE   # las variables de entorno tienen prioridad sobre el archivo
aws configure
aws configure set region us-east-1                         # por si la región quedó en blanco
aws configure list                                         # access_key y secret_key: shared-credentials-file; region: us-east-1
aws sts get-caller-identity --query Arn --output text     # arn:aws:iam::<cuenta>:user/admin-terraform
export CUENTA_AWS=$(aws sts get-caller-identity --query Account --output text)
echo $CUENTA_AWS                                           # tu cuenta clásica; no 182698096164 (Academy) ni 949506260747 (proyectos)
aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[].Arn" --output text
# vacío = la cuenta no tiene el proveedor OIDC de GitHub: deja aws_oidc_ya_existe = false en la fase 4
# si aparece …/token.actions.githubusercontent.com, en la fase 4 pon aws_oidc_ya_existe = true
```

| Si `get-caller-identity` responde… | Causa y solución |
| --- | --- |
| `InvalidClientTokenId` | El Access key ID está mal copiado, la llave fue borrada o está inactiva: revisa en IAM y repite `aws configure` |
| `SignatureDoesNotMatch` | El Secret access key está mal copiado (espacio de más o caracteres cortados): repite `aws configure` |
| `ExpiredToken` | Quedó un `aws_session_token` de AWS Academy en el archivo o en una variable: ejecuta otra vez los dos primeros comandos |
| `assumed-role/voclabs/…`, la cuenta `182698096164` o la `949506260747` | Sigues con credenciales de AWS Academy o de la cuenta de proyectos: repite los primeros comandos con la llave de la cuenta clásica |
| `Unable to locate credentials` | No se guardó nada: ejecuta `aws configure` |

**Comprobar los permisos de la cuenta.** Esta prueba es de solo lectura: confirma que `admin-terraform` puede usar cada servicio que despliega el MVP v4.1. Firehose no se prueba porque la v4.1 ya no lo usa (en el plan gratuito responde `SubscriptionRequiredException`, y es lo esperado).

```bash
for c in "iam list-roles --max-items 1" "iam list-open-id-connect-providers" "s3api list-buckets" \
         "lambda list-functions --max-items 1" "dynamodb list-tables --max-items 1" "stepfunctions list-state-machines --max-results 1" \
         "events list-event-buses" "sqs list-queues" "secretsmanager list-secrets --max-results 1" \
         "apigatewayv2 get-apis" "cognito-idp list-user-pools --max-results 1" "budgets describe-budgets --account-id $CUENTA_AWS" \
         "scheduler list-schedules" "logs describe-log-groups --limit 1" "cloudwatch list-dashboards" "kms list-aliases --limit 1" "sns list-topics"; do
  aws $c >/dev/null 2>/tmp/err && echo "OK     $c" || echo "FALLA  $c -> $(head -c 160 /tmp/err)"
done
```

Las 17 líneas deben decir `OK`.

| Si una línea dice… | Causa y solución |
| --- | --- |
| `NoRegion` | Falta la región: `aws configure set region us-east-1` y repite la prueba |
| `AccessDenied` con «explicit deny in a service control policy» | Es una cuenta de la nueva experiencia de AWS (proyectos), no una clásica: revisa la fase 1 |
| `AccessDenied` sin mencionar SCP | A `admin-terraform` le falta `AdministratorAccess` |
| `SubscriptionRequiredException` | Ese servicio no está incluido en el plan gratuito: envía la salida antes de seguir |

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
| AWS (clásica) | Bucket `mat-csant93-tfstate-<cuenta>` (versionado, cifrado, sin acceso público); proveedor OIDC de GitHub; rol `mat-csant93-github-actions` |
| Azure | Identidad `id-github-mat-csant93`, credenciales federadas `github-main`, `github-pr`, `github-mvp`, Contributor sobre el RG |
| GCP | Pool `gh-matcsant93` + cuenta `gh-matcsant93` (pipeline); pool `aws-matcsant93`, que solo acepta el rol `mat-csant93-fn-exportador-bigquery` de tu cuenta clásica, + cuenta `exp-matcsant93` |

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

Con la cuenta clásica **no hay secretos de AWS**: el pipeline usa la variable `AWS_ROLE_ARN`. Solo se crea el entorno y se pone tu correo para el presupuesto:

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
grep -c 'aws_iam_role.fn\[' plan.log         # 25: un rol por función (incluye archivador-bronze)
grep -c kinesis_firehose plan.log             # 0: la v4.1 no crea Firehose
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
| apply (entorno `mvp`) | Crea los recursos y los roles IAM (incluidas la cola y la Lambda del archivador bronze); al final fija el CORS de la Function App | 12–15 min |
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

### 6.4 Analítica: S3 bronze y BigQuery (archivador de la v4.1)

Después de unas matrículas (o de la prueba `analitica`), los eventos deben aparecer en S3 en menos de 2 minutos: la cola junta hasta 100 eventos o 60 segundos antes de escribir.

```bash
aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $PREFIJO-bronze-archivo --query QueueUrl --output text) \
  --attribute-names ApproximateNumberOfMessages --query Attributes                       # se vacía en ~1 min
aws s3 ls s3://$PREFIJO-bronze-$CUENTA_AWS/eventos/ --recursive | tail -5                 # objetos .json.gz por día
aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name $PREFIJO-bronze-archivo-dlq --query QueueUrl --output text) \
  --attribute-names ApproximateNumberOfMessages --query Attributes                       # debe ser 0
aws logs tail /aws/lambda/$PREFIJO-archivador-bronze --since 15m | grep "Lote bronze archivado" | tail -3
```

Luego, en BigQuery (la prueba `analitica` ya ejecuta la exportación; también el botón **Exportar eventos a BigQuery** de Operaciones):

```bash
bq ls --project_id $GCP_PROJECT | grep mat_csant93          # _bronze, _silver, _gold
bq query --use_legacy_sql=false --project_id $GCP_PROJECT \
  'SELECT nube, tipo, COUNT(*) n FROM `utec-posgrado-01.mat_csant93_silver.eventos` GROUP BY nube, tipo ORDER BY n DESC'
bq query --use_legacy_sql=false --project_id $GCP_PROJECT \
  'SELECT * FROM `utec-posgrado-01.mat_csant93_gold.embudo_campana`'
```

## Destroy y costos

Con el plan gratuito, el uso del MVP se descuenta de los créditos de la cuenta. Aun así, destruye el MVP después de cada demo y vuelve a desplegarlo (fase 5.2) antes de la siguiente: tarda unos 20 minutos. El bootstrap puede quedarse: cuesta centavos.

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

| Situación | AWS (cuenta clásica, plan gratuito) |
| --- | --- |
| MVP desplegado todo el mes, con poco tráfico | US$5–7/mes (CloudWatch, Step Functions, SQS y Lambda por encima de los límites gratuitos), descontados de los créditos |
| Desplegado solo durante demos y ensayos | Menos de US$1 |
| Solo el bootstrap | Centavos |
| `modo_campana = true` (concurrencia aprovisionada) | +US$43/mes: solo para una campaña real; no lo actives con el plan gratuito |

Azure y GCP siguen en las cuentas de UTEC, con los mismos costos que en los despliegues anteriores.

## Problemas conocidos

| Síntoma | Causa y solución |
| --- | --- |
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` en «AWS (OIDC)» | El `sub` del token no coincide con la confianza del rol. Recalcula `github_sujeto_repo` (4.1) y aplica el bootstrap. Revisa con `aws iam get-role --role-name mat-csant93-github-actions --query Role.AssumeRolePolicyDocument` |
| `EntityAlreadyExists … token.actions.githubusercontent.com` | La cuenta ya tenía el proveedor OIDC de GitHub: `aws_oidc_ya_existe = true` y aplica el bootstrap |
| «explicit deny in a service control policy» | La cuenta es de la nueva experiencia de AWS (proyectos): usa la cuenta clásica (fase 1) |
| `SubscriptionRequiredException` en el apply (v4.1) | Un servicio no incluido en el plan gratuito. Si menciona Firehose, el código no es la v4.1: `grep -c kinesis_firehose infra/modulos/aws/analitica.tf` debe dar 0. Si es otro servicio, envía el error |
| No aparecen objetos en `s3://…-bronze-…/eventos/` (v4.1) | Revisa la cola `mat-csant93-bronze-archivo`, su DLQ y los logs de `mat-csant93-archivador-bronze` (fase 6.4). Si hay `AccessDenied` sobre `s3:PutObject` o `kms:GenerateDataKey`, envíamelo |
| `AccessDenied` en los logs de una Lambda, o una prueba falla con 500 | Al rol por función le falta un permiso. Copia la acción del mensaje (p. ej. `dynamodb:Query on …`) y envíamela para añadirla a `capacidades` en `infra/modulos/aws/locals.tf` |
| `AccessDenied` en el job **apply** sobre `iam:*` | El rol del pipeline solo gestiona roles `mat-csant93-*`; envíame el recurso que falló |
| La exportación a BigQuery falla con `unauthorized` o `iam.serviceAccounts.getAccessToken denied` | El pool `aws-matcsant93` solo acepta el rol `mat-csant93-fn-exportador-bigquery` de tu cuenta. Revisa `terraform output federacion_aws_gcp` en el bootstrap |
| `AADSTS700213 … repo:usuario@id/repo@id` | Mismo caso que la primera fila, en Azure: recalcula `github_sujeto_repo` y aplica el bootstrap |
| `google-github-actions/auth` con `unauthorized_client` | El pool `gh-matcsant93` tiene otro repositorio: revisa `github_repo` y aplica el bootstrap |
| `Error creating workload identity pool … already exists` | Un pool con ese ID está en borrado temporal: usa otro `estudiante_id` o haz `undelete` |
| La consola dice «Usuario o contraseña incorrectos» | Usa el código sin espacios y la contraseña de `terraform output -raw clave_demo`. Para fijar otra: `aws cognito-idp admin-set-user-password --user-pool-id <id> --username 20231001 --password 'NuevaClave2027' --permanent` (el id sale en `terraform output cognito`) |
| Todas las llamadas responden 401 después de un rato | El token dura 60 minutos: cierra sesión y vuelve a ingresar |
| 403 «Tu rol no tiene acceso a esta opción» | Es lo esperado si un alumno entra a Operaciones o Mesa de Ayuda. Si le pasa al operador: `aws cognito-idp admin-list-groups-for-user --user-pool-id … --username operador` debe mostrar `operaciones` |
| La prueba falla con «Login de operador falló» | El workflow no leyó `COGNITO_CLIENT_ID` o `CLAVE_DEMO` del estado: revisa el paso «Salidas del despliegue» o «Credenciales de prueba (Cognito)» y que `habilitar_login = true` |
| `422 Hay cursos con cruce de horario` al reservar | Es la validación del backend: quita uno de los cursos que se cruzan |
| La prueba feliz termina en VENCIDA y la boleta sale `undefined` | Los disparadores de Pagos en Flex no arrancaron: `az functionapp restart -g $RG -n $(cd infra && terraform output -raw azure_function_app)` y repite la prueba |
| `cors_flex` falla tras 5 reintentos | Lanza otro `apply`: es idempotente |
| El destroy falla al purgar el Key Vault (403) | Lanza el destroy otra vez |
| El plan del bootstrap quiere crear recursos que ya existen | Falta `infra/bootstrap/terraform.tfstate`: súbelo desde tu copia |
| `HTTP 403: Resource not accessible by integration` en `gh` | `unset GITHUB_TOKEN` y `gh auth login` |
| `Error acquiring the state lock` | Espera a que termine el otro job o `terraform force-unlock <id>` |
| `terraform: command not found` | `bash .devcontainer/instalar-herramientas.sh && exec $SHELL -l` |

## Anexo · Estado de partida

**Proyecto anterior (AWS Academy, prefijo 92).** El 2026-12-10 se destruyó y se comprobó que no quedan recursos:

| Elemento | Estado |
| --- | --- |
| MVP v2 (pipeline del repo `mvp-matricula`) | Destroy en `success` |
| Bootstrap `mat-csant92` | 22 recursos destruidos: identidad de Azure, credenciales federadas, pools y cuentas de GCP |
| Bucket `mat-csant92-tfstate-182698096164` | Vaciado (todas las versiones) y eliminado |
| Log group `/aws/lambda/mat-csant92-alerta-pagos-sin-matricula` | Eliminado a mano |
| Actions del repo `mvp-matricula` | Desactivadas |
| Key Vault del MVP v2 | Borrado temporal; Azure lo elimina en 7 días (sin costo) |
| Pools `gh-matcsant92` y `aws-matcsant92` | Borrado temporal 30 días (sin costo); por eso se usa el prefijo 93 |

**Cuenta de la nueva experiencia de AWS (proyectos, `949506260747`).** Se descartó el 2026-12-11: su política de organización bloquea los servicios regionales fuera de la región del proyecto, la creación del proveedor OIDC de GitHub y Firehose. No se desplegó nada en ella. El proyecto y la cuenta de administración se cierran desde https://settings.aws.com; el AWS Builder ID solo se puede borrar cuando la cuenta queda cerrada definitivamente (90 días después).

La cuenta de AWS Academy (`182698096164`) ya no se usa. La guía anterior para Learner Lab se conserva en el repo como `docs/runbook-v3-learner-lab.md`.
