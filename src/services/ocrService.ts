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
      timeout: 40000, // 40 segundos por si el servidor está despierto pero lento
    });

    const text = response.data?.text || '';

    if (!text.trim()) {
      throw new Error('No se detectó texto en la imagen.');
    }

    return text;
  } catch (err: any) {
    if (err.response) {
      // El servidor respondió con un error (ej. 400, 500)
      const serverError = err.response.data?.error || 'Error en el servidor al procesar la imagen';
      throw new Error(serverError);
    } else if (err.request) {
      // El servidor no respondió (timeout o caído)
      throw new Error('El servidor no responde. Reintenta en unos segundos.');
    } else {
      throw new Error(err.message || 'Error al enviar la imagen');
    }
  }
}