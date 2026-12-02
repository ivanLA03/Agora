// Divide un texto largo en fragmentos para el motor de voz.
//
// Motivos:
// - El motor de voz tiene un límite de caracteres por frase (en Android ronda
//   los 4000). Un texto más largo puede no leerse.
// - Leer por fragmentos permite reanudar desde el último fragmento terminado
//   aunque el motor no informe la posición exacta de lectura.

export type Fragmento = {
  /** Posición del primer carácter dentro del texto completo. */
  inicio: number;
  /** Posición siguiente al último carácter (exclusiva). */
  fin: number;
};

export const LARGO_FRAGMENTO = 400;

const FIN_DE_FRASE = /[.!?;:\n]/;

/**
 * Devuelve los fragmentos que cubren `texto` desde `desde` hasta el final.
 * Cada fragmento tiene como máximo `max` caracteres y, si es posible, termina
 * al final de una frase; si no, en un espacio; y si no, se corta en `max`.
 */
export function fragmentarTexto(
  texto: string,
  desde = 0,
  max = LARGO_FRAGMENTO
): Fragmento[] {
  const fragmentos: Fragmento[] = [];
  const largo = texto.length;
  let inicio = Math.max(0, desde);

  while (inicio < largo) {
    let fin = Math.min(largo, inicio + max);

    if (fin < largo) {
      // Buscar hacia atrás el último fin de frase dentro de la ventana,
      // pero no tan atrás que el fragmento quede demasiado corto.
      const minimo = inicio + Math.floor(max / 3);
      let corte = -1;
      for (let i = fin - 1; i >= minimo; i--) {
        if (FIN_DE_FRASE.test(texto[i])) {
          corte = i + 1;
          break;
        }
      }
      if (corte === -1) {
        const espacio = texto.lastIndexOf(' ', fin - 1);
        if (espacio >= minimo) corte = espacio + 1;
      }
      if (corte !== -1) fin = corte;
    }

    if (texto.slice(inicio, fin).trim()) {
      fragmentos.push({ inicio, fin });
    }
    inicio = fin;
  }

  return fragmentos;
}
