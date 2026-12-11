// Horarios de las secciones ("Lun y Mié 19:00-22:00") y detección de cruces.
// La misma lógica está en web/horario.js para que la App avise antes de enviar.

const DIAS = { lun: 1, mar: 2, mie: 3, jue: 4, vie: 5, sab: 6, dom: 7 };
const sinTildes = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** "Lun y Mié 19:00-22:00" -> [{ dia: 1, ini: 1140, fin: 1320 }, { dia: 3, ... }] (minutos del día). */
export function parsearHorario(texto) {
  const t = sinTildes(texto);
  const m = t.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return [];
  const ini = Number(m[1]) * 60 + Number(m[2]);
  const fin = Number(m[3]) * 60 + Number(m[4]);
  const dias = [...t.slice(0, m.index).matchAll(/\b(lun|mar|mie|jue|vie|sab|dom)/g)].map((x) => DIAS[x[1]]);
  return [...new Set(dias)].map((dia) => ({ dia, ini, fin }));
}

/** true si dos horarios comparten día y se solapan en el tiempo. */
export function seCruzan(a, b) {
  const x = parsearHorario(a);
  const y = parsearHorario(b);
  return x.some((p) => y.some((q) => p.dia === q.dia && p.ini < q.fin && q.ini < p.fin));
}

/** Pares de secciones que se cruzan dentro de una lista [{ seccionId, curso, horario }]. */
export function crucesEntre(secciones) {
  const pares = [];
  for (let i = 0; i < secciones.length; i++) {
    for (let j = i + 1; j < secciones.length; j++) {
      if (seCruzan(secciones[i].horario, secciones[j].horario)) pares.push([secciones[i], secciones[j]]);
    }
  }
  return pares;
}
