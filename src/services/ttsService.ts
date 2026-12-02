import * as Speech from 'expo-speech';
import { AppState, Platform, Vibration } from 'react-native';

// Token de sesión: invalida respuestas que llegan tarde
let sesion = 0;
export const nuevaSesion = () => ++sesion;
export const sesionVigente = (id: number) => id === sesion;

// Identifica la última frase pedida; sirve para que un reintento por error
// no reproduzca una frase vieja que ya fue reemplazada por otra.
let ultimoId = 0;

type SpeakOptions = {
  rate?: number;
  onDone?: () => void;
  onBoundary?: (event: {
    charIndex: number;
    charLength: number;
  }) => void;
  /** Si es true, corta lo que se esté diciendo antes de hablar. */
  interrupt?: boolean;
};

function decir(text: string, options: SpeakOptions | undefined, conIdioma: boolean, id: number) {
  Speech.speak(text, {
  ...(conIdioma ? { language: 'es-ES' } : {}),
  rate: options?.rate ?? 1.5,
  onDone: options?.onDone,
  onBoundary: options?.onBoundary,
  onError: (e) => {
    console.warn('[TTS] error al hablar:', e);
    if (conIdioma && id === ultimoId) decir(text, options, false, id);
  },
  ...(Platform.OS === 'ios' ? { useApplicationAudioSession: false } : {}),
});
}

export function speakText(text: string, options?: SpeakOptions) {
  const id = ++ultimoId;
  if (options?.interrupt) Speech.stop();
  decir(text, options, true, id);
}

// Corta solo la voz (la usa `hablar` para interrumpir)
export function stopSpeech() {
  Speech.stop();
}

// Corta voz y vibración, e invalida todo lo que esté en vuelo
export function cancelarTodo() {
  sesion++;
  Speech.stop();
  Vibration.cancel();
}

export function vibratePulse(pattern: number | number[] = 100) {
  Vibration.vibrate(pattern);
}

// Una sola vez para toda la app: al salir o bloquear, se corta todo
AppState.addEventListener('change', (s) => {
  if (s !== 'active') cancelarTodo();
});