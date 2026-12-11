// Horarios ("Lun y Mié 19:00-22:00"), cruces y la grilla semanal del carrito.
// Misma lógica que servicios/core-aws/src/lib/horario.mjs: la App avisa antes de enviar
// y el backend vuelve a validar.
import { esc } from "./comun.js";

const DIAS = { lun: 1, mar: 2, mie: 3, jue: 4, vie: 5, sab: 6, dom: 7 };
const NOMBRES = ["", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const sinTildes = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function parsearHorario(texto) {
  const t = sinTildes(texto);
  const m = t.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return [];
  const ini = Number(m[1]) * 60 + Number(m[2]);
  const fin = Number(m[3]) * 60 + Number(m[4]);
  const dias = [...t.slice(0, m.index).matchAll(/\b(lun|mar|mie|jue|vie|sab|dom)/g)].map((x) => DIAS[x[1]]);
  return [...new Set(dias)].map((dia) => ({ dia, ini, fin }));
}

export function seCruzan(a, b) {
  const x = parsearHorario(a);
  const y = parsearHorario(b);
  return x.some((p) => y.some((q) => p.dia === q.dia && p.ini < q.fin && q.ini < p.fin));
}

/** Problemas del carrito: dos secciones del mismo curso o cruces de horario (con el carrito o con lo ya matriculado). */
export function problemasCarrito(carrito, yaTiene = []) {
  const problemas = new Map(); // seccionId -> [motivos]
  const agregar = (id, m) => problemas.set(id, [...(problemas.get(id) || []), m]);
  carrito.forEach((a, i) => {
    for (const b of carrito.slice(i + 1)) {
      if (a.cursoId === b.cursoId) { agregar(a.seccionId, `Otra sección de ${a.curso} ya está en tu carrito`); agregar(b.seccionId, `Otra sección de ${b.curso} ya está en tu carrito`); }
      else if (seCruzan(a.horario, b.horario)) { agregar(a.seccionId, `Se cruza con ${b.curso}`); agregar(b.seccionId, `Se cruza con ${a.curso}`); }
    }
    for (const t of yaTiene) {
      if (t.cursoId === a.cursoId) agregar(a.seccionId, `Ya tienes ${t.curso} (${t.seccionId})`);
      else if (seCruzan(a.horario, t.horario)) agregar(a.seccionId, `Se cruza con ${t.curso}, que ya tienes`);
    }
  });
  return problemas;
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/**
 * Grilla semanal Lun–Sáb. bloques: [{ seccionId, curso, horario, tipo: "carrito" | "matriculado" }]
 * Los bloques que se cruzan se marcan en rojo.
 */
export function grillaSemanal(bloques) {
  const tramos = bloques.flatMap((b) => parsearHorario(b.horario).map((t) => ({ ...t, b })));
  if (!tramos.length) return `<p class="meta" style="text-align:center">Agrega cursos para ver tu horario de la semana.</p>`;
  const desde = Math.max(7 * 60, Math.floor(Math.min(...tramos.map((t) => t.ini)) / 60) * 60);
  const hasta = Math.min(23 * 60, Math.ceil(Math.max(...tramos.map((t) => t.fin)) / 60) * 60);
  const alto = 22; // px por hora
  const total = ((hasta - desde) / 60) * alto;
  const cruzados = new Set();
  tramos.forEach((a, i) => tramos.slice(i + 1).forEach((c) => {
    if (a.dia === c.dia && a.ini < c.fin && c.ini < a.fin && a.b.seccionId !== c.b.seccionId) { cruzados.add(a); cruzados.add(c); }
  }));
  const horas = [];
  for (let h = desde; h <= hasta; h += 60) horas.push(`<span style="top:${((h - desde) / 60) * alto}px">${hhmm(h)}</span>`);
  const columnas = [1, 2, 3, 4, 5, 6].map((d) => `
    <div class="sem-col"><div class="sem-dia">${NOMBRES[d]}</div><div class="sem-pista" style="height:${total}px">
      ${tramos.filter((t) => t.dia === d).map((t) => `
        <div class="sem-bloque ${t.b.tipo} ${cruzados.has(t) ? "cruce" : ""}" title="${esc(`${t.b.curso} · ${t.b.horario}`)}"
          style="top:${((t.ini - desde) / 60) * alto}px;height:${Math.max(16, ((t.fin - t.ini) / 60) * alto - 2)}px">
          <b>${esc(t.b.seccionId.split("-").slice(0, 2).join("-"))}</b><small>${hhmm(t.ini)}</small>
        </div>`).join("")}
    </div></div>`).join("");
  return `<div class="semana"><div class="sem-horas" style="height:${total}px;margin-top:20px">${horas.join("")}</div>${columnas}</div>
    <div class="sem-leyenda"><span class="sem-bloque carrito"></span> En tu carrito <span class="sem-bloque matriculado"></span> Ya matriculado ${cruzados.size ? `<span class="sem-bloque cruce"></span> Cruce` : ""}</div>`;
}
