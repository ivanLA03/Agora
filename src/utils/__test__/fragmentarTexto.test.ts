import { fragmentarTexto } from '../fragmentarTexto';

const unir = (texto: string, desde = 0, max?: number) =>
  fragmentarTexto(texto, desde, max).map((f) => texto.slice(f.inicio, f.fin)).join('');

test('FRAG-01 un texto corto queda en un solo fragmento', () => {
  const texto = 'Traer la autorización firmada.';
  expect(fragmentarTexto(texto)).toEqual([{ inicio: 0, fin: texto.length }]);
});

test('FRAG-02 los fragmentos cubren todo el texto, sin perder ni repetir nada', () => {
  const texto = 'Primera frase del documento. '.repeat(100);
  expect(unir(texto)).toBe(texto);
});

test('FRAG-03 ningún fragmento supera el máximo', () => {
  const texto = 'palabra '.repeat(500);
  for (const f of fragmentarTexto(texto, 0, 100)) {
    expect(f.fin - f.inicio).toBeLessThanOrEqual(100);
  }
});

test('FRAG-04 corta al final de una frase cuando puede', () => {
  const texto = 'a'.repeat(60) + '. ' + 'b'.repeat(60);
  const [primero] = fragmentarTexto(texto, 0, 100);
  expect(texto.slice(primero.inicio, primero.fin)).toBe('a'.repeat(60) + '.');
});

test('FRAG-05 sin fin de frase ni espacios, corta en el máximo', () => {
  const texto = 'x'.repeat(250);
  expect(fragmentarTexto(texto, 0, 100).map((f) => f.fin - f.inicio)).toEqual([100, 100, 50]);
});

test('FRAG-06 al reanudar empieza desde la posición pedida', () => {
  const texto = 'Hola mundo. Chau mundo.';
  const fragmentos = fragmentarTexto(texto, 12);
  expect(fragmentos[0].inicio).toBe(12);
  expect(unir(texto, 12)).toBe('Chau mundo.');
});

test('FRAG-07 un texto vacío o solo espacios no genera fragmentos', () => {
  expect(fragmentarTexto('')).toEqual([]);
  expect(fragmentarTexto('    ')).toEqual([]);
});
