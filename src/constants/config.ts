export const BACKEND_URL = 'https://asistente-backend-qfhg.onrender.com';

export const GUIDANCE_STEPS = [
  { message: 'Poné el texto que querés leer sobre una mesa o superficie plana' },
  { message: 'Sostené el celular con la cámara apuntando hacia abajo, sobre el texto' },
  { message: 'Mantené el celular a la distancia de tu mano extendida' },
  { message: 'Detectando iluminación' },
  { message: 'Todo listo. Tocá la pantalla dos veces para capturar la foto' },
];

export const CAPTURE_MODE: 'camara' | 'escaner' | 'deteccion' = 'deteccion';