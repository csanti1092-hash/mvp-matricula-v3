# Variables del entorno "mvp" (se versionan: no contienen secretos).
# El pipeline las usa con -var-file=entornos/mvp.tfvars.
# v4 con cuenta de AWS propia (administrador). Prefijo mat-csant93.

estudiante    = "csant"
estudiante_id = "93"

# ------------------------------------------------------------------ AWS ----
aws_region      = "us-east-1"
minutos_reserva = 3           # 15 en una campaña real (I5-RF2); 3 para la demo en clase

# Cuenta propia: Terraform crea un rol IAM de mínimo privilegio por función (vacío = crear roles).
# En AWS Academy se usaba aws_rol_existente_nombre = "LabRole".
aws_rol_existente_nombre = ""

# v4: login por usuario con Amazon Cognito (alumnos, operador y mesa). La contraseña de los usuarios
# de demostración la genera Terraform: terraform output -raw clave_demo
habilitar_login = true

# Opcionales (no probados en el despliegue real; la consola se sirve en <api>/consola/index.html):
habilitar_cloudfront        = false
habilitar_xray              = false
habilitar_registro_esquemas = false

# Permitido pero opcional: PITR no se probó y cuesta crédito.
habilitar_pitr = false

# AWS Budgets sí está permitido: con un correo se crea el presupuesto con alerta al 80%.
email_alertas           = "csantiagouba2026@gmail.com"
presupuesto_mensual_usd = 20

# FinOps: la concurrencia aprovisionada cuesta ~US$43/mes; solo durante la campaña.
modo_campana = false

# ---------------------------------------------------------------- Azure ----
# Preflight de Azure del 2026-12-08: Owner + Contributor sobre el RG, proveedores registrados,
# sin Azure Policy. La validación ARM rechazó el plan Consumption Y1 Linux (Microsoft.Web/serverFarms):
# se usa Flex Consumption. Confírmalo con la nueva versión de azure-preflight.sh (sección 6),
# que valida cada plan por separado; si recomienda otro, cambia azure_plan_funciones.
azure_subscription_id       = "dae9efe2-426a-42a6-bc31-f93b033c296f"
azure_resource_group        = "rg-prg-arq-multinube" # eastus2
azure_registrar_proveedores = "none"
azure_plan_funciones        = "flex" # flex | consumo-linux | consumo-windows
azure_zip_deploy            = false  # el código lo publica el job desplegar-pagos

# ------------------------------------------------------------------ GCP ----
# Preflight de GCP del 2026-12-08: APIs de BigQuery, Data Transfer, IAM y STS ya habilitadas;
# la organización prohíbe llaves de cuentas de servicio (iam.managed.disableServiceAccountKeyCreation).
gcp_project        = "utec-posgrado-01"
habilitar_apis_gcp = false # ya están habilitadas; la cuenta del pipeline no necesita serviceusage.services.enable

# Sin usuarios IAM en AWS ni llaves en GCP: la carga S3 -> BigQuery la hace una Lambda con
# Workload Identity Federation (pool aws-matcsant93, creado por infra/bootstrap).
habilitar_transfer_s3         = false
habilitar_exportador_bigquery = true
habilitar_consulta_programada = true # conciliación diaria (bigquery.transfers.update permitido)
gcp_service_account_transferencias = "gh-matcsant93@utec-posgrado-01.iam.gserviceaccount.com"
