import axios from 'axios';
import { uploadImageForOCR } from '../ocrService';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('1. Pruebas Unitarias - ocrService', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('debe devolver el texto extraído por el OCR cuando el servidor responde correctamente', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: { text: 'Texto extraído directamente del papel' },
    });

    const result = await uploadImageForOCR('file://foto.jpg');
    expect(result).toBe('Texto extraído directamente del papel');
    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
  });

  it('debe lanzar una excepción cuando la API devuelve un texto vacío', async () => {
    mockedAxios.post.mockResolvedValueOnce({
      data: { text: '' },
    });

    await expect(uploadImageForOCR('file://foto.jpg')).rejects.toThrow(
      'No se detectó texto en la imagen.'
    );
  });

  it('debe capturar un error 500/400 del backend y devolver el mensaje adecuado', async () => {
    mockedAxios.post.mockRejectedValueOnce({
      response: { data: { error: 'Error interno en el servidor OCR' } },
    });

    await expect(uploadImageForOCR('file://foto.jpg')).rejects.toThrow(
      'Error interno en el servidor OCR'
    );
  });
});