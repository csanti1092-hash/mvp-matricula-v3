# Cambios

## v4.1 · 2026-12-11 · sin Data Firehose (plan gratuito de AWS)

- La cuenta clásica con **plan gratuito** no incluye Data Firehose (`SubscriptionRequiredException`). La capa bronze ahora usa una regla del bus → cola SQS `<prefijo>-bronze-archivo` (lotes de hasta 100 eventos o 60 s, con DLQ) → Lambda `archivador-bronze`, que escribe un objeto gzip con un JSON por línea en `eventos/anio=/mes=/dia=/`.
- Mismo formato y mismas carpetas que Firehose: el exportador a BigQuery y las vistas silver/gold no cambian.
- Se eliminan el delivery stream y los roles `<prefijo>-firehose-bronze` y `<prefijo>-eventbridge-firehose`; la nueva función tiene su rol `<prefijo>-fn-archivador-bronze` (solo `s3:PutObject` en `eventos/*`, la cola y KMS).
- 3 pruebas unitarias nuevas del archivador.

## v4 · 2026-12-11 · carrito, login y horario

- **Varios cursos, una sola boleta.** `POST /movil/matriculas` acepta `secciones` (hasta 6); una SAGA por solicitud reserva un cupo por sección y Azure emite una boleta con el detalle de los cursos. `seccionId` (formato v3) sigue funcionando.
- **Matrícula parcial.** Al iniciar se excluyen, con su motivo, las secciones sin requisitos, sin cupo o cruzadas con lo que el alumno ya tiene; si una se queda sin cupo al reservar, se reserva el resto y la boleta se recalcula. Si el Sistema Académico rechaza solo algunas, se devuelve el monto de esas (devolución parcial en Azure) y se liberan sus cupos.
- **Horario semanal y cruces.** La App muestra el horario Lun–Sáb del carrito y de lo ya matriculado; los cruces y dos secciones del mismo curso se bloquean en la App y se vuelven a validar en el backend (`lib/horario.mjs`).
- **Login por alumno con Amazon Cognito.** User Pool con grupos `estudiantes`, `operaciones` y `mesa-ayuda`, usuarios de demostración (`terraform output -raw clave_demo`) y autorizador JWT en API Gateway para `/movil` (salvo la oferta), `/mesa` y `/admin`. Cada Lambda autoriza por grupo: un alumno solo opera y consulta su propia matrícula.
- Consola: pantalla de ingreso, carrito, «Mi horario» con el historial del alumno; modo demostración con los mismos usuarios (contraseña `Demo2027`).
- Oferta con dos secciones nuevas para la demo de cruces: `CLD-320-A` (se cruza con `BDD-201-A` los jueves) y `ETI-100-V`.
- Pruebas: 13 unitarias nuevas en el core y 2 en Pagos; pruebas de confirmación `carrito` y `login`; la prueba de humo matricula dos cursos con una boleta.

## v3.1 · 2026-12-10 · cuenta de AWS propia

- AWS deja de ser AWS Academy: el pipeline entra por OIDC con el rol `<prefijo>-github-actions` (sin llaves ni secretos) y Terraform crea un rol IAM de mínimo privilegio por función (`aws_rol_existente_nombre = ""`).
- Prefijo nuevo `mat-csant93` (`estudiante_id = "93"`): GCP retiene 30 días los pools de identidad borrados del prefijo 92.
- La confianza del rol OIDC de AWS usa el mismo sujeto que Azure (`github_sujeto_repo`, IDs inmutables de GitHub).
- `aws_rol_lambda` vacío = `<prefijo>-fn-exportador-bigquery` para la federación AWS → GCP.

## v3 · 2026-12-10

- Proyecto único: reúne la v2 y todas las correcciones del despliegue en AWS Academy, Azure (UTEC) y GCP.
- El CORS de la Function App Flex se aplica después de crearla (`terraform_data.cors_flex`, `az rest`): el primer `apply` ya no falla con `site_config[0].cors`.
- `purge_soft_delete_on_destroy = false`: el destroy no intenta purgar el Key Vault (requiere permisos de suscripción).
- Logs de API Gateway con el error de integración (`errorIntegra`, `statusIntegra`, `statusLambda`).
- Repositorio sugerido: `mvp-matricula-v3`; runbook en `docs/runbook-v3.md`.

## v2 · 2026-12-09

- Consola web por roles: App móvil del estudiante con «detrás de escena», Operaciones TI y Mesa de Ayuda; modo demostración (`?demo=1`).
- Cupos en tiempo real, validación de elegibilidad, cuenta regresiva de la reserva.
- Pasarela NexoPay: tarjeta (Luhn, 3-D Secure de prueba), Yape, doble clic sin doble cobro; solo se guardan marca y últimos 4 dígitos.
- Lambda `panel`: `GET /mesa/saga/{correlationId}` (historial de Step Functions) y `GET /mesa/metricas` (embudo, tiempos, ocupación, patrones).
- `consulta-oferta` registra la causa de cualquier error; la prueba de humo cubre oferta, SAGA y métricas.

## v1 · 2026-12-09

- Despliegue inicial con Terraform y GitHub Actions en AWS, Azure y GCP.
- Buckets S3 creados con la AWS CLI (SCP de Learner Lab), identidad administrada para el pipeline en Azure, sujeto OIDC con IDs inmutables de GitHub, plan Flex Consumption.
