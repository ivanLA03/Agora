export const BACKEND_URL = 'https://asistente-backend-qfhg.onrender.com';

export const GUIDANCE_STEPS = [
  { message: 'Coloca el texto que quieres leer sobre una mesa o superficie plana' },
  { message: 'Sostén el celular con la cámara apuntando hacia abajo, sobre el texto' },
  { message: 'Mantén el celular a la distancia de tu mano extendida' },
  { message: 'Detectando iluminación' },
  { message: 'Todo listo. Toca la pantalla dos veces para capturar la foto' },
];

export const CAPTURE_MODE: 'camara' | 'escaner' | 'deteccion' = 'deteccion';