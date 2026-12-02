import axios from 'axios';
import { Platform } from 'react-native';
import { BACKEND_URL } from '../constants/config';

export async function pingBackend(): Promise<void> {
  try {
    await axios.get(`${BACKEND_URL}/health`, { timeout: 3000 });
    console.log('⚡ Backend listo');
  } catch {
    console.log('⚠️ Backend despertando...');
  }
}

// Tipo de falla, para que la app le diga a la usuaria qué pasó y qué hacer.
export type CodigoErrorOCR =
  | 'sin-texto'      // la foto llegó, pero no tenía texto legible
  | 'servidor'       // el servidor respondió con un error
  | 'sin-respuesta'  // el servidor no contestó a tiempo (puede estar despertando)
  | 'sin-conexion'   // el celular no tiene internet
  | 'otro';

export class ErrorOCR extends Error {
  codigo: CodigoErrorOCR;
  /** true si el mensaje viene del servidor y se puede leer tal cual. */
  mensajeDelServidor: boolean;

  constructor(message: string, codigo: CodigoErrorOCR, mensajeDelServidor = false) {
    super(message);
    this.name = 'ErrorOCR';
    this.codigo = codigo;
    this.mensajeDelServidor = mensajeDelServidor;
  }
}

export async function uploadImageForOCR(imageUri: string): Promise<string> {
  const formData = new FormData();
  const filename = imageUri.split('/').pop() || 'photo.jpg';
  const match = /\.(\w+)$/.exec(filename);
  const type = match ? `image/${match[1]}` : 'image/jpeg';

  // Formato nativo para React Native
  formData.append('file', {
    uri: Platform.OS === 'android' ? imageUri : imageUri.replace('file://', ''),
    name: filename,
    type: type,
  } as any);

  try {
    const response = await axios.post(`${BACKEND_URL}/ocr-upload`, formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      timeout: 35000, // 35 segundos por si el servidor está despierto pero lento
    });

    const text = response.data?.text || '';

    if (!text.trim()) {
      throw new ErrorOCR('No se detectó texto en la imagen.', 'sin-texto');
    }

    return text;
  } catch (err: any) {
    if (err instanceof ErrorOCR) throw err;

    if (err.response) {
      // El servidor respondió con un error (ej. 400, 500). Si es un servidor
      // dormido o caído puede contestar con una página HTML en vez de un JSON.
      const data = err.response.data;
      const serverError = typeof data?.error === 'string' ? data.error : '';
      const sugerencia = typeof data?.suggestion === 'string' ? data.suggestion : '';
      if (serverError) {
        const mensaje = sugerencia ? `${serverError}. ${sugerencia}` : serverError;
        throw new ErrorOCR(mensaje, 'servidor', true);
      }
      throw new ErrorOCR('Error en el servidor al procesar la imagen', 'servidor');
    } else if (err.request) {
      // Sin respuesta: sin internet, o el servidor no contestó a tiempo.
      if (err.code === 'ERR_NETWORK') {
        throw new ErrorOCR('No hay conexión a internet.', 'sin-conexion');
      }
      throw new ErrorOCR('El servidor no responde. Reintentá en unos segundos.', 'sin-respuesta');
    } else {
      throw new ErrorOCR(err.message || 'Error al enviar la imagen', 'otro');
    }
  }
}