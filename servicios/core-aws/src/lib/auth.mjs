// Identidad del usuario autenticado con Amazon Cognito.
// API Gateway valida el JWT (firma, emisor, audiencia y vencimiento) antes de invocar la
// Lambda; aquí solo se leen los claims para autorizar por rol (grupo de Cognito).
// Con AUTH_HABILITADA distinto de "true" (pruebas locales, entorno sin Cognito) no se exige nada.
import { respuesta } from "./util.mjs";

export const GRUPOS = { estudiantes: "estudiantes", operaciones: "operaciones", mesa: "mesa-ayuda" };

export const authHabilitada = () => process.env.AUTH_HABILITADA === "true";

/** Claims del token: usuario (código del alumno o del operador), nombre y grupos. */
export function identidad(evento) {
  const c = evento?.requestContext?.authorizer?.jwt?.claims;
  if (!c) return null;
  // En HTTP API los arreglos del JWT llegan como texto: "[estudiantes operaciones]".
  const g = c["cognito:groups"];
  const grupos = Array.isArray(g) ? g : String(g || "").replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);
  return { usuario: c["cognito:username"] || c.username || c.sub, nombre: c.name || null, grupos };
}

const tiene = (id, grupos) => !!id && grupos.some((g) => id.grupos.includes(g));

/**
 * Devuelve una respuesta 401/403 si el usuario no pertenece a ninguno de los grupos,
 * o null si puede continuar. Operaciones TI tiene acceso a todo.
 */
export function exigirGrupo(evento, grupos) {
  if (!authHabilitada()) return null;
  const id = identidad(evento);
  if (!id) return respuesta(401, { mensaje: "Inicia sesión para continuar" });
  if (tiene(id, [GRUPOS.operaciones, ...grupos])) return null;
  return respuesta(403, { mensaje: "Tu rol no tiene acceso a esta opción" });
}

/**
 * Código del estudiante con el que se opera. Un estudiante solo actúa sobre sí mismo;
 * Operaciones TI y Mesa de Ayuda pueden indicar cualquier código (pruebas y soporte).
 */
export function codigoAutorizado(evento, codigoPedido) {
  if (!authHabilitada()) return { codigo: codigoPedido };
  const id = identidad(evento);
  if (!id) return { error: respuesta(401, { mensaje: "Inicia sesión para continuar" }) };
  if (tiene(id, [GRUPOS.operaciones, GRUPOS.mesa])) return { codigo: codigoPedido || id.usuario };
  if (tiene(id, [GRUPOS.estudiantes])) {
    if (codigoPedido && codigoPedido !== id.usuario) return { error: respuesta(403, { mensaje: "Solo puedes operar con tu propio código de estudiante" }) };
    return { codigo: id.usuario };
  }
  return { error: respuesta(403, { mensaje: "Tu usuario no tiene un rol asignado" }) };
}

/** true si el usuario puede ver datos del estudiante `codigo` (él mismo, Mesa de Ayuda u Operaciones). */
export function puedeVerEstudiante(evento, codigo) {
  if (!authHabilitada()) return true;
  const id = identidad(evento);
  if (!id) return false;
  return tiene(id, [GRUPOS.operaciones, GRUPOS.mesa]) || id.usuario === codigo;
}
