// Consola v4 de la Matrícula Digital: login (Amazon Cognito), ingreso por rol y enrutador.
// Estudiante -> App móvil + "detrás de escena" · Operaciones -> campaña, métricas, caos · Mesa de Ayuda -> trazabilidad y SAGA.
// Solo consume las APIs de Canal (AWS) y la pasarela simulada (Azure). ?demo=1 o sin config.js -> datos simulados.
import { montarEstudiante } from "./estudiante.js";
import { montarOperaciones } from "./operaciones.js";
import { montarMesa } from "./mesa.js";
import { $, $$, esc, DEMO, LOGIN, chipNube, sesion, iniciarSesion, cerrarSesion, toast } from "./comun.js";

// ---------------------------------------------------------------- roles y rutas
// grupo: grupo de Cognito que puede entrar (Operaciones TI entra a todo).
const ROLES = {
  estudiante: { nombre: "Estudiante · App móvil", montar: montarEstudiante, grupo: "estudiantes" },
  operaciones: { nombre: "Operaciones TI", montar: montarOperaciones, grupo: "operaciones" },
  mesa: { nombre: "Mesa de Ayuda", montar: montarMesa, grupo: "mesa-ayuda" },
};
const USUARIOS_PRUEBA = [
  ["20231001", "Ana Torres", "Estudiante regular"],
  ["20231003", "Carmen Ríos", "Le falta ISW-201"],
  ["20231002", "Bruno Díaz", "Deuda vencida"],
  ["operador", "Operaciones TI", "Acceso total"],
  ["mesa", "Mesa de Ayuda", "Soporte"],
];

let desmontar = null;

const puedeEntrar = (clave) => !LOGIN || sesion()?.grupos?.includes("operaciones") || sesion()?.grupos?.includes(ROLES[clave].grupo);
/** Pantalla inicial según el rol: un alumno va directo a su App; Mesa de Ayuda, a su consola. */
function rolInicial() {
  if (!LOGIN || sesion()?.grupos?.includes("operaciones")) return "";
  return Object.keys(ROLES).find(puedeEntrar) || "";
}

function pantallaLogin() {
  $("#rol-actual").classList.add("oculto");
  $("#app").innerHTML = `
    <section class="login">
      <div class="login-tarjeta">
        <div class="logo-marca grande">NG</div>
        <h1>Matrícula Digital 2027-1</h1>
        <p class="meta">Ingresa con tu código de estudiante o tu usuario institucional.</p>
        <form id="f-login" autocomplete="on">
          <label class="campo">Código o usuario<input id="l-usuario" autocomplete="username" placeholder="20231001" required></label>
          <label class="campo">Contraseña<input id="l-clave" type="password" autocomplete="current-password" required></label>
          <div id="l-error" class="aviso error oculto"></div>
          <button class="btn acento bloque" id="l-entrar">Ingresar</button>
        </form>
        <div class="login-pie">${chipNube("AWS")} Amazon Cognito · sesión con token JWT de 60 min</div>
      </div>
      <div class="login-ayuda">
        <h3>Usuarios de prueba</h3>
        <p class="meta">${DEMO ? "Modo demostración: la contraseña de todos es <b class=\"mono\">Demo2027</b>." : "La contraseña la entrega Operaciones TI (<code>terraform output -raw clave_demo</code>)."}</p>
        ${USUARIOS_PRUEBA.map(([u, n, nota]) => `<button class="perfil" data-u="${u}"><span class="avatar">${esc(n.split(" ").map((x) => x[0]).join("").slice(0, 2))}</span><span><strong>${esc(n)}</strong><small><span class="mono">${u}</span> · ${esc(nota)}</small></span></button>`).join("")}
      </div>
    </section>`;
  $$(".login-ayuda .perfil").forEach((b) => b.addEventListener("click", () => {
    $("#l-usuario").value = b.dataset.u;
    if (DEMO) $("#l-clave").value = "Demo2027";
    $("#l-clave").focus();
  }));
  $("#f-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const boton = $("#l-entrar");
    boton.disabled = true; boton.textContent = "Ingresando…";
    const r = await iniciarSesion($("#l-usuario").value, $("#l-clave").value);
    boton.disabled = false; boton.textContent = "Ingresar";
    if (r.error) { const el = $("#l-error"); el.textContent = r.error; el.classList.remove("oculto"); return; }
    toast(`Bienvenido(a), ${r.sesion.nombre}`);
    const destino = rolInicial();
    if (location.hash.slice(1) === destino) enrutar(); else location.hash = destino;
  });
  $("#l-usuario").focus();
}

