#!/usr/bin/env bash
# Borra los registros de matrícula del MVP para empezar las pruebas de cero.
# NO toca la infraestructura (Terraform) ni la oferta de cursos: los cupos se
# reponen después con "Abrir campaña" en la consola (Operaciones TI).
#
# Uso (desde la raíz del repo, con las credenciales de admin-terraform y az login):
#   bash scripts/reiniciar-datos.sh            # muestra lo que borraría y pide confirmación
#   bash scripts/reiniciar-datos.sh --analitica  # además vacía S3 bronze y BigQuery
set -euo pipefail

P="${PREFIJO:-mat-csant93}"
ANALITICA=false; [ "${1:-}" = "--analitica" ] && ANALITICA=true
cd "$(dirname "$0")/../infra"

APP=$(terraform output -raw azure_function_app); N=${APP#func-pagos-}
ST=$(echo "st$N" | tr -d '-' | cut -c1-24)
RG=${RG:-$(terraform output -raw azure_resource_group 2>/dev/null || true)}
CUENTA=$(aws sts get-caller-identity --query Account --output text)

# tabla:atributos-de-la-llave
TABLAS_TODO="$P-reservas:pk $P-idempotencia:clave $P-trazabilidad:correlationId,sk $P-estado-circuito:nombre"

contar() { aws dynamodb scan --table-name "$1" --select COUNT ${2:+--filter-expression "begins_with(pk, :p)" --expression-attribute-values "{\":p\":{\"S\":\"$2\"}}"} --query Count --output text; }

echo "== Se borrará (cuenta AWS $CUENTA, prefijo $P)"
for t in $TABLAS_TODO; do echo "  DynamoDB ${t%%:*}: $(contar "${t%%:*}") registros"; done
echo "  DynamoDB $P-mocks-externos: $(contar "$P-mocks-externos" 'SA#MAT#') matrículas del Sistema Académico y $(contar "$P-mocks-externos" 'LMS#') altas del LMS (se conserva la configuración de caos)"
echo "  Azure Table 'pagos' en $ST: boletas, pagos, devoluciones y Outbox"
echo "  Colas SQS: mensajes pendientes y DLQ; ejecuciones de la SAGA en curso"
$ANALITICA && echo "  S3 $P-bronze-$CUENTA/eventos/ y BigQuery ${P//-/_}_bronze.eventos_raw"
read -r -p "Escribe BORRAR para continuar: " ok; [ "$ok" = "BORRAR" ] || { echo "Cancelado"; exit 1; }

echo "== 1. Detener ejecuciones de la SAGA en curso"
SM=$(aws stepfunctions list-state-machines --query "stateMachines[?name=='$P-saga-matricula'].stateMachineArn | [0]" --output text)
for e in $(aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING --query 'executions[].executionArn' --output text); do
  aws stepfunctions stop-execution --execution-arn "$e" --cause "reinicio de datos" >/dev/null && echo "  detenida ${e##*:}"
done

echo "== 2. Vaciar colas SQS"
for q in $(aws sqs list-queues --queue-name-prefix "$P-" --query 'QueueUrls[]' --output text); do
  aws sqs purge-queue --queue-url "$q" 2>/dev/null && echo "  vaciada ${q##*/}" || echo "  ${q##*/}: ya se vació hace menos de 60 s"
done

echo "== 3. Borrar registros en DynamoDB"
borrar() {  # $1 tabla, $2 atributos de la llave (coma), $3 prefijo opcional de pk
  local t=$1 k=$2 pre=${3:-}
  local filtro=(); [ -n "$pre" ] && filtro=(--filter-expression "begins_with(pk, :p)" --expression-attribute-values "{\":p\":{\"S\":\"$pre\"}}")
  aws dynamodb scan --table-name "$t" --projection-expression "$k" "${filtro[@]}" --output json \
    | jq -c --arg t "$t" '.Items | _nwise(25) | {($t): map({DeleteRequest: {Key: .}})}' \
    | while read -r lote; do aws dynamodb batch-write-item --request-items "$lote" >/dev/null; done
  echo "  $t: quedan $(contar "$t" "$pre")"
}
for t in $TABLAS_TODO; do borrar "${t%%:*}" "${t##*:}"; done
borrar "$P-mocks-externos" pk 'SA#MAT#'
borrar "$P-mocks-externos" pk 'LMS#'

echo "== 4. Borrar registros de Pagos en Azure"
KEY=$(az storage account keys list -g "$RG" -n "$ST" --query "[0].value" -o tsv)
AZ_ST=(--account-name "$ST" --account-key "$KEY" --only-show-errors)
az storage entity query -t pagos "${AZ_ST[@]}" --only-show-errors --select PartitionKey RowKey --num-results 1000 -o json \
  | jq -r '.items[] | [.PartitionKey, .RowKey] | @tsv' \
  | while IFS=$'\t' read -r pk rk; do
      az storage entity delete -t pagos "${AZ_ST[@]}" --partition-key "$pk" --row-key "$rk" >/dev/null
    done
echo "  pagos: quedan $(az storage entity query -t pagos "${AZ_ST[@]}" --select RowKey --num-results 1000 -o json | jq '.items | length')"

if $ANALITICA; then
  echo "== 5. Vaciar la analítica"
  aws s3 rm "s3://$P-bronze-$CUENTA/eventos/" --recursive --only-show-errors && echo "  S3 bronze vacío"
  bq query --use_legacy_sql=false --project_id "${GCP_PROJECT:-utec-posgrado-01}" \
    "TRUNCATE TABLE \`${GCP_PROJECT:-utec-posgrado-01}.${P//-/_}_bronze.eventos_raw\`" >/dev/null 2>&1 \
    && echo "  BigQuery bronze vacío (silver y gold se calculan desde bronze)" \
    || echo "  BigQuery: no se pudo vaciar ahora (si hubo cargas recientes, reintenta en una hora)"
fi

echo
echo "Listo. Ahora en la consola: ingresa como 'operador' y pulsa 'Abrir campaña' para reponer los cupos."
