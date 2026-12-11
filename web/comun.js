// Utilidades compartidas por las pantallas de la consola (v4: login con Amazon Cognito).
import { apiDemo, pagarDemo, loginDemo } from "./demo.js";

export const CFG = window.CONFIG || {};
export const DEMO = new URLSearchParams(location.search).has("demo") || !CFG.apiUrl;
/** Con Cognito configurado (o en modo demo) cada usuario inicia sesión con su código y contraseña. */
export const LOGIN = DEMO || !!CFG.cognito;

// ------------------------------------------------------------------- sesión
// El ID token vive en sessionStorage (se borra al cerrar la pestaña). Si el navegador no
// permite almacenamiento, la sesión dura mientras la página esté abierta.
const CLAVE_SESION = "nexo-sesion";
let sesionMemoria = null;
const guardar = (s) => { sesionMemoria = s; try { s ? sessionStorage.setItem(CLAVE_SESION, JSON.stringify(s)) : sessionStorage.removeItem(CLAVE_SESION); } catch { /* sin almacenamiento */ } };

function leerJwt(token) {
  try {
    const p = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(p.padEnd(p.length + ((4 - (p.length % 4)) % 4), "="));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch { return {}; }
}

/** Sesión activa: { usuario, nombre, grupos, token, vence } o null si no hay o ya venció. */
export function sesion() {
  if (!sesionMemoria) {
    try { sesionMemoria = JSON.parse(sessionStorage.getItem(CLAVE_SESION) || "null"); } catch { sesionMemoria = null; }
  }
  if (sesionMemoria && sesionMemoria.vence && sesionMemoria.vence < Date.now()) guardar(null);
  return sesionMemoria;
}
export const tieneGrupo = (g) => !!sesion()?.grupos?.includes(g);
export const esOperaciones = () => !LOGIN || tieneGrupo("operaciones");

/** Inicia sesión contra el endpoint público de Cognito (USER_PASSWORD_AUTH, cliente sin secreto). */
export async function iniciarSesion(usuario, clave) {
  if (DEMO) {
    const r = loginDemo(usuario, clave);
    if (r.error) return r;
    guardar(r.sesion);
    return { sesion: r.sesion };
  }
  try {
    const r = await fetch(`https://cognito-idp.${CFG.cognito.region}.amazonaws.com/`, {
      method: "POST",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSCognitoIdentityProviderService.InitiateAuth" },
      body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: CFG.cognito.clientId, AuthParameters: { USERNAME: usuario.trim(), PASSWORD: clave } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const tipo = String(j.__type || "");
      return { error: /NotAuthorized|UserNotFound/.test(tipo) ? "Usuario o contraseña incorrectos" : /TooManyRequests|LimitExceeded/.test(tipo) ? "Demasiados intentos: espera un momento" : (j.message || `No se pudo iniciar sesión (HTTP ${r.status})`) };
    }
    if (!j.AuthenticationResult) return { error: `Cognito pide un paso adicional (${j.ChallengeName}); revisa el usuario en la consola de Cognito` };
    const token = j.AuthenticationResult.IdToken;
    const c = leerJwt(token);
    const s = { usuario: c["cognito:username"], nombre: c.name || c["cognito:username"], grupos: c["cognito:groups"] || [], token, vence: (c.exp || 0) * 1000 - 30000 };
    guardar(s);
    return { sesion: s };
  } catch (e) {
    return { error: `Sin conexión con Cognito: ${e.message}` };
  }
}

export function cerrarSesion() { guardar(null); }

// ------------------------------------------------------------------ utilidades
export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }) : "—");
export const soles = (n) => `S/ ${Number(n || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const duracion = (seg) => {
  if (seg == null || Number.isNaN(seg)) return "—";
  const s = Math.round(seg);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
};
export const haceCuanto = (iso) => {
  if (!iso) return "—";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `hace ${s} s` : `hace ${Math.floor(s / 60)} min`;
};

export function toast(texto, tipo = "") {
  const t = document.createElement("div");
  t.className = `toast ${tipo}`;
  t.textContent = texto;
  document.body.append(t);
  setTimeout(() => t.remove(), 4200);
}

// Nube de cada evento CloudEvents para los chips.
export const NUBE_EVENTO = {
  BoletaGenerada: "Azure", PagoConfirmado: "Azure", PagoRechazado: "Azure", DevolucionRealizada: "Azure",
};
export const chipNube = (nube) => `<span class="chip ${String(nube).toLowerCase()}">${esc(nube)}</span>`;

// ------------------------------------------------------------------------ APIs
export async function api(metodo, ruta, cuerpo, cabeceras = {}) {
  const s = sesion();
  if (DEMO) return apiDemo(metodo, ruta, cuerpo, cabeceras, s);
  try {
    const r = await fetch(`${CFG.apiUrl}${ruta}`, {
      method: metodo,
      headers: { "content-type": "application/json", ...(s?.token ? { authorization: `Bearer ${s.token}` } : {}), ...cabeceras },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const datos = await r.json().catch(() => ({}));
    // Token vencido o inválido: se cierra la sesión y la App vuelve al ingreso.
    if (r.status === 401 && LOGIN) { cerrarSesion(); window.dispatchEvent(new Event("sesion-vencida")); }
    return { status: r.status, datos };
  } catch (e) {
    return { status: 0, datos: { mensaje: `Sin conexión con el API: ${e.message}` } };
  }
}

/** Pasarela bancaria simulada en Azure Functions (otro origen: requiere CORS). */
export async function pagarBoleta(boletaId, cuerpo) {
  if (DEMO) return pagarDemo(boletaId, cuerpo);
  try {
    const r = await fetch(`${CFG.pasarelaUrl}/boletas/${encodeURIComponent(boletaId)}/pagar`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo),
    });
    return { status: r.status, datos: await r.json().catch(() => ({})) };
  } catch (e) {
    return { status: 0, datos: { mensaje: `La pasarela no respondió: ${e.message}` } };
  }
}

