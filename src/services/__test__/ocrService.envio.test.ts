import axios from 'axios';
import { Platform } from 'react-native';
import { BACKEND_URL } from '../../constants/config';
import { pingBackend, uploadImageForOCR } from '../ocrService';

// No se usa internet ni el servidor real: axios se reemplaza por funciones falsas
// a las que les indicamos qué responder en cada prueba.
jest.mock('axios', () => ({
  get: jest.fn(),
  post: jest.fn(),
}));

const get = axios.get as jest.Mock;
const post = axios.post as jest.Mock;

const FOTO = 'file:///data/user/0/com.agora.app/cache/Camera/foto.jpg';

let append: jest.SpyInstance;
let logs: jest.SpyInstance;

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  // La app es solo para Android, así que se prueba como Android
  Platform.OS = 'android';
  // Se anota lo que se agrega al formulario sin armar un formulario de verdad
  append = jest.spyOn(FormData.prototype, 'append').mockImplementation(() => {});
  logs = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  append.mockRestore();
  logs.mockRestore();
});

test('UNI-ENVIO-01 pingBackend no falla si el servidor no responde', async () => {
  get.mockRejectedValue(new Error('timeout'));
  await expect(pingBackend()).resolves.toBeUndefined();
});

test('UNI-ENVIO-02 manda la foto por POST a /ocr-upload con 35 segundos de espera', async () => {
  post.mockResolvedValue({ data: { text: 'Texto de prueba' } });
  await uploadImageForOCR(FOTO);

  expect(post).toHaveBeenCalledTimes(1);
  const [url, , config] = post.mock.calls[0];
  expect(url).toBe(`${BACKEND_URL}/ocr-upload`);
  expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' }, timeout: 35000 });
});

test('UNI-ENVIO-03 arma el archivo con la ruta y el nombre de la foto', async () => {
  post.mockResolvedValue({ data: { text: 'Texto de prueba' } });
  await uploadImageForOCR(FOTO);

  expect(append).toHaveBeenCalledWith('file', {
    uri: FOTO,
    name: 'foto.jpg',
    type: expect.stringMatching(/^image\//),
  });
});

test('UNI-ENVIO-04 devuelve el texto que manda el servidor', async () => {
  post.mockResolvedValue({ data: { text: 'Traer la autorización firmada para el viaje' } });
  await expect(uploadImageForOCR(FOTO)).resolves.toBe('Traer la autorización firmada para el viaje');
});

test('UNI-ENVIO-05 si el servidor rechaza la foto, muestra el mensaje del servidor', async () => {
  post.mockRejectedValue({
    response: { data: { error: 'El texto parece estar fragmentado o cortado' } },
  });
  const error = await uploadImageForOCR(FOTO).catch((e) => e);
  expect(error.message).toBe('El texto parece estar fragmentado o cortado');
});

test('UNI-ENVIO-06 si el servidor contesta con una página HTML, usa un mensaje general', async () => {
  // Un servidor dormido o caído puede contestar con una página web en lugar de un JSON
  post.mockRejectedValue({ response: { status: 503, data: '<html><body>Service unavailable</body></html>' } });
  await expect(uploadImageForOCR(FOTO)).rejects.toThrow('Error en el servidor al procesar la imagen');
});

test('UNI-ENVIO-07 si el servidor no responde, avisa que reintente', async () => {
  post.mockRejectedValue({ request: {} });
  await expect(uploadImageForOCR(FOTO)).rejects.toThrow('El servidor no responde. Reintentá en unos segundos.');
});

test('UNI-ENVIO-08 si el servidor contesta sin texto, avisa que no se detectó texto', async () => {
  post.mockResolvedValue({ data: { text: '   ' } });
  await expect(uploadImageForOCR(FOTO)).rejects.toThrow('No se detectó texto en la imagen.');
});

test('UNI-ENVIO-09 si falla algo antes de enviar, muestra el mensaje de ese error', async () => {
  // Un error que no es ni respuesta del servidor ni falta de respuesta
  post.mockRejectedValue(new Error('No se pudo leer el archivo de la foto'));
  await expect(uploadImageForOCR(FOTO)).rejects.toThrow('No se pudo leer el archivo de la foto');

  // Si ese error no trae mensaje, se usa uno general
  post.mockRejectedValue(new Error(''));
  await expect(uploadImageForOCR(FOTO)).rejects.toThrow('Error al enviar la imagen');
});

test('UNI-ENVIO-10 si el servidor da una sugerencia, también le llega a la usuaria', async () => {
  post.mockRejectedValue({
    response: {
      data: {
        error: 'El texto parece estar fragmentado o cortado',
        suggestion: 'Intenta capturar menos área o acércate más al texto',
      },
    },
  });
  const error = await uploadImageForOCR(FOTO).catch((e) => e);
  expect(error.message).toContain('El texto parece estar fragmentado o cortado');
  expect(error.message).toContain('Intenta capturar menos área o acércate más al texto');
});