function inicio() {
  $("#rol-actual").classList.add("oculto");
  pintarUsuario();
  $("#app").innerHTML = `
    <section class="ingreso">
      <span class="chip info">Campaña de matrícula 2027-1 · MVP v4 Alternativa A</span>
      <h1>¿Con qué rol ingresas?</h1>
      <p>Cada rol ve su propia pantalla sobre la misma plataforma multinube.</p>
      <div class="roles">
        <article class="rol" data-rol="estudiante" tabindex="0">
          <div class="icono" style="background:#e3f5f4">🎓</div>
          <h3>Estudiante</h3>
          <p>App móvil: arma tu carrito con varios cursos, revisa tu horario y paga una sola vez.</p>
          <ul><li>Cupos en tiempo real y cruces de horario</li><li>Reserva con vencimiento</li><li>Un pago con tarjeta o Yape</li></ul>
          <span class="ir">Ingresar como estudiante →</span>
        </article>
        <article class="rol" data-rol="operaciones" tabindex="0">
          <div class="icono" style="background:#fff3e0">📊</div>
          <h3>Operaciones TI</h3>
          <p>Abre la campaña, mira las métricas en vivo y ejecuta pruebas de caos.</p>
          <ul><li>Embudo y tiempos vs. meta de 12 min</li><li>Ocupación por sección</li><li>Circuit breaker, colas y DLQ</li></ul>
          <span class="ir">Ingresar a Operaciones →</span>
        </article>
        <article class="rol" data-rol="mesa" tabindex="0">
          <div class="icono" style="background:#e5f1fb">🎧</div>
          <h3>Mesa de Ayuda</h3>
          <p>Atiende a un estudiante: sigue su matrícula de punta a punta.</p>
          <ul><li>Búsqueda por código o ID de correlación</li><li>Recorrido de la SAGA paso a paso</li><li>Eventos de AWS y Azure</li></ul>
          <span class="ir">Ingresar a Mesa de Ayuda →</span>
        </article>
      </div>
      <div class="arquitectura">
        <div class="nube aws"><strong>${chipNube("AWS")} Core de matrícula</strong><p>API Gateway, Lambda, Step Functions (SAGA), DynamoDB (CQRS), EventBridge, SQS FIFO + DLQ.</p></div>
        <div class="nube azure"><strong>${chipNube("Azure")} Pagos digitales</strong><p>Functions Flex, boletas con Outbox transaccional, pasarela bancaria simulada, Service Bus.</p></div>
        <div class="nube gcp"><strong>${chipNube("GCP")} Analítica</strong><p>BigQuery bronze, silver y gold; carga desde S3 con Workload Identity Federation, sin llaves.</p></div>
      </div>
    </section>`;
  $$(".rol").forEach((el) => {
    const ir = () => { location.hash = el.dataset.rol; };
    el.addEventListener("click", ir);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") ir(); });
  });
}

function pintarUsuario() {
  const s = sesion();
  $("#usuario-actual").classList.toggle("oculto", !LOGIN || !s);
  if (s) $("#usuario-nombre").innerHTML = `${esc(s.nombre)} <span class="chip">${esc(s.grupos.join(", ") || "sin rol")}</span>`;
  $("#btn-salir").classList.toggle("oculto", LOGIN && !sesion()?.grupos?.includes("operaciones"));
}

function enrutar() {
  if (desmontar) { desmontar(); desmontar = null; }
  if (LOGIN && !sesion()) return pantallaLogin();
  const [clave, arg] = location.hash.slice(1).split("/");
  const rol = ROLES[clave];
  if (!rol) {
    const destino = rolInicial();
    if (destino) { location.hash = destino; return; }
    return inicio();
  }
  if (!puedeEntrar(clave)) { toast("Tu rol no tiene acceso a esa pantalla", "error"); location.hash = rolInicial(); return; }
  pintarUsuario();
  $("#rol-actual").classList.remove("oculto");
  $("#rol-nombre").textContent = rol.nombre;
  $("#app").innerHTML = "";
  desmontar = rol.montar($("#app"), arg ? decodeURIComponent(arg) : undefined) || null;
  window.scrollTo(0, 0);
}

if (DEMO) $("#demo-banda").classList.remove("oculto");
$("#btn-salir").addEventListener("click", () => { location.hash = ""; });
$("#ir-inicio").addEventListener("click", () => { location.hash = rolInicial(); });
$("#btn-cerrar").addEventListener("click", () => { cerrarSesion(); location.hash = ""; enrutar(); });
window.addEventListener("sesion-vencida", () => { toast("Tu sesión venció: vuelve a ingresar", "error"); enrutar(); });
window.addEventListener("hashchange", enrutar);
enrutar();
